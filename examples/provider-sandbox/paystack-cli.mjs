import { listenForReturn } from './return.mjs'
import { randomBytes } from 'node:crypto'
import { openSync, writeFileSync, fsyncSync, closeSync, readFileSync } from 'node:fs'
import { createProbe } from './paystack.mjs'

export async function startOnce(client, file, run, code, report = console.log) {
  const attempt = { reference: 'awoof-qa-' + randomBytes(16).toString('hex'), run, code }
  const fd = openSync(file, 'wx', 0o600)
  try {
    writeFileSync(fd, JSON.stringify(attempt))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  const listener = await listenForReturn(client, attempt, report)
  try {
    const url = await client.initialize(attempt, listener.callback)
    return { url, close: listener.close }
  } catch (error) {
    listener.close()
    throw error
  }
}

if (import.meta.main) {
  const [action, file] = process.argv.slice(2)
  try {
    if (!['check', 'baseline', 'split', 'verify'].includes(action) || (action !== 'check' && !file))
      throw Error('Use check, baseline FILE, split FILE or verify FILE')
    const client = await createProbe({
      enabled: process.env.AWOOF_PROVIDER_TEST === 'ogabassey-test',
      key: process.env.OGABASSEY_PAYSTACK_TEST_KEY,
      prior: process.env.OGABASSEY_QA_REFERENCE,
    })
    if (action === 'check') {
      const codes = await client.candidates()
      console.log('Matched prior test transaction. Matching test beneficiaries:', codes.length)
    } else if (action === 'verify') {
      console.log(await client.verify(JSON.parse(readFileSync(file, 'utf8'))))
    } else {
      const code = action === 'split' ? process.env.APPROVED_AWOOF_TEST_SUBACCOUNT : undefined
      if (action === 'split' && !code) throw Error('Approved test subaccount required')
      console.log((await startOnce(client, file, action, code)).url)
    }
  } catch (err) {
    console.error(
      err.code === 'EEXIST'
        ? 'Attempt exists. Verify the original file.'
        : err.code === 'ERR_ASSERTION' || /^Paystack HTTP \d+$/.test(err.message)
          ? err.message
          : 'Probe stopped. Check test configuration. Verify any existing attempt before proceeding.',
    )
    process.exitCode = 1
  }
}
