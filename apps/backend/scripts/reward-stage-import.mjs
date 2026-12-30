// Local merchant adapter. Never expose this trusted ingestion boundary as an HTTP endpoint.
import pg from 'pg'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { RewardLedger } from '../src/services/rewards/ledger.ts'
import { commitment, evidence } from '../src/services/rewards/policy.ts'
import { allocationBatch } from '../../../examples/provider-sandbox/settlement.mjs'
import { isDeepStrictEqual } from 'node:util'

export async function importStage({ terms, charge, statements = [], adjustments = [] }) {
  if (process.env.NODE_ENV !== 'test') throw Error('Test mode only')
  const order = commitment.parse(terms)
  if (
    order.pool !== 'e1897b40-54c0-4ad2-8e90-d460fe483246' ||
    order.merchant !== order.connectionId ||
    !['qa-electronics', 'qa-travel'].includes(order.merchant) ||
    !/^awoof-qa-[a-f0-9]{32}$/.test(order.paymentRef) ||
    order.recipient !== 'synthetic'
  )
    throw Error('Wrong stage')
  const events = [charge, ...adjustments].map((raw, i) => {
    const e = evidence.parse(raw)
    if (
      e.type !== (i ? 'adjustment' : 'charge') ||
      e.paymentRef !== order.paymentRef ||
      e.connectionId !== order.connectionId ||
      e.purchaseRef !== order.purchaseRef ||
      e.attemptRef !== order.attemptRef
    )
      throw Error('Unbound feed')
    return e
  })
  const batches = statements.map((statement) =>
    allocationBatch(statement, [{ ...order, funding: order.policy.funding }], statement.occurredAt),
  )
  for (const batch of batches) for (const line of batch.lines) evidence.parse(line)
  const db = new pg.Pool({
    host: join(homedir(), '.local/share/awoof-stage/sock'),
    port: 55487,
    database: 'awoof_test_rewards',
    user: 'awoof_test',
    password: readFileSync(join(homedir(), '.local/share/awoof-stage/password'), 'utf8').trim(),
    connectionTimeoutMillis: 5000,
  })
  try {
    const id = await new RewardLedger(db).commit(order)
    const c = await db.connect()
    try {
      await c.query('BEGIN')
      await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [order.pool])
      const {
        rows: [row],
      } = await c.query('SELECT payload FROM stage_feed WHERE connection=$1 FOR UPDATE', [order.connectionId])
      for (const event of events) {
        const existing = row.payload.events.find((item) => item.eventId === event.eventId)
        if (existing && !isDeepStrictEqual(existing, event)) throw Error('Conflicting event')
        if (!existing) row.payload.events.push(event)
      }
      for (const batch of batches) {
        const existing = row.payload.statements.find(
          (item) => item.lines[0].batchRef === batch.lines[0].batchRef,
        )
        if (existing && !isDeepStrictEqual(existing, batch)) throw Error('Conflicting statement')
        if (!existing) row.payload.statements.push(batch)
      }
      await c.query('UPDATE stage_feed SET payload=$2 WHERE connection=$1', [order.connectionId, row.payload])
      // Invalidate the prior reservation snapshot immediately, before the next worker poll.
      await c.query('UPDATE reward_test_snapshots SET observed=0 WHERE connection=$1', [order.connectionId])
      await c.query('COMMIT')
      return id
    } catch (error) {
      await c.query('ROLLBACK')
      throw error
    } finally {
      c.release()
    }
  } finally {
    await db.end()
  }
}
