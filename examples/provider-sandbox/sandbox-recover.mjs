// Lookup only. A missing or ambiguous status never authorizes another transfer.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { paystackTest } from './settlement.mjs'

const { AWOOF_TEST_DIR: dir, AWOOF_TEST_RECIPIENT: recipient, AWOOF_TEST_KEY: key } = process.env
try {
  const { reference, amount = 50000 } = JSON.parse(readFileSync(join(dir, 'sandbox-transfer.json'), 'utf8'))
  const pool = 'lookup-only'
  const rail = await paystackTest({ key }).rail(
    pool,
    recipient,
    async () => {
      throw Error('Read only')
    },
    amount,
  )
  const result = await rail.lookup({ pool, recipient, reference, amount, fee: 0, currency: 'NGN' })
  console.log('Paystack Test transfer lookup', result.status)
} catch {
  console.error('Unconfirmed transfer. Preserve the original reference and reconcile manually.')
  process.exitCode = 1
}
