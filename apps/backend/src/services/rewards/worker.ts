import type { Pool } from 'pg';
import { setTimeout as delay } from 'node:timers/promises';
import { evidence } from './policy.js';
import type { Rail, RewardLedger } from './ledger.js';

export interface Feed {
    observed?: number;
    merchant: string;
    connectionId: string;
    events: unknown[];
    statements: { totalMinor: number; lines: unknown[] }[];
}

// Only authenticated adapters supply complete snapshots. Replay is safe after an interrupted sweep.
export class RewardWorker {
    constructor(private db: Pool, private ledger: RewardLedger, private rail: Rail) {}

    async sweep(input: Feed[] | (() => Promise<Feed[]>), signal?: AbortSignal,
        recovered?: (count: number) => void) {
        const lock = await this.db.connect();
        const key = this.rail.pool;
        const lost = new AbortController();
        const onError = (error: Error) => lost.abort(error);
        lock.on('error', onError);
        const active = signal ? AbortSignal.any([signal, lost.signal]) : lost.signal;
        let held = false;
        try {
            held = (await lock.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok', [key])).rows[0].ok;
            if (!held) throw Error('Sweep already running');
            let feeds: Feed[];
            let review;
            try {
                feeds = typeof input === 'function' ? await input() : input;
                lost.signal.throwIfAborted();
                const gates = await lock.query<{ merchant: string; connection: string; enabled: boolean }>(
                    'SELECT merchant,connection,enabled FROM reward_test_connections WHERE pool=$1', [key]);
                if (!gates.rowCount) throw Error('Pool disabled');
                const pending = new Map(gates.rows.map(g => [g.connection, g]));
                for (const feed of feeds) {
                    const gate = pending.get(feed.connectionId);
                    if (!gate || gate.merchant !== feed.merchant) throw Error('Unexpected merchant feed');
                    pending.delete(feed.connectionId);
                    const check = async (raw: unknown) => {
                        const e = evidence.parse(raw);
                        if (e.connectionId !== feed.connectionId) throw Error('Wrong connection');
                        const match = await lock.query(
                            `SELECT 1 FROM reward_test_orders WHERE pool=$1 AND terms->>'merchant'=$2
                                AND terms->>'connectionId'=$3 AND terms->>'attemptRef'=$4`,
                            [key, feed.merchant, feed.connectionId, e.attemptRef],
                        );
                        if (!match.rowCount) throw Error('Unbound order');
                        return e;
                    };
                    for (const raw of feed.events) {
                        const event = await check(raw);
                        if (event.type === 'settlement' && event.action === 'allocate') throw Error('Statement required');
                        await this.ledger.accept(event);
                    }
                    for (const batch of feed.statements) {
                        if (!batch.lines.length || batch.lines.length > 1000) throw Error('Statement size');
                        const lines = [];
                        for (const line of batch.lines) lines.push(await check(line));
                        await this.ledger.batch(batch.totalMinor, lines);
                    }
                }
                if (pending.size) throw Error('Incomplete merchant feed');
            } finally {
                // Lookup only. A failed import must still settle outstanding instructions.
                review = await this.ledger.recover(this.rail);
                recovered?.(review.length);
            }
            lost.signal.throwIfAborted();
            const unresolved = await this.ledger.tick(this.rail, active, new Map(feeds.map(f => [f.connectionId, f.observed])));
            lost.signal.throwIfAborted();
            return { review, unresolved };
        } finally {
            try {
                if (held && !lost.signal.aborted) await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
            } finally {
                lock.release(true);
                lock.off('error', onError);
            }
        }
    }

    async run(signal: AbortSignal, load: (signal: AbortSignal) => Promise<Feed[]>,
        alert: (summary: { failed: boolean; review: number; unresolved: number }) => Promise<void>) {
        while (!signal.aborted) {
            let summary;
            let review = 0;
            try {
                const result = await this.sweep(() => load(signal), signal, count => { review = count; });
                summary = { failed: false, review: result.review.length, unresolved: result.unresolved.length };
            } catch {
                summary = { failed: true, review, unresolved: 0 };
            }
            if (signal.aborted) return;
            try {
                await alert(summary);
            } catch {
                console.error('Reward worker heartbeat delivery failed');
            }
            await delay(30000, undefined, { signal }).catch((error) => { if (!signal.aborted) throw error; });
        }
    }
}
