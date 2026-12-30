import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { importStage } from './reward-stage-import.mjs'

// Run only with a trusted local Baci checkout. No payment provider credentials are used.
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
if (process.env.NODE_ENV !== 'test') throw Error('Test mode required')
const { checkoutFeed } = await import(pathToFileURL(process.argv[2]).href)
const db = new pg.Client({
  host: join(homedir(), '.local/share/awoof-stage/sock'),
  port: 55487,
  user: 'awoof_test',
  database: 'awoof_test_rewards',
  password: readFileSync(homedir() + '/.local/share/awoof-stage/password', 'utf8').trim(),
})
await db.connect()
try {
  await db.query(`CREATE TEMP TABLE orders(id uuid,merchant_id uuid,payment_status text,shipping_status text,cancelled_at timestamp,currency text,total numeric);
CREATE TEMP TABLE transactions(order_id uuid,merchant_id uuid,gateway text,transaction_type text,status text,gateway_reference text,currency text,amount numeric);
SET search_path TO pg_temp`)
  const now = Date.now()
  const rewardAccount = randomUUID()
  for (const [merchant, grossMinor] of [
    ['qa-electronics', 80000],
    ['qa-travel', 20000],
  ]) {
    const purchaseRef = randomUUID()
    const paymentRef = 'awoof-qa-' + randomBytes(16).toString('hex')
    const terms = {
      merchant,
      purchaseRef,
      paymentRef,
      connectionId: merchant,
      attemptRef: randomUUID(),
      holdRef: randomUUID(),
      pool: 'e1897b40-54c0-4ad2-8e90-d460fe483246',
      recipient: 'synthetic',
      rewardAccount,
      payoutNetwork: 'qa-shared',
      currency: 'NGN',
      grossMinor,
      eligibleMinor: grossMinor,
      feeMinor: 0,
      surchargeMinor: 0,
      chargeUntil: now + 60000,
      fundingRequiredMinor: (grossMinor * 6) / 100,
      policy: {
        rewardBps: 500,
        commissionOnRewardBps: 2000,
        capMinor: 50000,
        waitingSeconds: 0,
        release: 'elapsed',
        funding: 'reserve',
      },
    }
    const merchantId = randomUUID()
    await db.query("INSERT INTO pg_temp.orders VALUES ($1,$2,'paid','pending',NULL,'NGN',$3)", [
      purchaseRef,
      merchantId,
      grossMinor / 100,
    ])
    await db.query(
      "INSERT INTO pg_temp.transactions VALUES ($1,$2,'simulator','payment','completed',$3,'NGN',$4)",
      [purchaseRef, merchantId, paymentRef, grossMinor / 100],
    )
    const input = await checkoutFeed({
      db,
      merchantId,
      terms,
      gateway: 'simulator',
      mode: 'test',
      provider: async () => ({
        receipt: {
          mode: 'test',
          connectionId: merchant,
          paymentRef,
          chargedMinor: grossMinor,
          currency: 'NGN',
          status: 'success',
          occurredAt: now,
        },
        adjustments: [],
        statements: [
          {
            connectionId: merchant,
            status: 'settled',
            currency: 'NGN',
            occurredAt: now,
            batchRef: randomUUID(),
            totalMinor: terms.fundingRequiredMinor,
            lines: [{ paymentRef, lineRef: randomUUID(), amountMinor: terms.fundingRequiredMinor }],
          },
        ],
      }),
    })
    const readFeed = async () => {
      const { rows } = await db.query('SELECT payload FROM public.stage_feed WHERE connection=$1', [merchant])
      return rows[0].payload
    }
    const expectedEvents = [input.charge]
    const checkEvents = (feed) => {
      assert.deepEqual(feed.events.filter((event) => event.paymentRef === paymentRef), expectedEvents)
    }
    if (merchant === 'qa-electronics') {
      const adjustment = {
        type: 'adjustment',
        kind: 'refund',
        status: 'pending',
        paymentRef,
        connectionId: merchant,
        purchaseRef,
        attemptRef: terms.attemptRef,
        currency: 'NGN',
        adjustmentRef: randomUUID(),
        eventId: randomUUID(),
        amountMinor: grossMinor,
        eligibleAdjustmentMinor: grossMinor,
        sourceVersion: 1,
        occurredAt: now,
      }
      await importStage({ ...input, adjustments: [adjustment] })
      expectedEvents.push(adjustment)
      checkEvents(await readFeed())
      input.adjustments = [{ ...adjustment, status: 'failed', sourceVersion: 2, eventId: randomUUID() }]
    }
    const id = await importStage(input)
    expectedEvents.push(...input.adjustments)
    const stored = await readFeed()
    checkEvents(stored)
    assert.equal(await importStage(input), id)
    assert.deepEqual(await readFeed(), stored)
    console.log(merchant, id)
  }
} finally {
  await db.end()
}
