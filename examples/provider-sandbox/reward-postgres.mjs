// Run only through the backend disposable PostgreSQL runner.
import { isDeepStrictEqual } from 'node:util'
import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createTestPool } from '../../apps/backend/src/testing/postgres/test-database.ts'
import { RewardLedger } from '../../apps/backend/src/services/rewards/ledger.ts'
import { fixtures, offer } from './fixtures.mjs'
import { profiles } from './contract.mjs'
import { simulate } from './simulator.mjs'

import { installRewardFixtures } from '../../apps/backend/src/testing/postgres/reward-schema.ts'

before(installRewardFixtures)

for (const profile of ['reserve', 'prefund']) {
  test(profile + ' checkout through the simulator, statement, return and release', async t => {
    const db = createTestPool()
    t.after(() => db.end())
    const pool = randomUUID()
    await db.query('INSERT INTO reward_test_pools (id,available) VALUES ($1,50000)', [pool])
    let now = Date.parse(fixtures.confirm.input.occurredAt)
    const ledger = new RewardLedger(db, () => now)
    const scoped = body => ({ ...body, connectionId: pool })
    let reward
    const send = async (id, { body }) => {
      if (id === 'activate') return { ...fixtures.activate.output, capabilities: profiles[profile] }
      if (id === 'commit') reward = await ledger.commit(normalizeCommit(scoped(body), profile, pool))
      if (id === 'confirm') await ledger.accept(normalizeEvent(scoped(body), 'charge'))
      if (id === 'reward') assert.equal((await ledger.inspect(reward)).state, 'pending')
      return fixtures[id].output
    }
    const checkout = await simulate({ enabled: true, profile, send })
    const sent = []
    const rail = {
      mode: 'synthetic', pool,
      async send(i) { sent.push(i) },
      async lookup(i) { return { ...sent.find(item => item.reference === i.reference), status: 'success' } },
    }
    now += offer.waitingSeconds * 1000
    await ledger.tick(rail)
    assert.equal(sent.length, 0)
    await ledger.batch(checkout.comparison.fundingMinor, [
      { ...normalizeEvent(scoped(fixtures.settle.input), 'settlement'), funding: profile },
    ])
    await ledger.accept(normalizeEvent(scoped(fixtures.reverse.input), 'adjustment'))
    await ledger.tick(rail)
    await ledger.tick(rail)
    assert.deepEqual(sent.map(i => i.amount), [30000])
    const result = await ledger.inspect(reward)
    assert.equal(result.state, 'paid')
    assert.equal(result.commission, 6000)
    assert.equal(result.balances.sponsorCredit, -24000)
  })
}

// This mapping is for fixed trusted examples only. No remote events are accepted.
function normalizeCommit(body, funding, pool) {
  const { campaignVersion, orderRevision, quoteId, ...terms } = body
  const quote = fixtures.quote.output
  assert.equal(campaignVersion, quote.campaignVersion)
  assert.equal(orderRevision, fixtures.quote.input.orderRevision)
  assert.equal(quoteId, quote.quoteId)
  const { rewardBps, commissionOnRewardBps, capMinor, waitingSeconds, release } = offer
  return {
    ...terms, pool, merchant: pool, recipient: 'fictional', surchargeMinor: 0, feeMinor: 0,
    chargeUntil: Date.parse(fixtures.commit.output.chargeUntil),
    eligibleMinor: quote.eligibleMinor,
    policy: { rewardBps, commissionOnRewardBps, capMinor, waitingSeconds, release, funding },
  }
}

function normalizeEvent({ occurredAt, objectRef, ...event }, type) {
  assert.ok(objectRef)
  return { ...event, type, occurredAt: Date.parse(occurredAt) }
}

// Optional redacted evidence from a previously verified sandbox run. No API calls or transfers.
if (process.env.AWOOF_TEST_REPLAY !== undefined) {
  test('replay verified split with synthetic funding and reconcile a late full refund', async t => {
    let snapshot
    try {
      snapshot = JSON.parse(process.env.AWOOF_TEST_REPLAY)
    } catch {
      throw new Error('Invalid sandbox summary JSON')
    }
    assert.ok(isDeepStrictEqual(snapshot, {
      domain: 'test', currency: 'NGN', gross: 1000000, surcharge: 25381, charged: 1025381,
      allocated: 60000, transfer: 50000, refunded: 1025381, status: 'processed',
    }), 'Unexpected sandbox summary')
    const db = createTestPool()
    t.after(() => db.end())
    const pool = randomUUID()
    await db.query('INSERT INTO reward_test_pools (id,available) VALUES ($1,$2)', [pool, snapshot.transfer])
    let now = Date.parse(fixtures.confirm.input.occurredAt)
    const ledger = new RewardLedger(db, () => now)
    const scoped = body => ({ ...body, connectionId: pool })
    const terms = normalizeCommit(scoped(fixtures.commit.input), 'reserve', pool)
    const id = await ledger.commit({ ...terms, grossMinor: snapshot.gross, surchargeMinor: snapshot.surcharge })
    await ledger.accept({ ...normalizeEvent(scoped(fixtures.confirm.input), 'charge'), chargedMinor: snapshot.charged })
    now += offer.waitingSeconds * 1000
    const sent = []
    const rail = {
      mode: 'synthetic', pool,
      async send(i) { sent.push(i) },
      async lookup(i) { return { ...i, amount: snapshot.transfer, status: 'success' } },
    }
    await ledger.tick(rail)
    assert.equal(sent.length, 0)
    await ledger.batch(snapshot.allocated, [
      { ...normalizeEvent(scoped(fixtures.settle.input), 'settlement'), funding: 'reserve' },
    ])
    await ledger.tick(rail)
    assert.equal((await ledger.inspect(id)).state, 'paid')
    const adjustment = { ...normalizeEvent(scoped(fixtures.reverse.input), 'adjustment'),
      amountMinor: snapshot.refunded, eligibleAdjustmentMinor: snapshot.gross, occurredAt: now }
    await ledger.accept({ ...adjustment, eventId: 'pending', status: 'pending' })
    assert.equal((await ledger.inspect(id)).frozen, true)
    await ledger.accept({ ...adjustment, sourceVersion: 2, status: snapshot.status })
    await ledger.tick(rail)
    const result = await ledger.inspect(id)
    assert.deepEqual(sent.map(i => i.amount), [snapshot.transfer])
    assert.equal(result.recovery, snapshot.transfer)
    assert.equal(result.commission, 0)
    assert.equal(result.state, 'review')
  })
}
