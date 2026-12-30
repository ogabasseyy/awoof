import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, test } from 'node:test';
import { createTestPool } from './test-database.js';
import { RewardLedger, type Instruction, type Rail, type Receipt } from '../../services/rewards/ledger.js';

import { installRewardFixtures } from './reward-schema.js';

before(installRewardFixtures);

async function setup(t: import('node:test').TestContext, liquidity = 51000) {
    const db = createTestPool();
    t.after(() => db.end());
    const pool = randomUUID();
    const at = Date.parse('2027-01-15T12:00:00Z');
    let now = at;
    const order = {
        merchant: randomUUID(),
        connectionId: randomUUID(),
        purchaseRef: 'order',
        attemptRef: 'attempt',
        holdRef: 'hold',
        paymentRef: 'pay',
        recipient: randomUUID(),
        pool,
        currency: 'NGN',
        policy: {
            rewardBps: 500,
            commissionOnRewardBps: 2000,
            capMinor: 50000,
            waitingSeconds: 604800,
            release: 'elapsed',
            funding: 'reserve',
        },
        eligibleMinor: 1000000,
        grossMinor: 1000000,
        surchargeMinor: 25381,
        feeMinor: 1000,
        chargeUntil: at + 300000,
        fundingRequiredMinor: 60000,
    };
    const engine = () => new RewardLedger(db, () => now);
    const ledger = engine();
    await db.query('INSERT INTO reward_test_pools (id,available) VALUES ($1,$2)', [pool, liquidity]);
    const sent: Instruction[] = [];
    const receipts = new Map<string, Receipt>();
    const rail: Rail = {
        mode: 'synthetic',
        pool,
        async send(i) {
            sent.push(i);
            receipts.set(i.reference, { ...i, status: 'success' });
        },
        async lookup(i) {
            return receipts.get(i.reference);
        },
    };
    const scope = { connectionId: order.connectionId, purchaseRef: 'order', attemptRef: 'attempt' };
    const event = (e: object) => ({
        ...scope,
        eventId: randomUUID(),
        sourceVersion: 1,
        occurredAt: at,
        currency: 'NGN',
        ...e,
    });
    const pay = event({ type: 'charge', paymentRef: 'pay', chargedMinor: 1025381 });
    const fund = event({
        type: 'settlement',
        funding: 'reserve',
        holdRef: 'hold',
        batchRef: 'batch',
        lineRef: '1',
        amountMinor: 60000,
        action: 'allocate',
    });
    const refund = (status: string, sourceVersion = 1) =>
        event({
            type: 'adjustment',
            kind: 'refund',
            status,
            sourceVersion,
            adjustmentRef: 'adjust',
            paymentRef: 'pay',
            amountMinor: 400000,
            eligibleAdjustmentMinor: 400000,
        });
    const advance = () => {
        now += 604800000;
    };
    return { db, pool, order, engine, ledger, rail, receipts, sent, pay, fund, event, refund, advance };
}

test('verified split, partial settlement, pending refund, repricing and exactly one automatic release', async (t) => {
    const { db, order, engine, ledger, rail, sent, pay, fund, event, refund, advance } = await setup(t);
    const id = await ledger.commit(order);
    assert.equal(await ledger.commit(order), id);
    await ledger.accept({ ...fund, amountMinor: 30000 });
    await ledger.accept(pay);
    await ledger.accept(pay);
    await ledger.accept({ ...pay, eventId: randomUUID() });
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    advance();
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await ledger.accept(refund('pending'));
    await ledger.accept({
        ...fund,
        eventId: randomUUID(),
        batchRef: 'batch2',
        lineRef: '2',
        amountMinor: 30000,
    });
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await ledger.accept(refund('processed', 2));
    await ledger.accept(refund('pending'));
    await ledger.accept(refund('processed', 2));
    const state = await ledger.inspect(id);
    assert.equal(state.cashback, 30000);
    assert.equal(state.commission, 6000);
    await Promise.all([ledger.tick(rail), engine().tick(rail)]);
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.amount, 30000);
    assert.equal((await ledger.inspect(id)).state, 'paid');
    await ledger.accept({
        ...refund('processed'),
        adjustmentRef: 'rest',
        amountMinor: 625381,
        eligibleAdjustmentMinor: 600000,
    });
    const late = await ledger.inspect(id);
    assert.equal(late.recovery, 30000);
    assert.equal(late.commission, 0);
    assert.equal(late.state, 'review');
    await ledger.tick(rail);
    assert.equal(sent.length, 1);
    const journal = await db.query(
        'SELECT sum(amount) balance,count(*) postings FROM reward_test_journal WHERE reward_id=$1',
        [id],
    );
    assert.equal(Number(journal.rows[0].balance), 0);
    assert(Number(journal.rows[0].postings) > 0);
    await assert.rejects(ledger.accept(event({ ...pay, paymentRef: 'wrong' })));
});

test('uncertain transfer, refund while in flight, restart, then verified transfer reversal', async (t) => {
    const { db, pool, order, engine, ledger, rail, sent, receipts, pay, fund, refund, advance } =
        await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    advance();
    await ledger.tick({
        ...rail,
        async send(i) {
            sent.push(i);
            throw Error('lost response');
        },
    });
    assert.equal((await ledger.inspect(id)).state, 'processing');
    await ledger.accept(refund('processed'));
    assert.deepEqual(await engine().tick(rail), [id]);
    assert.equal(sent.length, 1);
    const i = sent[0]!;
    receipts.set(i.reference, { ...i, status: 'success' });
    await engine().tick(rail);
    assert.equal((await ledger.inspect(id)).recovery, 20000);
    const balance = async () =>
        Number(
            (await db.query('SELECT available FROM reward_test_pools WHERE id=$1', [pool])).rows[0].available,
        );
    assert.equal(await balance(), 0);
    receipts.set(i.reference, { ...i, status: 'reversed' });
    await ledger.reconcile(id, rail);
    assert.equal(await balance(), 51000);
    await ledger.reconcile(id, rail);
    assert.equal(await balance(), 51000);
    const after = await ledger.inspect(id);
    assert.equal(after.recovery, 0);
    assert.equal(after.cashback, 30000);
    assert.equal(after.state, 'review');
    assert.equal(sent.length, 1);
});

test('automatic sweep, fulfilled prefund, out-of-order lines and settlement reversal', async (t) => {
    const { order, ledger, rail, pay, fund: reserveLine, advance, sent, event } = await setup(t);
    const fund = { ...reserveLine, funding: 'prefund' };
    const id = await ledger.commit({
        ...order,
        policy: { ...order.policy, release: 'fulfilment', funding: 'prefund' },
    });
    await assert.rejects(ledger.accept(reserveLine));
    const second = { ...fund, eventId: randomUUID(), lineRef: '2', amountMinor: 40000 };
    const lines = [{ ...fund, amountMinor: 20000 }, second];
    await assert.rejects(ledger.batch(59999, lines));
    assert.equal((await ledger.inspect(id)).funded, 0);
    await ledger.batch(60000, lines);
    await ledger.batch(60000, lines);
    await ledger.accept(pay);
    advance();
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await ledger.accept(
        event({ type: 'fulfilment', action: 'fulfilled', occurredAt: pay.occurredAt + 604800000 }),
    );
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await ledger.accept({ ...second, eventId: randomUUID(), action: 'reverse', sourceVersion: 2 });
    await ledger.batch(
        60000,
        lines.map((line) => ({ ...line, eventId: randomUUID() })),
    );
    advance();
    await ledger.tick(rail);
    assert.equal((await ledger.inspect(id)).funded, 20000);
    assert.equal(sent.length, 0);
    await ledger.accept({ ...second, eventId: randomUUID(), batchRef: 'batch2', lineRef: '3' });
    const stop = new AbortController();
    const worker = ledger.run(rail, stop.signal, 10);
    try {
        for (let n = 0; n < 100 && !sent.length; n++) await new Promise((resolve) => setTimeout(resolve, 10));
    } finally {
        stop.abort();
        await worker;
    }
    assert.equal((await ledger.inspect(id)).state, 'paid');
    assert.equal(sent.length, 1);
});

test('one shared balance covers only one concurrent payout including sponsor fee, even after restart', async (t) => {
    const { db, order, ledger, engine, rail, pay, fund, advance, sent, pool } = await setup(t);
    const first = await ledger.commit(order);
    const other = { ...order, connectionId: randomUUID(), purchaseRef: 'order2' };
    await assert.rejects(ledger.commit({ ...other, purchaseRef: order.purchaseRef }));
    await ledger.commit(other);
    await ledger.accept(pay);
    await ledger.accept(fund);
    const scope = { connectionId: other.connectionId, purchaseRef: other.purchaseRef };
    await ledger.accept({ ...pay, ...scope });
    await ledger.accept({ ...fund, ...scope });
    advance();
    await db.query('UPDATE reward_test_pools SET paused=true WHERE id=$1', [pool]);
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await db.query('UPDATE reward_test_pools SET paused=false WHERE id=$1', [pool]);
    await Promise.all([ledger.tick(rail), engine().tick(rail)]);
    assert.equal(sent.length, 1);
    assert.equal(
        Number(
            (await db.query('SELECT available FROM reward_test_pools WHERE id=$1', [pool])).rows[0].available,
        ),
        0,
    );
    await assert.rejects(ledger.reconcile(first, { ...rail, pool: randomUUID() }));
});

test('pending or lost disputes, failed refund, cumulative cap, late charge and wrong beneficiary', async (t) => {
    const { order, ledger, rail, pay, fund, advance, sent, refund } = await setup(t);
    const id = await ledger.commit({
        ...order,
        policy: { ...order.policy, capMinor: 30000 },
        fundingRequiredMinor: 36000,
    });
    await ledger.accept(pay);
    await ledger.accept({ ...fund, amountMinor: 36000 });
    advance();
    await ledger.accept(refund('pending'));
    await ledger.accept(refund('failed', 2));
    await ledger.accept({ ...refund('pending'), kind: 'dispute', adjustmentRef: 'd' });
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await ledger.accept({ ...refund('lost', 2), kind: 'dispute', adjustmentRef: 'd' });
    assert.equal((await ledger.inspect(id)).cashback, 30000);
    await ledger.tick({
        ...rail,
        async lookup(i) {
            return { ...i, recipient: 'wrong', status: 'success' };
        },
    });
    assert.equal((await ledger.inspect(id)).state, 'review');
    assert.equal(sent.length, 1);
    const next = await setup(t);
    const late = await next.ledger.commit({ ...next.order, chargeUntil: pay.occurredAt - 1 });
    await next.ledger.accept(next.pay);
    assert.equal((await next.ledger.inspect(late)).state, 'review');
});

test('duplicate economic lines, replay conflict, cross-order binding and full return cannot pay', async (t) => {
    const { order, ledger, rail, pay, fund, advance, sent, refund } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    await ledger.accept({ ...fund, eventId: randomUUID() });
    assert.equal((await ledger.inspect(id)).funded, 60000);
    await assert.rejects(ledger.accept({ ...fund, holdRef: 'wrong' }));
    await ledger.accept({ ...refund('processed'), amountMinor: 1025381, eligibleAdjustmentMinor: 1000000 });
    assert.equal((await ledger.inspect(id)).state, 'reversed');
    await assert.rejects(ledger.accept({ ...fund, amountMinor: 1 }));
    await ledger.accept({ ...pay, chargedMinor: 1 });
    assert.equal((await ledger.inspect(id)).state, 'review');
    advance();
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
});

test('failed transfer restores fee and principal exactly once and requires review', async (t) => {
    const { order, ledger, rail, pay, fund, advance, sent, db, pool } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    advance();
    const failing: Rail = {
        ...rail,
        async lookup(i) {
            return { ...i, status: 'failed' };
        },
    };
    await ledger.tick(failing);
    await ledger.reconcile(id, failing);
    await ledger.tick(failing);
    assert.equal((await ledger.inspect(id)).state, 'review');
    assert.equal(sent.length, 1);
    assert.equal(
        Number(
            (await db.query('SELECT available FROM reward_test_pools WHERE id=$1', [pool])).rows[0].available,
        ),
        51000,
    );
});

test('overlapping lost dispute and refund cannot trigger a payout', async (t) => {
    const { order, ledger, rail, pay, fund, advance, sent, refund } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    await ledger.accept(refund('processed'));
    await ledger.accept({ ...refund('lost'), kind: 'dispute', adjustmentRef: 'd' });
    advance();
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    assert.equal((await ledger.inspect(id)).state, 'review');
});

test('sealed statement cannot receive extra lines via single-event delivery', async (t) => {
    const { ledger, order, fund } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.batch(30000, [{ ...fund, amountMinor: 30000 }]);
    await assert.rejects(
        ledger.accept({ ...fund, amountMinor: 30000, lineRef: 'extra', eventId: randomUUID() }),
    );
    assert.equal((await ledger.inspect(id)).funded, 30000);
});

test('reject commitments whose exact charge exceeds the supported amount', async (t) => {
    const { ledger, order } = await setup(t);
    await assert.rejects(ledger.commit({ ...order, grossMinor: 1_000_000_000_000, surchargeMinor: 1 }));
    await ledger.commit({ ...order, grossMinor: 999_999_999_999, surchargeMinor: 1 });
});

test('corrected overfunding releases only after the reversal', async (t) => {
    const { ledger, order, pay, fund, rail, sent, advance } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    await ledger.accept({ ...fund, eventId: randomUUID(), batchRef: 'replacement' });
    advance();
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    assert.equal((await ledger.inspect(id)).state, 'review');
    await ledger.accept({ ...fund, eventId: randomUUID(), sourceVersion: 2, action: 'reverse' });
    await ledger.tick(rail);
    assert.equal(sent.length, 1);
});

test('invalid cumulative return preserves validated recovery', async (t) => {
    const { ledger, order, pay, fund, rail, refund, advance } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    advance();
    await ledger.tick(rail);
    await ledger.accept(refund('processed'));
    await ledger.accept({
        ...refund('processed'),
        adjustmentRef: 'extra',
        amountMinor: 625382,
        eligibleAdjustmentMinor: 600000,
    });
    const result = await ledger.inspect(id);
    assert.equal(result.state, 'review');
    assert.equal(result.recovery, 20000);
    assert.equal(result.commission, 6000);
});

test('abort after first dispatch stops the remaining sweep', async (t) => {
    const { ledger, order, pay, fund, rail, sent, advance } = await setup(t, 102000);
    for (const ref of ['a', 'b']) {
        const scope = { connectionId: randomUUID(), purchaseRef: ref };
        await ledger.commit({ ...order, ...scope });
        await ledger.accept({ ...pay, ...scope });
        await ledger.accept({ ...fund, ...scope });
    }
    advance();
    const stop = new AbortController();
    await ledger.run(
        {
            ...rail,
            async send(i) {
                await rail.send(i);
                stop.abort();
            },
        },
        stop.signal,
        10,
    );
    assert.equal(sent.length, 1);
});

test('sweep retries a transient error and projects a multi-line statement once', async (t) => {
    const { ledger, order, pay, fund, rail, advance, db } = await setup(t);
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.batch(
        60000,
        [1, 2].map((n) => ({ ...fund, lineRef: String(n), eventId: randomUUID(), amountMinor: 30000 })),
    );
    const entries = await db.query(
        "SELECT count(*) FROM reward_test_journal WHERE reward_id=$1 AND account='providerAllocation'",
        [id],
    );
    assert.equal(Number(entries.rows[0].count), 1);
    advance();
    const stop = new AbortController();
    const original = ledger.tick.bind(ledger);
    let count = 0;
    ledger.tick = async (r) => {
        if (++count === 1) throw Error('transient');
        stop.abort();
        return original(r);
    };
    await ledger.run(rail, stop.signal, 10);
    assert.equal(count, 2);
});

test('sandbox dispatch is explicitly bound and recovery survives a restart', async (t) => {
    const { ledger, db, order, pay, fund, rail, advance, refund, sent } = await setup(t);
    const sandbox = { ...rail, mode: 'sandbox' as const };
    const id = await ledger.commit(order);
    await ledger.accept(pay);
    await ledger.accept(fund);
    advance();
    await assert.rejects(ledger.tick(sandbox));
    const worker = new RewardLedger(db, () => pay.occurredAt + 604800000, sandbox);
    await assert.rejects(worker.tick({ ...sandbox }));
    await worker.tick(sandbox);
    assert.equal(sent.length, 1);
    await ledger.accept(refund('processed'));
    const restarted = new RewardLedger(db, undefined, sandbox);
    assert.deepEqual(await restarted.recover(sandbox), [{ id, amount: 20000, state: 'review' }]);
    assert.equal(sent.length, 1);
});

async function smallReward(
    s: Awaited<ReturnType<typeof setup>>,
    amount: number,
    account = 'student-a',
    recipient = s.order.recipient,
    partner?: { merchant: string; connectionId: string; payoutNetwork?: string },
) {
    const ref = randomUUID();
    const scope = {
        purchaseRef: ref,
        attemptRef: ref,
        connectionId: partner?.connectionId ?? s.order.connectionId,
    };
    const funding = amount + Math.floor(amount / 5);
    const id = await s.ledger.commit({
        ...s.order,
        ...scope,
        recipient,
        ...partner,
        rewardAccount: account,
        paymentRef: ref,
        holdRef: ref,
        grossMinor: amount * 20,
        eligibleMinor: amount * 20,
        surchargeMinor: 0,
        fundingRequiredMinor: funding,
    });
    await s.ledger.accept({
        ...s.pay,
        ...scope,
        paymentRef: ref,
        eventId: randomUUID(),
        chargedMinor: amount * 20,
    });
    await s.ledger.accept({
        ...s.fund,
        ...scope,
        holdRef: ref,
        batchRef: ref,
        eventId: randomUUID(),
        amountMinor: funding,
    });
    return {
        id,
        refund: {
            ...s.refund('processed'),
            ...scope,
            paymentRef: ref,
            amountMinor: amount * 20,
            eligibleAdjustmentMinor: amount * 20,
        },
    };
}

test('accumulate through restart, reserve one fee at 5000 kobo, isolate accounts and recover attributed refunds', async (t) => {
    const s = await setup(t, 6000);
    const first = await smallReward(s, 4999);
    await smallReward(s, 1, 'other');
    await smallReward(s, 1, 'student-a', randomUUID());
    s.advance();
    await s.ledger.tick(s.rail);
    assert.equal(s.sent.length, 0);
    const last = await smallReward(s, 1);
    await Promise.all([s.engine().tick(s.rail), s.engine().tick(s.rail)]);
    assert.equal(s.sent.length, 1);
    assert.equal(s.sent[0]?.amount, 5000);
    assert.equal(s.sent[0]?.fee, 1000);
    for (const key of [first.id, last.id]) assert.equal((await s.ledger.inspect(key)).state, 'paid');
    await s.ledger.accept(first.refund);
    assert.equal((await s.ledger.inspect(first.id)).recovery, 4999);
    assert.equal((await s.ledger.inspect(last.id)).state, 'paid');
    const transfer = s.sent[0]!;
    s.receipts.set(transfer.reference, { ...transfer, status: 'reversed' });
    await Promise.all([s.engine().recover(s.rail), s.engine().recover(s.rail)]);
    assert.equal(
        (await s.db.query('SELECT available::int AS n FROM reward_test_pools WHERE id=$1', [s.pool])).rows[0]
            .n,
        6000,
    );
    await s.ledger.tick(s.rail);
    assert.equal(s.sent.length, 1);
});

test('a pre-release refund drops out and an uncertain pooled transfer is never resent', async (t) => {
    const s = await setup(t);
    const old = await smallReward(s, 4000);
    await s.ledger.accept(old.refund);
    const first = await smallReward(s, 4000);
    s.advance();
    await s.ledger.tick(s.rail);
    assert.equal(s.sent.length, 0);
    const second = await smallReward(s, 4000);
    s.rail.send = async (i) => {
        s.sent.push(i);
        throw Error('timeout');
    };
    await s.ledger.tick(s.rail);
    await s.engine().tick(s.rail);
    assert.equal(s.sent.length, 1);
    const sent = s.sent[0]!;
    assert.equal(sent.amount, 8000);
    const missing = await s.engine().recover(s.rail);
    assert.deepEqual(missing.map((r) => r.id).sort(), [first.id, second.id].sort());
    assert.ok(missing.every((r) => r.state === 'unconfirmed'));
    s.receipts.set(sent.reference, { ...sent, status: 'success' });
    await s.engine().recover(s.rail);
    for (const key of [first.id, second.id]) assert.equal((await s.ledger.inspect(key)).state, 'paid');
});

test('only the same funded network and student can cross merchant boundaries', async (t) => {
    const s = await setup(t, 6000);
    const purchase = (amount: number, merchant: string, payoutNetwork?: string, account = 'student-a') =>
        smallReward(s, amount, account, s.order.recipient, {
            merchant,
            connectionId: randomUUID(),
            ...(payoutNetwork && { payoutNetwork }),
        });
    const a = await purchase(4000, 'electronics', 'partners');
    const separate = await purchase(1000, 'books', 'other');
    const local = await purchase(1000, 'electronics');
    const other = await purchase(1000, 'travel', 'partners', 'student-b');
    s.advance();
    await s.ledger.tick(s.rail);
    assert.equal(s.sent.length, 0);
    const b = await purchase(1000, 'travel', 'partners');
    await Promise.all([s.engine().tick(s.rail), s.engine().tick(s.rail)]);
    assert.deepEqual(
        s.sent.map((i) => [i.amount, i.fee]),
        [[5000, 1000]],
    );
    for (const item of [separate, local, other])
        assert.equal((await s.ledger.inspect(item.id)).state, 'available');
    await s.ledger.accept(a.refund);
    assert.deepEqual(await s.engine().recover(s.rail), [{ id: a.id, amount: 4000, state: 'review' }]);
    assert.equal((await s.ledger.inspect(b.id)).state, 'paid');
    assert.equal((await s.ledger.inspect(b.id)).commission, 200);
});

test('a concurrent terminal reversal takes precedence over an unavailable lookup', async (t) => {
    const s = await setup(t);
    const id = await s.ledger.commit(s.order);
    await s.ledger.accept(s.pay);
    await s.ledger.accept(s.fund);
    s.advance();
    await s.ledger.tick(s.rail);
    const cases = await s.engine().recover({
        ...s.rail,
        async lookup() {
            await s.ledger.reconcile(id, {
                ...s.rail,
                async lookup(i) {
                    return { ...i, status: 'reversed' };
                },
            });
            return undefined;
        },
    });
    assert.deepEqual(cases, [{ id, amount: 0, state: 'review' }]);
});

test('worker binds imported statements, respects merchant and pool stops, and resumes without duplicate sends', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const { db, rail, order, pay, fund, advance, sent, refund, ledger } = await setup(t);
    const id = await ledger.commit(order);
    const worker = new RewardWorker(db, ledger, rail);
    const source = { merchant: order.merchant, connectionId: order.connectionId };
    const feed = { ...source, events: [pay], statements: [{ totalMinor: 60000, lines: [fund] }] };
    advance();
    await assert.rejects(worker.sweep([feed]), /disabled/);
    await db.query('INSERT INTO reward_test_connections(pool,merchant,connection,enabled) VALUES ($1,$2,$3,true)',
        [rail.pool, source.merchant, source.connectionId]);
    await assert.rejects(worker.sweep([]), /Incomplete/);
    await assert.rejects(worker.sweep([{ ...feed, merchant: 'other' }]));
    await assert.rejects(worker.sweep([{ ...feed, statements: [{ totalMinor: 1, lines: [fund] }] }]));
    await db.query('UPDATE reward_test_pools SET paused=true WHERE id=$1', [rail.pool]);
    await worker.sweep([feed]);
    await db.query('UPDATE reward_test_pools SET paused=false WHERE id=$1', [rail.pool]);
    await db.query('UPDATE reward_test_connections SET enabled=false WHERE pool=$1', [rail.pool]);
    await ledger.tick(rail);
    assert.equal(sent.length, 0);
    await db.query('UPDATE reward_test_connections SET enabled=true WHERE pool=$1', [rail.pool]);
    await worker.sweep([feed]);
    await new RewardWorker(db, ledger, rail).sweep([feed]);
    assert.equal(sent.length, 1);
    const report = await worker.sweep([{ ...feed, events: [refund('processed')] }]);
    assert.ok(report.review.some((row: { id: string }) => row.id === id));
    assert.equal(sent.length, 1);
});

test('two merchant imports hold 4000, release 5000 once, reconcile a late reversal', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const s = await setup(t, 6000);
    const worker = new RewardWorker(s.db, s.ledger, s.rail);
    const imported = process.env.AWOOF_QA_CHARGES ? JSON.parse(process.env.AWOOF_QA_CHARGES) : undefined;
    const feeds: import('../../services/rewards/worker.js').Feed[] = [];
    const ids: string[] = [];
    for (const [index, merchant] of ['qa-electronics', 'qa-travel'].entries()) {
        const grossMinor = index ? 20000 : 80000;
        const surchargeMinor = index ? 305 : 1219;
        const event = imported?.[index] ?? { ...s.pay, connectionId: merchant, chargedMinor: grossMinor + surchargeMinor };
        assert.equal(event.connectionId, merchant);
        assert.equal(event.chargedMinor, grossMinor + surchargeMinor);
        const { connectionId, attemptRef, purchaseRef, paymentRef } = event;
        const fundingRequiredMinor = grossMinor * 6 / 100;
        const terms = { ...s.order, merchant, connectionId, attemptRef, purchaseRef, paymentRef,
            grossMinor, eligibleMinor: grossMinor, surchargeMinor, fundingRequiredMinor,
            payoutNetwork: 'shared', rewardAccount: 'student', chargeUntil: event.occurredAt + 60000 };
        await s.db.query('INSERT INTO reward_test_connections(pool,merchant,connection,enabled) VALUES ($1,$2,$3,true)',
            [s.pool, merchant, connectionId]);
        ids.push(await s.ledger.commit(terms));
        const line = { ...s.fund, connectionId, attemptRef, purchaseRef, amountMinor: fundingRequiredMinor };
        feeds.push({ merchant, connectionId, events: [event], statements: [{ totalMinor: fundingRequiredMinor, lines: [line] }] });
        s.advance();
        await worker.sweep(feeds);
        assert.equal(s.sent.length, index);
    }
    assert.equal(s.sent[0]?.amount, 5000);
    await new RewardWorker(s.db, s.engine(), s.rail).sweep(feeds);
    assert.equal(s.sent.length, 1);
    const transfer = s.sent[0]!;
    s.receipts.set(transfer.reference, { ...transfer, status: 'reversed' });
    await worker.sweep(feeds);
    for (const id of ids) assert.notEqual((await s.ledger.inspect(id)).state, 'paid');
    assert.equal(s.sent.length, 1);
});

test('durable feed survives restart, stops on a stale snapshot and emits a heartbeat', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const { saveSnapshot, readSnapshots } = await import('../../services/rewards/inbox.js');
    const s = await setup(t);
    await s.ledger.commit(s.order);
    s.advance();
    await s.db.query('INSERT INTO reward_test_connections(pool,merchant,connection,enabled) VALUES ($1,$2,$3,true)',
        [s.pool, s.order.merchant, s.order.connectionId]);
    const feed = { merchant: s.order.merchant, connectionId: s.order.connectionId, events: [s.pay],
        statements: [{ totalMinor: 60000, lines: [s.fund] }] };
    const now = Date.now();
    await saveSnapshot(s.db, s.pool, feed, now - 1000);
    await assert.rejects(saveSnapshot(s.db, s.pool, { ...feed, events: [] }, now - 1000));
    await assert.rejects(saveSnapshot(s.db, s.pool, { ...feed, events: [] }, now));
    await assert.rejects(readSnapshots(s.db, s.pool, now + 121000));
    const controller = new AbortController();
    const restarted = new RewardWorker(s.db, s.engine(), s.rail);
    let observed;
    await restarted.run(controller.signal, () => readSnapshots(s.db, s.pool), async (report) => {
        observed = report;
        controller.abort();
    });
    assert.deepEqual(observed, { failed: false, review: 0, unresolved: 0 });
    assert.equal(s.sent.length, 1);
});

test('a newer refund snapshot fences the old sweep before reservation', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const { saveSnapshot, readSnapshots } = await import('../../services/rewards/inbox.js');
    const s = await setup(t);
    await s.ledger.commit(s.order);
    s.advance();
    await s.db.query('INSERT INTO reward_test_connections(pool,merchant,connection,enabled) VALUES ($1,$2,$3,true)',
        [s.pool, s.order.merchant, s.order.connectionId]);
    const feed = { merchant: s.order.merchant, connectionId: s.order.connectionId, events: [s.pay],
        statements: [{ totalMinor: 60000, lines: [s.fund] }] };
    await saveSnapshot(s.db, s.pool, feed, Date.now() - 1000);
    const previous = await readSnapshots(s.db, s.pool);
    await saveSnapshot(s.db, s.pool, { ...feed, events: [...feed.events, s.refund('pending')] }, Date.now());
    const worker = new RewardWorker(s.db, s.ledger, s.rail);
    await worker.sweep(previous);
    await worker.sweep(await readSnapshots(s.db, s.pool));
    assert.equal(s.sent.length, 0);
});

test('feed outage still reconciles reversals without another dispatch', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const s = await setup(t);
    const id = await s.ledger.commit(s.order);
    await s.ledger.accept(s.pay);
    await s.ledger.accept(s.fund);
    s.advance();
    await s.ledger.tick(s.rail);
    const transfer = s.sent[0]!;
    s.receipts.set(transfer.reference, { ...transfer, status: 'reversed' });
    const worker = new RewardWorker(s.db, s.ledger, s.rail);
    await assert.rejects(worker.sweep(async () => { throw Error('missing feed'); }), /missing feed/);
    assert.notEqual((await s.ledger.inspect(id)).state, 'paid');
    assert.equal(s.sent.length, 1);
});

test('feed outage preserves recovery counts and heartbeat rejection does not crash the worker', async (t) => {
    const { RewardWorker } = await import('../../services/rewards/worker.js');
    const s = await setup(t);
    const worker = new RewardWorker(s.db, s.ledger, s.rail);
    t.mock.method(s.ledger, 'recover', async () => ['review']);
    const controller = new AbortController();
    let summary;
    await worker.run(controller.signal, async () => { throw Error('feed unavailable'); }, async report => {
        summary = report;
        controller.abort();
        throw Error('heartbeat unavailable');
    });
    assert.deepEqual(summary, { failed: true, review: 1, unresolved: 0 });
});
