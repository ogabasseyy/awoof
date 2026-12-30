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

test('threshold test rail is restricted to the exact opted-in payout', async (t) => {
  const recipient = 'RCP_demo'
  const provider = paystackTest({ key: 'sk_test_' + 'x'.repeat(24) })
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.body) calls.push(JSON.parse(options.body).amount)
    return Response.json({
      status: true,
      data: {
        domain: 'test',
        active: true,
        recipient_code: recipient,
        currency: 'NGN',
        details: { bank_code: '057', account_number: '1000000001' },
      },
    })
  })
  const i = {
    pool: 'test',
    recipient,
    fee: 0,
    currency: 'NGN',
    reference: 'aaaaaaaa-bbbb-4444-aaaa-bbbbbbbbbbbb',
    amount: 5000,
  }
  const rail = await provider.rail('test', recipient, () => {}, 5000)
  for (const amount of [4999, 5001, 50000]) await assert.rejects(rail.send({ ...i, amount }))
  await rail.send(i)
  assert.deepEqual(calls, [5000])
  await assert.rejects(provider.rail('test', recipient, () => {}, 4999))
})

test('threshold checkout binds the test charge to its order and excludes fees', async (t) => {
  const provider = paystackTest({ key: 'sk_test_' + 'x'.repeat(24) })
  const order = { amount: 80000, merchantCheckoutId: 'a'.repeat(32), reference: 'awoof-qa-' + 'b'.repeat(32) }
  const data = {
    status: 'success',
    domain: 'test',
    currency: 'NGN',
    metadata: { merchantCheckoutId: order.merchantCheckoutId },
    requested_amount: 80000,
    amount: 81219,
    fees: 1219,
    reference: order.reference,
  }
  let change = {}
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ status: true, data: { ...data, ...change } }),
  )
  assert.equal(await provider.verifyCheckout(order), 1219)
  await assert.rejects(provider.verifyCheckout({ ...order, merchant: 'qa-travel' }))
  const travel = { ...order, merchant: 'qa-travel' }
  await assert.rejects(provider.verifyCheckout(travel, 'qa-travel'), /Unverified sandbox evidence/)
  change = { metadata: { ...data.metadata, merchant: 'qa-electronics' } }
  await assert.rejects(provider.verifyCheckout(travel, 'qa-travel'), /Unverified sandbox evidence/)
  change = { metadata: { ...data.metadata, merchant: 'qa-travel' } }
  await assert.rejects(provider.verifyCheckout(travel))
  await assert.rejects(provider.verifyCheckout(travel, 'qa-electronics'))
  assert.equal(await provider.verifyCheckout(travel, 'qa-travel'), 1219)
  for (change of [
    { domain: 'live' },
    { status: 'reversed' },
    { metadata: {} },
    { reference: 'other' },
    { fees: 0 },
    { requested_amount: 81219 },
  ]) {
    await assert.rejects(provider.verifyCheckout(order))
  }
})

test('normalised statement produces worker input without dispatching', async () => {
  const { allocationBatch } = await import('../settlement.mjs')
  const scope = { connectionId: 'shop', purchaseRef: 'cart', attemptRef: 'attempt', holdRef: 'hold', paymentRef: 'pay', funding: 'reserve' }
  const statement = { status: 'settled', currency: 'NGN', connectionId: 'shop', batchRef: 'bank', totalMinor: 4800,
    lines: [{ paymentRef: 'pay', lineRef: 'line', amountMinor: 4800 }] }
  const result = allocationBatch(statement, [scope], 123)
  assert.equal(result.lines[0].purchaseRef, 'cart')
  assert.equal(result.totalMinor, 4800)
  assert.throws(() => allocationBatch({ ...statement, status: 'pending' }, [scope], 123))
})
