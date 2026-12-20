import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ingest, paystackTest } from '../settlement.mjs'

const statement = {
  connectionId: 'demo',
  batchRef: 'batch',
  totalMinor: 60000,
  currency: 'NGN',
  status: 'settled',
  lines: [{ paymentRef: 'pay', lineRef: 'one', amountMinor: 60000 }],
}
const order = {
  connectionId: 'demo',
  purchaseRef: 'order',
  paymentRef: 'pay',
  attemptRef: 'a',
  holdRef: 'h',
  funding: 'reserve',
}
test('only settled, matched statements reach the ledger', async () => {
  const calls = []
  const ledger = { batch: async (...args) => calls.push(args) }
  for (const change of [
    { status: 'pending' },
    { currency: 'USD' },
    { connectionId: 'other' },
    { totalMinor: 1 },
    { lines: [] },
  ]) {
    await assert.rejects(ingest(ledger, { ...statement, ...change }, [order], 123))
  }
  assert.equal(calls.length, 0)
  await ingest(ledger, statement, [order], 123)
  assert.equal(calls[0][1][0].holdRef, 'h')
})
test('refuses non-test credentials before network use', () => {
  assert.throws(() => paystackTest({ key: 'invalid' }))
})

import { mapSettlement, reconcileFunding } from '../settlement.mjs'
test('test subaccount statement ingestion requires an exact unambiguous match', async () => {
  const batch = {
    id: 123,
    status: 'success',
    domain: 'test',
    currency: 'NGN',
    effective_amount: 60000,
    updatedAt: '2026-12-19T00:00:00Z',
  }
  const tx = { id: 42, reference: 'pay', domain: 'test', currency: 'NGN', status: 'success' }
  const expected = { ...order, id: 42, amountMinor: 60000 }
  for (const rows of [[], [tx, tx], [{ ...tx, status: 'reversed' }], [{ ...tx, domain: 'live' }]]) {
    assert.throws(() => mapSettlement(batch, rows, expected))
  }
  const mapped = mapSettlement(batch, [tx], expected)
  const calls = []
  const ledger = { batch: async (...args) => calls.push(args) }
  assert.equal(await reconcileFunding(ledger, { statements: async () => [] }, 'sub', expected), false)
  assert.equal(await reconcileFunding(ledger, { statements: async () => [mapped] }, 'sub', expected), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][1][0].paymentRef, undefined)
  assert.equal(calls[0][1][0].attemptRef, order.attemptRef)
})
