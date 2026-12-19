import test from 'node:test'
import assert from 'node:assert/strict'
import { createProbe, evaluate, candidate } from '../paystack.mjs'
import { startOnce } from '../paystack-cli.mjs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const key = 'sk_test_' + 'a'.repeat(40)
const callback = 'http://127.0.0.1:50000/return/' + 'a'.repeat(32)
const prior = 'previous-test-reference'
const code = 'ACCT_abcdef123456789'
const anchor = { domain: 'test', reference: prior, amount: 81219, currency: 'NGN', status: 'reversed' }
const account = {
  currency: 'NGN',
  business_name: 'Awoof Digital Services',
  subaccount_code: code,
  active: true,
  domain: 'test',
}
const charge = {
  ...anchor,
  amount: 1000000,
  reference: 'awoof-qa-' + 'b'.repeat(32),
  status: 'success',
  metadata: { pilot: 'awoof-provider-v1', run: 'baseline' },
}
const attempt = { reference: charge.reference, run: 'baseline' }
function fake(...responses) {
  const calls = []
  const request = async (url, init) => {
    assert.equal(new URL(url).origin, 'https://api.paystack.co')
    assert.equal(init.redirect, 'error')
    calls.push([new URL(url).pathname, init.body && JSON.parse(init.body)])
    const data = responses.shift()
    if (!data) throw Error('unexpected call')
    return Response.json({ status: true, data, meta: { pageCount: 1 } })
  }
  return { connect: (options = {}) => createProbe({ key, prior, enabled: true, request, ...options }), calls }
}
test('disabled, live key and mismatched test business cannot create a payment', async () => {
  const f = fake()
  for (const opts of [{ enabled: false }, { key: 'sk_live_' + 'a'.repeat(40) }, { prior: '../wrong' }])
    await assert.rejects(async () => f.connect(opts))
  assert.equal(f.calls.length, 0)
  for (const diff of [
    { domain: 'live' },
    { amount: 1 },
    { reference: 'other' },
    { currency: 'USD' },
    { status: 'failed' },
  ]) {
    const bad = fake({ ...anchor, ...diff })
    await assert.rejects(async () => bad.connect())
    assert.equal(bad.calls.length, 1)
  }
})
test('lookup only returns exact active Awoof test candidates, never bank details', async () => {
  for (const diff of [
    { domain: 'live' },
    { active: false },
    { business_name: 'Awoof competitor' },
    { subaccount_code: '' },
  ])
    assert.equal(candidate({ ...account, ...diff }), false)
  const f = fake(anchor, [
    { ...account, account_number: 'private' },
    { ...account, business_name: 'unrelated' },
  ])
  assert.deepEqual(await (await f.connect()).candidates(), [code])
})
test('baseline is full price, split needs independently approved matching beneficiary', async () => {
  const ok = { reference: attempt.reference, authorization_url: 'https://checkout.paystack.com/example' }
  const f = fake(anchor, ok, account, ok)
  const client = await f.connect()
  await assert.rejects(client.initialize(attempt, 'https://example.invalid'))
  await client.initialize(attempt, callback)
  const body = f.calls[1][1]
  assert.equal(body.callback_url, callback)
  assert.equal(body.amount, 1000000)
  assert.equal(body.currency, 'NGN')
  assert.equal(body.split, undefined)
  await assert.rejects(client.initialize({ ...attempt, run: 'split' }, callback))
  await client.initialize({ ...attempt, run: 'split', code }, callback)
  assert.deepEqual(f.calls[3][1].split, {
    type: 'flat',
    bearer_type: 'account',
    subaccounts: [{ subaccount: code, share: 60000 }],
  })
  const bad = fake(anchor, { ...account, domain: 'live' })
  await assert.rejects((await bad.connect()).initialize({ ...attempt, run: 'split', code }, callback))
  assert.equal(bad.calls.length, 2)
})
test('unsafe or mismatched checkout response is never usable', async () => {
  for (const diff of [
    { reference: 'other' },
    { authorization_url: 'https://checkout.paystack.com.invalid/a' },
  ]) {
    const f = fake(anchor, {
      reference: attempt.reference,
      authorization_url: 'https://checkout.paystack.com/a',
      ...diff,
    })
    await assert.rejects((await f.connect()).initialize(attempt, callback))
  }
})
test('exact test reference, scope, amount and status required even with fee pass-through', async () => {
  assert.equal(evaluate(attempt, charge).payment, 'verified')
  const extra = { ...charge, amount: 1015228, requested_amount: 1000000, fees: 15228 }
  assert.equal(evaluate(attempt, extra).payment, 'verified')
  for (const diff of [
    { domain: 'live' },
    { metadata: {} },
    { reference: 'other' },
    { currency: 'USD' },
    { amount: 999999 },
    { amount: 1000001 },
    { requested_amount: 1 },
    { ...extra, fees: 15000 },
  ])
    assert.throws(() => evaluate(attempt, { ...charge, ...diff }))
  assert.equal(evaluate(attempt, { ...charge, status: 'pending' }).payment, 'unverified')
  const client = await fake(anchor, charge).connect()
  assert.equal((await client.verify(attempt)).payment, 'verified')
})
test('allocation evidence is independent of payment and never proves settlement', () => {
  const a = { ...attempt, run: 'split', code }
  const data = { ...charge, metadata: { ...charge.metadata, run: 'split' } }
  assert.equal(evaluate(a, data).allocation, 'unverified')
  for (const [entry, expected] of [
    [{ amount: 60000, subaccount_code: code }, 'observed'],
    [{ amount: 5, subaccount_code: code }, 'mismatch'],
    [{ amount: 60000, subaccount_code: 'wrong' }, 'mismatch'],
  ]) {
    const r = evaluate(a, { ...data, split: { shares: { subaccounts: [entry] } } })
    assert.equal(r.allocation, expected)
    assert.equal(r.settlement, 'unverified')
    assert.equal(r.payoutAllowed, false)
  }
})
test('lost initialization never retries or writes secrets', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awoof-probe-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let attempts = 0
  const client = {
    initialize: async () => {
      attempts++
      throw Error('lost response')
    },
  }
  const file = join(dir, 'run.json')
  await assert.rejects(startOnce(client, file, 'baseline'), /lost response/)
  const saved = JSON.parse(readFileSync(file))
  assert.deepEqual(Object.keys(saved).sort(), ['reference', 'run'])
  await assert.rejects(startOnce(client, file, 'baseline'), /EEXIST/)
  assert.equal(attempts, 1)
})
test('when list omits domain, confirm only matching names via test subaccount detail', async () => {
  const row = { ...account, active: 1, domain: undefined }
  const match = fake(anchor, [row], { ...account, currency: 'NGN' })
  assert.deepEqual(await (await match.connect()).candidates(), [code])
  assert.equal(match.calls.at(-1)[0], '/subaccount/' + code)
  const wrong = fake(anchor, [row], { ...account, domain: 'live' })
  assert.deepEqual(await (await wrong.connect()).candidates(), [])
  assert.equal(candidate({ ...account, currency: 'USD' }), false)
})

test('a matching 6% allocation does not prove a flat ₦600 instruction', () => {
  const a = { ...attempt, run: 'split', code }
  const data = { ...charge, metadata: { ...charge.metadata, run: 'split' } }
  const shares = { subaccounts: [{ subaccount_code: code, amount: 60000 }] }
  const row = { subaccount_code: code, share: 60000 }
  const flat = { type: 'flat', subaccounts: [row] }
  for (const [formula, expected] of [
    [undefined, 'unverified'],
    [{ type: 'flat' }, 'unverified'],
    [{ type: 'percentage', subaccounts: [{ ...row, share: 6 }] }, 'mismatch'],
    [{ ...flat, subaccounts: [{ ...row, share: 59999 }] }, 'mismatch'],
    [{ ...flat, subaccounts: [{ ...row, subaccount_code: 'ACCT_other123' }] }, 'mismatch'],
    [{ ...flat, subaccounts: [row, row] }, 'mismatch'],
    [flat, 'observed'],
  ]) {
    const result = evaluate(a, { ...data, split: { formula, shares } })
    assert.equal(result.flatInstruction, expected)
    assert.equal(result.allocation, 'observed')
    assert.equal(result.settlement, 'unverified')
    assert.equal(result.payoutAllowed, false)
  }
  const instructionOnly = evaluate(a, { ...data, split: { formula: flat } })
  assert.equal(instructionOnly.flatInstruction, 'observed')
  assert.equal(instructionOnly.allocation, 'unverified')
  assert.equal(evaluate(attempt, { ...charge, split: { formula: flat } }).allocation, 'mismatch')
  assert.equal(evaluate(a, { ...data, split: { shares: { subaccounts: [null] } } }).allocation, 'mismatch')
})
