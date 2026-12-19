import test from 'node:test'
import assert from 'node:assert/strict'
import { startOnce } from '../paystack-cli.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('one local return route per checkout checks reference and provider before showing verified', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awoof-local-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let reference, callback
  let lookups = 0
  const client = {
    async initialize(a, url) {
      reference = a.reference
      callback = url
      return 'https://checkout.paystack.com/test'
    },
    async verify(a) {
      assert.equal(a.reference, reference)
      lookups++
      if (lookups === 1) throw Error('unavailable')
      if (lookups === 2) return { payment: 'unverified' }
      return { payment: 'verified', chargedMinor: 1025381, grossMinor: 1000000, allocation: 'not_requested' }
    },
  }
  const reports = []
  const session = await startOnce(client, join(dir, 'attempt'), 'baseline', undefined, (r) => reports.push(r))
  t.after(() => session.close())
  assert.equal(new URL(callback).hostname, '127.0.0.1')
  const url = callback + '?reference=' + reference
  for (const bad of [
    callback,
    url + '&reference=wrong',
    url + '&trxref=wrong',
    callback + '?reference=other',
  ]) {
    assert.equal((await fetch(bad)).status, 400)
  }
  assert.equal(lookups, 0)
  assert.equal((await fetch(url)).status, 503)
  assert.doesNotMatch(await (await fetch(url)).text(), /Payment verified/)
  const response = await fetch(url + '&trxref=' + reference)
  assert.match(response.headers.get('cache-control'), /no-store/)
  const text = await response.text()
  assert.match(text, /Payment verified/)
  assert.match(text, /10,253[.]81/)
  assert.match(text, /10,000[.]00/)
  assert(!text.includes(reference))
  assert.equal(reports.at(-1).payment, 'verified')
})

test('the split receipt separates the observed amount from a conflicting provider formula', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'awoof-local-split-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  let callback
  const client = {
    async initialize(attempt, url) {
      callback = url + '?reference=' + attempt.reference
      return 'https://checkout.paystack.com/test'
    },
    async verify() {
      return {
        run: 'split',
        payment: 'verified',
        chargedMinor: 1025381,
        grossMinor: 1000000,
        allocation: 'observed',
        flatInstruction: 'mismatch',
      }
    },
  }
  const session = await startOnce(client, join(dir, 'attempt'), 'split', 'ACCT_test123', () => {})
  t.after(() => session.close())
  const text = await (await fetch(callback)).text()
  assert.match(text, /Split allocation · Observed/)
  assert.match(text, /Flat split instruction · Mismatch/)
  assert.doesNotMatch(text, /ACCT_test123/)
})
