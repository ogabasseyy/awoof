// Explicit, one-shot disposable test only. Never selected by the default CI plan.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { createTestPool } from '../../apps/backend/src/testing/postgres/test-database.ts'
import { installRewardFixtures } from '../../apps/backend/src/testing/postgres/reward-schema.ts'
import { RewardLedger } from '../../apps/backend/src/services/rewards/ledger.ts'
import { RewardWorker } from '../../apps/backend/src/services/rewards/worker.ts'
import { saveSnapshot, readSnapshots } from '../../apps/backend/src/services/rewards/inbox.ts'
import { allocationBatch, paystackTest } from './settlement.mjs'

test('Paystack Test transfer after synthetic funding and lookup-only recovery', async (t) => {
  const { AWOOF_TEST_DIR: dir, AWOOF_TEST_RECIPIENT: recipient, AWOOF_TEST_SUBACCOUNT: code } = process.env
  assert.ok(isAbsolute(dir))
  const provider = paystackTest({ key: process.env.AWOOF_TEST_KEY })
  const pool = randomUUID()
  const threshold = process.env.AWOOF_TEST_THRESHOLD !== undefined
  const orders = threshold
    ? JSON.parse(process.env.AWOOF_TEST_THRESHOLD)
    : [{ amount: 1000000, reference: randomUUID(), merchantCheckoutId: randomUUID() }]
  const cross = process.env.AWOOF_TEST_CROSS_MERCHANT
  const merchants = ['qa-electronics', 'qa-travel']
  if (cross !== undefined) {
    assert.equal(cross, '1')
    assert.ok(threshold)
    assert.deepEqual(
      orders.map((o) => o.merchant),
      merchants,
    )
  }
  if (threshold) {
    assert.deepEqual(
      orders.map((o) => o.amount),
      [80000, 20000],
    )
    assert.notEqual(orders[0].reference, orders[1].reference)
    assert.notEqual(orders[0].merchantCheckoutId, orders[1].merchantCheckoutId)
  }
  const rewardAccount = randomUUID()
  const amount = threshold ? 5000 : 50000
  const rail = await provider.rail(
    pool,
    recipient,
    (reference) => {
      writeFileSync(join(dir, 'sandbox-transfer.json'), JSON.stringify({ reference, amount }), {
        flag: 'wx',
        mode: 0o600,
      })
    },
    amount,
  )
  await installRewardFixtures()
  const db = createTestPool()
  t.after(() => db.end())
  await db.query('INSERT INTO reward_test_pools (id,available) VALUES ($1,$2)', [pool, amount])
  const ids = []
  const feeds = new Map()
  for (const [index, order] of orders.entries()) {
    const expectedMerchant = cross ? merchants[index] : undefined
    const surcharge = threshold ? await provider.verifyCheckout(order, expectedMerchant) : 0
    const funding = (order.amount * 6) / 100
    const ledger = new RewardLedger(db, Date.now, rail)
    const scope = {
      connectionId: cross ? randomUUID() : pool,
      purchaseRef: order.merchantCheckoutId,
      attemptRef: randomUUID(),
    }
    const binding = { ...scope, holdRef: randomUUID(), paymentRef: order.reference }
    const now = Date.now()
    const id = await ledger.commit({
      ...binding,
      rewardAccount,
      merchant: expectedMerchant ?? pool,
      ...(cross && { payoutNetwork: 'qa-shared' }),
      pool,
      recipient,
      currency: 'NGN',
      chargeUntil: now + 60000,
      grossMinor: order.amount,
      eligibleMinor: order.amount,
      surchargeMinor: surcharge,
      feeMinor: 0,
      fundingRequiredMinor: funding,
      policy: {
        rewardBps: 500,
        commissionOnRewardBps: 2000,
        capMinor: 50000,
        waitingSeconds: 0,
        release: 'elapsed',
        funding: 'reserve',
      },
    })
    const charge = {
      ...scope,
      type: 'charge',
      eventId: randomUUID(),
      currency: 'NGN',
      sourceVersion: 1,
      occurredAt: now,
      paymentRef: binding.paymentRef,
      chargedMinor: order.amount + surcharge,
    }
    const merchant = expectedMerchant ?? pool
    if (!feeds.has(scope.connectionId)) {
      await db.query('INSERT INTO reward_test_connections (pool,merchant,connection,enabled) VALUES ($1,$2,$3,true)',
        [pool, merchant, scope.connectionId])
      feeds.set(scope.connectionId, { connectionId: scope.connectionId, merchant, events: [], statements: [] })
    }
    const feed = feeds.get(scope.connectionId)
    feed.events.push(charge)
    const worker = new RewardWorker(db, ledger, rail)
    const sweep = async () => {
      await saveSnapshot(db, pool, feed, Date.now())
      await worker.sweep(() => readSnapshots(db, pool))
    }
    const statements = await provider.statements(code, { ...binding, id: 0, amountMinor: funding })
    assert.equal(statements.length, 0)
    await sweep()
    assert.equal((await ledger.inspect(id)).state, 'pending')
    feed.statements.push(allocationBatch(
      {
        connectionId: scope.connectionId,
        batchRef: randomUUID(),
        currency: 'NGN',
        status: 'settled',
        totalMinor: funding,
        lines: [{ paymentRef: binding.paymentRef, lineRef: randomUUID(), amountMinor: funding }],
      },
      [{ ...binding, funding: 'reserve' }],
      now,
    ))
    await sweep()
    ids.push(id)
    if (threshold && ids.length === 1) {
      const first = await ledger.inspect(id)
      assert.equal(first.state, 'available')
      assert.equal(first.cashback, 4000)
      assert.equal((await db.query('SELECT * FROM reward_test_outbox')).rowCount, 0)
      console.log('Held 4000 kobo without dispatch')
      continue
    }
    const restarted = new RewardLedger(db, Date.now, rail)
    await restarted.recover(rail)
    await new RewardWorker(db, restarted, rail).sweep(() => readSnapshots(db, pool))
    for (const member of ids) assert.equal((await restarted.inspect(member)).state, 'paid')
    const result = await db.query(
      'SELECT COUNT(DISTINCT reference)::int AS transfers,SUM(amount)::int AS total FROM reward_test_outbox',
    )
    assert.deepEqual(result.rows, [{ transfers: 1, total: amount }])
    console.log('Paid', amount, 'kobo in one transfer for', ids.length, 'orders after simulated settlement')
    if (cross) {
      const allocations = await db.query(`SELECT terms->>'merchant' AS merchant, amount::int AS amount
        FROM reward_test_orders JOIN reward_test_outbox ON reward_id=id ORDER BY merchant`)
      assert.deepEqual(allocations.rows, [
        { merchant: 'qa-electronics', amount: 4000 },
        { merchant: 'qa-travel', amount: 1000 },
      ])
      console.log('Verified two merchant allocations on one transfer')
    }
    if (threshold) return
    await restarted.accept({
      ...scope,
      type: 'adjustment',
      eventId: 'late',
      currency: 'NGN',
      sourceVersion: 1,
      occurredAt: Date.now(),
      paymentRef: binding.paymentRef,
      adjustmentRef: 'synthetic-return',
      kind: 'refund',
      amountMinor: order.amount,
      eligibleAdjustmentMinor: order.amount,
      status: 'processed',
    })
    assert.deepEqual(await restarted.recover(rail), [{ id, amount: 50000, state: 'review' }])
  }
})
