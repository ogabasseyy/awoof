import { test } from 'node:test'
import assert from 'node:assert/strict'
import { paystackTest } from '../settlement.mjs'

test('read all and only test refunds of the bound transaction', async (t) => {
  const source = paystackTest({ key: 'sk_test_' + 'x'.repeat(24) })
  const order = {
    connectionId: 'c',
    attemptRef: 'a',
    purchaseRef: 'o',
    paymentRef: 'r',
    grossMinor: 80000,
    eligibleMinor: 80000,
    surchargeMinor: 1219,
  }
  const row = {
    id: 77,
    transaction: 123,
    domain: 'test',
    currency: 'NGN',
    amount: 81219,
    status: 'processed',
    updatedAt: '2026-12-01T00:00:00Z',
  }
  let page = { data: [row], meta: { total: 1 } }
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, 'https://api.paystack.co/refund?transaction=123&perPage=100')
    return Response.json({ status: true, ...page })
  })
  const read = () => source.refunds(123, order)
  const [refund] = await read()
  assert.equal(refund.amountMinor, 81219)
  assert.equal(refund.eligibleAdjustmentMinor, 80000)
  assert.deepEqual(await read(), [refund])
  for (const bad of [
    { transaction: 124 },
    { status: 'unknown' },
    { domain: 'live' },
    { amount: 100 },
    { currency: 'USD' },
  ]) {
    page.data = [{ ...row, ...bad }]
    await assert.rejects(read())
  }
  page.data = []
  await assert.rejects(read())
  page = { data: [] }
  assert.deepEqual(await read(), [])
  page = { data: [row] }
  assert.deepEqual(await read(), [refund])
  page = { data: Array.from({length:100}, (_,i)=>({...row,id:i+1})) }
  await assert.rejects(read())
})

test('checkout feed refuses live and unrelated merchant bindings before retrieval', async (t) => {
  const { checkoutSource } = await import('../settlement.mjs')
  const source = checkoutSource({
    key: 'sk_test_' + 'x'.repeat(24),
    merchant: 'qa-travel',
    connectionId: 'qa-travel',
    merchantCheckoutId: '1'.repeat(32),
  })
  const fetch = t.mock.method(globalThis, 'fetch', () => {
    throw Error('unexpected request')
  })
  const order = {
    mode: 'test', gateway: 'paystack', merchant: 'qa-travel', connectionId: 'qa-travel',
    paymentRef: 'awoof-qa-' + 'a'.repeat(32), grossMinor: 5000,
  }
  await assert.rejects(source({ ...order, mode: 'live' }))
  await assert.rejects(source({ ...order, merchant: 'qa-electronics' }))
  assert.equal(fetch.mock.callCount(), 0)
  await assert.rejects(source(order))
  assert.equal(fetch.mock.callCount(), 1)
})
