// Explicit, one-shot disposable test only. Never selected by the default CI plan.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join, isAbsolute } from 'node:path'
import { createTestPool } from '../../apps/backend/src/testing/postgres/test-database.ts'
import { installRewardFixtures } from '../../apps/backend/src/testing/postgres/reward-schema.ts'
import { RewardLedger } from '../../apps/backend/src/services/rewards/ledger.ts'
import { ingest, paystackTest } from './settlement.mjs'

test('Paystack Test transfer after synthetic funding and lookup-only recovery', async (t) => {
  const { AWOOF_TEST_DIR: dir, AWOOF_TEST_RECIPIENT: recipient, AWOOF_TEST_SUBACCOUNT: code } = process.env
  assert.ok(isAbsolute(dir))
  const provider = paystackTest({ key: process.env.AWOOF_TEST_KEY })
  const pool = randomUUID()
  const rail = await provider.rail(pool, recipient, (reference) => {
    writeFileSync(join(dir, 'sandbox-transfer.json'), JSON.stringify({ reference }), {
      flag: 'wx',
      mode: 0o600,
    })
  })
  await installRewardFixtures()
  const db = createTestPool()
  t.after(() => db.end())
  await db.query('INSERT INTO reward_test_pools (id,available) VALUES ($1,50000)', [pool])
  const ledger = new RewardLedger(db, Date.now, rail)
  const scope = { connectionId: pool, purchaseRef: randomUUID(), attemptRef: randomUUID() }
  const binding = { ...scope, holdRef: randomUUID(), paymentRef: randomUUID() }
  const now = Date.now()
  const id = await ledger.commit({
    ...binding,
    merchant: pool,
    pool,
    recipient,
    currency: 'NGN',
    chargeUntil: now + 60000,
    grossMinor: 1000000,
    eligibleMinor: 1000000,
    surchargeMinor: 0,
    feeMinor: 0,
    fundingRequiredMinor: 60000,
    policy: {
      rewardBps: 500,
      commissionOnRewardBps: 2000,
      capMinor: 50000,
      waitingSeconds: 0,
      release: 'elapsed',
      funding: 'reserve',
    },
  })
  await ledger.accept({
    ...scope,
    type: 'charge',
    eventId: 'test',
    currency: 'NGN',
    sourceVersion: 1,
    occurredAt: now,
    paymentRef: binding.paymentRef,
    chargedMinor: 1000000,
  })
  const statements = await provider.statements(code, { ...binding, id: 0, amountMinor: 60000 })
  assert.equal(statements.length, 0)
  await ledger.tick(rail)
  assert.equal((await ledger.inspect(id)).state, 'pending')
  await ingest(
    ledger,
    {
      connectionId: pool,
      batchRef: 'synthetic',
      currency: 'NGN',
      status: 'settled',
      totalMinor: 60000,
      lines: [{ paymentRef: binding.paymentRef, lineRef: 'fixture', amountMinor: 60000 }],
    },
    [{ ...binding, funding: 'reserve' }],
    now,
  )
  await ledger.tick(rail)
  const restarted = new RewardLedger(db, Date.now, rail)
  await restarted.recover(rail)
  assert.equal((await restarted.inspect(id)).state, 'paid')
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
    amountMinor: 1000000,
    eligibleAdjustmentMinor: 1000000,
    status: 'processed',
  })
  assert.deepEqual(await restarted.recover(rail), [{ id, amount: 50000, state: 'review' }])
})
