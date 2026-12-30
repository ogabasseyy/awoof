import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Pool, PoolClient } from 'pg';
import {
    commitment,
    evidence,
    effect,
    project,
    transition,
    type Order,
    type Evidence,
    type Transfer,
} from './policy.js';

const MIN_PAYOUT_KOBO = 5000;

export interface Instruction {
    pool: string;
    reference: string;
    recipient: string;
    currency: 'NGN';
    amount: number;
    fee: number;
}
export type Receipt = Instruction & { status: Transfer['status'] };
export interface Rail {
    mode: 'synthetic' | 'sandbox';
    pool: string;
    send(instruction: Readonly<Instruction>): Promise<void>;
    lookup(instruction: Readonly<Instruction>): Promise<Receipt | undefined>;
}
type Projection = ReturnType<typeof project>;
type Row = { id: string; terms: Order; blocked: boolean; projection: Partial<Projection> };
type Sent = Transfer & { reference: string };

async function locked(c: PoolClient, id: string) {
    const result = await c.query<Row>('SELECT * FROM reward_test_orders WHERE id=$1 FOR UPDATE', [id]);
    if (!result.rows[0]) throw Error('Unknown commitment');
    return result.rows[0];
}
async function outbox(c: PoolClient, id: string) {
    return (
        await c.query<Sent>(
            'SELECT reference,amount::float8,fee::float8,status FROM reward_test_outbox WHERE reward_id=$1',
            [id],
        )
    ).rows[0];
}
function instruction(order: Order, sent: Sent): Instruction {
    return Object.freeze({
        reference: sent.reference,
        recipient: order.recipient,
        pool: order.pool,
        currency: order.currency,
        amount: sent.amount,
        fee: sent.fee,
    });
}

async function refresh(c: PoolClient, row: Row, now: number) {
    const effects = await c.query<{ evidence: Evidence }>(
        'SELECT evidence FROM reward_test_effects WHERE reward_id=$1',
        [row.id],
    );
    const next = project(
        row.terms,
        effects.rows.map((r) => r.evidence),
        now,
        row.blocked,
        await outbox(c, row.id),
        row.projection.eligibleRefund,
    );
    const delta = Object.entries(next.balances)
        .map(([account, value]) => ({
            account,
            amount: value - (row.projection.balances?.[account as keyof Projection['balances']] ?? 0),
        }))
        .filter((line) => line.amount !== 0);
    if (
        delta.some((line) => !Number.isSafeInteger(line.amount)) ||
        delta.reduce((n, line) => n + line.amount, 0) !== 0
    )
        throw Error('Unbalanced posting');
    if (delta.length)
        await c.query(
            `INSERT INTO reward_test_journal(reward_id,entry,account,amount)
        SELECT $1,$2,account,amount FROM jsonb_to_recordset($3::jsonb) AS x(account text,amount bigint)`,
            [row.id, randomUUID(), JSON.stringify(delta)],
        );
    if (!isDeepStrictEqual(row.projection, next)) {
        await c.query('UPDATE reward_test_orders SET projection=$2,blocked=$3 WHERE id=$1', [
            row.id,
            next,
            next.blocked,
        ]);
        row.projection = next;
        row.blocked = next.blocked;
    }
    return next;
}

// Private synthetic boundary. Accept only adapter-verified, scoped evidence, never raw HTTP notifications.
export class RewardLedger {
    constructor(
        private readonly db: Pool,
        private readonly clock: () => number = Date.now,
        private readonly sandbox?: Rail,
    ) {}

    private allowed(rail: Rail) {
        return this.sandbox ? rail === this.sandbox && rail.mode === 'sandbox' : rail.mode === 'synthetic';
    }

    // Recheck durable instructions after a restart or reversal. Never send during recovery.
    async recover(rail: Rail) {
        if (!this.allowed(rail)) throw Error('Unbound payout rail');
        const attempts = await this.db.query<{ ids: string[] }>(
            `
          SELECT array_agg(o.id ORDER BY o.id) AS ids FROM reward_test_orders o JOIN reward_test_outbox p ON o.id=p.reward_id
          WHERE o.pool=$1 AND p.status IN ('processing','success') GROUP BY p.reference`,
            [rail.pool],
        );
        const unresolved = new Set<string>();
        for (const { ids } of attempts.rows) {
            try {
                if (await this.reconcile(ids[0]!, rail)) continue;
            } catch {
                // A missing lookup affects every member of the same payout.
            }
            for (const id of ids) unresolved.add(id);
        }
        const cases = await this.db.query<{ id: string; amount: number; state: string }>(
            `
          SELECT id, (projection->>'recovery')::float8 AS amount,
            CASE WHEN id=ANY($2::uuid[]) AND p.status IN ('processing','success')
                 THEN 'unconfirmed' ELSE projection->>'state' END AS state
          FROM reward_test_orders o LEFT JOIN reward_test_outbox p ON p.reward_id=o.id WHERE o.pool=$1 AND
          (projection->>'state' IN ('processing','review') OR id=ANY($2::uuid[])) ORDER BY id`,
            [rail.pool, [...unresolved]],
        );
        return cases.rows;
    }

    private async tx<T>(fn: (c: PoolClient) => Promise<T>) {
        const c = await this.db.connect();
        try {
            await c.query('BEGIN');
            const result = await fn(c);
            await c.query('COMMIT');
            return result;
        } catch (error) {
            await c.query('ROLLBACK');
            throw error;
        } finally {
            c.release();
        }
    }

    async commit(input: unknown) {
        const o = commitment.parse(input);
        return this.tx(async (c) => {
            await c.query(
                'INSERT INTO reward_test_orders (id,pool,terms) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
                [randomUUID(), o.pool, o],
            );
            const found = await c.query<Row>(
                `SELECT * FROM reward_test_orders WHERE terms->>'merchant'=$1
                AND terms->>'purchaseRef'=$2 FOR UPDATE`,
                [o.merchant, o.purchaseRef],
            );
            const row = found.rows[0];
            if (!row || !isDeepStrictEqual(row.terms, o)) throw Error('Conflicting commitment');
            await refresh(c, row, this.clock());
            return row.id;
        });
    }

    async accept(input: unknown) {
        const e = evidence.parse(input);
        if (e.type === 'settlement' && e.action === 'allocate') return this.batch(e.amountMinor, [e]);
        return this.tx(async (c) => refresh(c, await this.record(c, e), this.clock()));
    }

    // One immutable statement, already scoped to this integration by the evidence adapter.
    async batch(total: number, input: unknown[]) {
        if (!Number.isSafeInteger(total) || total <= 0 || !input.length || input.length > 1000)
            throw Error('Invalid statement');
        const lines = input.map((raw) => {
            const e = evidence.parse(raw);
            if (e.type !== 'settlement' || e.action !== 'allocate') throw Error('Expected allocations');
            return e;
        });
        const first = lines[0]!;
        if (
            lines.some((e) => e.connectionId !== first.connectionId || e.batchRef !== first.batchRef) ||
            new Set(lines.map((e) => e.lineRef)).size !== lines.length ||
            new Set(lines.map((e) => e.eventId)).size !== lines.length ||
            lines.reduce((sum, e) => sum + e.amountMinor, 0) !== total
        )
            throw Error('Statement does not balance');
        lines.sort((a, b) => a.attemptRef.localeCompare(b.attemptRef) || a.lineRef.localeCompare(b.lineRef));
        const manifest = lines.map((e) => [e.lineRef, e.attemptRef, e.holdRef, e.amountMinor]);
        return this.tx(async (c) => {
            const key = [first.connectionId, first.batchRef];
            await c.query('INSERT INTO reward_test_batches VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [
                ...key,
                JSON.stringify(manifest),
            ]);
            const stored = await c.query(
                'SELECT manifest FROM reward_test_batches WHERE connection=$1 AND batch=$2',
                key,
            );
            if (!isDeepStrictEqual(stored.rows[0].manifest, manifest)) throw Error('Statement changed');
            const results: Projection[] = [];
            const orders = new Map<string, Row>();
            for (const line of lines) {
                const row = await this.record(c, line);
                row.blocked ||= orders.get(row.id)?.blocked ?? false;
                orders.set(row.id, row);
            }
            for (const row of orders.values()) results.push(await refresh(c, row, this.clock()));
            return results;
        });
    }

    private async record(c: PoolClient, e: Evidence) {
        const result = await c.query<Row>(
            `SELECT * FROM reward_test_orders WHERE terms->>'connectionId'=$1
                AND terms->>'attemptRef'=$2 FOR UPDATE`,
            [e.connectionId, e.attemptRef],
        );
        const row = result.rows[0];
        if (
            !row ||
            row.terms.purchaseRef !== e.purchaseRef ||
            ('paymentRef' in e && e.paymentRef !== row.terms.paymentRef) ||
            (e.type === 'settlement' && e.funding !== row.terms.policy.funding) ||
            ('holdRef' in e && e.holdRef !== row.terms.holdRef)
        )
            throw Error('Evidence scope mismatch');
        const now = this.clock();
        if (e.occurredAt > now) throw Error('Future evidence');
        const eventKey = [e.connectionId, e.eventId];
        const insert = await c.query(
            'INSERT INTO reward_test_events VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [...eventKey, row.id, e],
        );
        if (!insert.rowCount) {
            const prior = await c.query(
                'SELECT evidence FROM reward_test_events WHERE connection=$1 AND event_id=$2',
                eventKey,
            );
            if (!isDeepStrictEqual(prior.rows[0].evidence, e)) row.blocked = true;
            return row;
        }
        const key = [e.connectionId, effect(e)];
        const added = await c.query(
            'INSERT INTO reward_test_effects VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING',
            [...key, row.id, e],
        );
        if (!added.rowCount) {
            const old = (
                await c.query(`SELECT * FROM reward_test_effects WHERE connection=$1 AND effect=$2`, key)
            ).rows[0];
            const change = old.reward_id === row.id ? transition(old.evidence, e) : 'conflict';
            if (change === 'conflict') row.blocked = true;
            if (change === 'update')
                await c.query(
                    'UPDATE reward_test_effects SET evidence=$3 WHERE connection=$1 AND effect=$2',
                    [...key, e],
                );
        }
        return row;
    }

    // Serial sweeps. A lost transfer response stays in the outbox for status lookup only.
    async run(rail: Rail, signal: AbortSignal, intervalMs = 30000, onUnresolved?: (ids: string[]) => void) {
        if (!Number.isSafeInteger(intervalMs) || intervalMs < 10 || intervalMs > 2147483647)
            throw Error('Invalid interval');
        if (!this.allowed(rail)) throw Error('Unbound payout rail');
        while (!signal.aborted) {
            const unresolved = await this.tick(rail, signal).catch(() => [rail.pool]);
            if (unresolved.length) onUnresolved?.(unresolved);
            try {
                await delay(intervalMs, undefined, { signal });
            } catch (error) {
                if (!signal.aborted) throw error;
            }
        }
    }

    async inspect(id: string) {
        return this.tx(async (c) => refresh(c, await locked(c, id), this.clock()));
    }

    // Reservation is the dispatch boundary. Only the transaction that created the row can send.
    private async reserve(id: string, rail: Rail, managed?: ReadonlyMap<string, number | undefined>) {
        return this.tx(async (c) => {
            const anchor = (await c.query<Row>('SELECT * FROM reward_test_orders WHERE id=$1', [id])).rows[0];
            if (!anchor || anchor.terms.pool !== rail.pool || !this.allowed(rail))
                throw Error('Wrong payout rail');
            const o = anchor.terms;
            // Order terms are immutable. Never infer shared ownership from a bank destination.
            const candidates = (
                await c.query<Row>(
                    `SELECT o.* FROM reward_test_orders o WHERE o.pool=$1 AND (o.id=$2 OR
                  (o.terms->>'rewardAccount'=$3 AND o.terms->>'recipient'=$4
                   AND (o.terms->>'payoutNetwork'=$9 OR
                       ($9::text IS NULL AND o.terms->>'payoutNetwork' IS NULL
                        AND o.terms->>'merchant'=$5 AND o.terms->>'connectionId'=$6))
                   AND o.terms->>'currency'=$7 AND o.terms->>'feeMinor'=$8
                   AND NOT o.blocked AND o.projection->>'state' IN ('pending','available')
                   AND NOT EXISTS (SELECT 1 FROM reward_test_outbox p WHERE p.reward_id=o.id)))`,
                    [
                        o.pool,
                        id,
                        o.rewardAccount ?? null,
                        o.recipient,
                        o.merchant,
                        o.connectionId,
                        o.currency,
                        String(o.feeMinor),
                        o.payoutNetwork ?? null,
                    ],
                )
            ).rows;
            candidates.sort(
                (a, b) => a.terms.attemptRef.localeCompare(b.terms.attemptRef) || a.id.localeCompare(b.id),
            );
            const parts: { row: Row; amount: number }[] = [];
            let amount = 0;
            for (const candidate of candidates) {
                const row = await locked(c, candidate.id);
                const next = await refresh(c, row, this.clock());
                if (row.id === id && next.balances.reserved > 0) {
                    await c.query('UPDATE reward_test_orders SET last_scan=clock_timestamp() WHERE id=$1', [
                        id,
                    ]);
                    return 'lookup' as const;
                }
                if (next.state !== 'available') continue;
                if (managed && !managed.has(row.terms.connectionId)) continue;
                const gate = await c.query<{ enabled: boolean }>(
                    'SELECT enabled FROM reward_test_connections WHERE pool=$1 AND merchant=$2 AND connection=$3 FOR SHARE',
                    [row.terms.pool, row.terms.merchant, row.terms.connectionId],
                );
                if (!(gate.rows[0]?.enabled ?? !managed)) continue;
                if (amount + next.cashback > 1_000_000_000_000) continue;
                // Keep the snapshot locked through reservation. A newer refund must be
                // applied on the next sweep before this allocation can be released.
                if (gate.rowCount) {
                    const latest = await c.query(
                        `SELECT observed, observed BETWEEN
                            EXTRACT(EPOCH FROM clock_timestamp()) * 1000 - 120000 AND
                            EXTRACT(EPOCH FROM clock_timestamp()) * 1000 AS fresh
                         FROM reward_test_snapshots WHERE connection=$1 FOR SHARE`,
                        [row.terms.connectionId],
                    );
                    const observed = managed?.get(row.terms.connectionId);
                    if (latest.rowCount || observed !== undefined) {
                        if (!latest.rows[0]?.fresh || Number(latest.rows[0].observed) !== observed) continue;
                    }
                }
                parts.push({ row, amount: next.cashback });
                amount += next.cashback;
            }
            await c.query('UPDATE reward_test_orders SET last_scan=clock_timestamp() WHERE id=$1', [id]);
            if (amount < MIN_PAYOUT_KOBO || !parts.some((p) => p.row.id === id)) return;
            const held = await c.query(
                `UPDATE reward_test_pools SET available=available-$2
                WHERE id=$1 AND NOT paused AND available>=$2`,
                [o.pool, amount + o.feeMinor],
            );
            if (!held.rowCount) return;
            const reference = randomUUID();
            for (const part of parts) {
                await c.query(`INSERT INTO reward_test_outbox VALUES ($1,$2,$3,$4,'processing')`, [
                    part.row.id,
                    reference,
                    part.amount,
                    part.row.id === id ? o.feeMinor : 0,
                ]);
                await refresh(c, part.row, this.clock());
            }
            return instruction(o, { reference, status: 'processing', amount, fee: o.feeMinor });
        });
    }

    async reconcile(id: string, rail: Rail) {
        if (!this.allowed(rail)) throw Error('Wrong payout rail');
        // Membership is immutable once reservation commits. Look up the combined amount once.
        const parts = (
            await this.db.query<Row & Sent>(
                `SELECT o.*,p.reference,p.status,p.amount::float8,p.fee::float8
             FROM reward_test_orders o JOIN reward_test_outbox p ON p.reward_id=o.id
             WHERE p.reference=(SELECT reference FROM reward_test_outbox WHERE reward_id=$1)`,
                [id],
            )
        ).rows;
        const first = parts[0];
        if (!first) {
            const owner = await this.db.query('SELECT pool FROM reward_test_orders WHERE id=$1', [id]);
            if (owner.rows[0]?.pool !== rail.pool) throw Error('Wrong payout rail');
            return;
        }
        if (
            parts.some(
                (p) =>
                    p.terms.pool !== rail.pool ||
                    p.terms.recipient !== first.terms.recipient ||
                    p.terms.rewardAccount !== first.terms.rewardAccount ||
                    p.terms.payoutNetwork !== first.terms.payoutNetwork ||
                    (!first.terms.payoutNetwork &&
                        (p.terms.merchant !== first.terms.merchant ||
                            p.terms.connectionId !== first.terms.connectionId)),
            )
        )
            throw Error('Wrong payout rail');
        if (!['processing', 'success'].includes(first.status)) return;
        const expected = instruction(first.terms, {
            reference: first.reference,
            status: first.status,
            amount: parts.reduce((n, p) => n + p.amount, 0),
            fee: parts.reduce((n, p) => n + p.fee, 0),
        });
        const receipt = await rail.lookup(expected);
        if (!receipt) return;
        const { status, ...identity } = receipt;
        parts.sort(
            (a, b) => a.terms.attemptRef.localeCompare(b.terms.attemptRef) || a.id.localeCompare(b.id),
        );
        return this.tx(async (c) => {
            const rows: Row[] = [];
            for (const part of parts) rows.push(await locked(c, part.id));
            const sent = await outbox(c, id);
            if (!sent || sent.reference !== expected.reference) throw Error('Unknown payout');
            if (
                (sent.status === 'success' && status === 'failed') ||
                !isDeepStrictEqual(identity, expected) ||
                !['processing', 'success', 'failed', 'reversed'].includes(status)
            ) {
                for (const row of rows) row.blocked = true;
            } else if (
                (sent.status === 'processing' && status !== 'processing') ||
                (sent.status === 'success' && status === 'reversed')
            ) {
                await c.query('UPDATE reward_test_outbox SET status=$2 WHERE reference=$1', [
                    expected.reference,
                    status,
                ]);
                if (status === 'failed' || status === 'reversed')
                    await c.query('UPDATE reward_test_pools SET available=available+$2 WHERE id=$1', [
                        expected.pool,
                        expected.amount + expected.fee,
                    ]);
            }
            let result: Projection | undefined;
            for (const row of rows) {
                const next = await refresh(c, row, this.clock());
                if (row.id === id) result = next;
            }
            return result;
        });
    }

    async tick(rail: Rail, signal?: AbortSignal, managed?: ReadonlyMap<string, number | undefined>) {
        if (!this.allowed(rail)) throw Error('Unbound payout rail');
        const due = await this.db.query<{ id: string }>(
            `SELECT o.id FROM reward_test_orders o
            LEFT JOIN reward_test_outbox p ON p.reward_id=o.id
            WHERE o.pool=$1 AND (p.status='processing' OR
                (p.status IS NULL AND NOT o.blocked AND o.projection->>'state' IN ('pending','available')))
            ORDER BY last_scan NULLS FIRST,o.id LIMIT 100`,
            [rail.pool],
        );
        const unresolved: string[] = [];
        for (const { id } of due.rows) {
            if (signal?.aborted) break;
            try {
                const item = await this.reserve(id, rail, managed);
                if (!item) continue;
                if (item !== 'lookup') await rail.send(item);
                const result = await this.reconcile(id, rail);
                if (!result || result.balances.reserved || result.state === 'review') unresolved.push(id);
            } catch {
                // The next sweep only queries the stable reference. Never retry a send on a timeout.
                unresolved.push(id);
            }
        }
        return unresolved;
    }
}
