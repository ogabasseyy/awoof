import { monitorStagePool, runStageWorker } from './reward-stage-run.mjs'
// Isolated single-host rehearsal. No network payout adapter exists in this process.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import pg from 'pg'
import { rewardSchema } from '../src/services/rewards/schema.ts'
import { RewardLedger } from '../src/services/rewards/ledger.ts'
import { RewardWorker } from '../src/services/rewards/worker.ts'
import { saveSnapshot, readSnapshots } from '../src/services/rewards/inbox.ts'

const base = join(homedir(), '.local/share/awoof-stage')
const pool = 'e1897b40-54c0-4ad2-8e90-d460fe483246'
const database = 'awoof_test_rewards'
async function main() {
  if (process.env.NODE_ENV !== 'test') throw Error('Test mode required')
  const db = new pg.Pool({
    host: join(homedir(), '.local/share/awoof-stage/sock'),
    port: 55487,
    database,
    user: 'awoof_test',
    password: readFileSync(join(base, 'password'), 'utf8').trim(),
    max: 4,
    connectionTimeoutMillis: 5000,
  })
  const report = (summary) => {
    const path = join(base, 'rewards', 'health.json')
    writeFileSync(path + '.tmp', JSON.stringify({ ...summary, time: Date.now() }), { mode: 0o600 })
    renameSync(path + '.tmp', path)
  }
  monitorStagePool(db, report)
  try {
    if ((await db.query('select current_database() as name')).rows[0].name !== database)
      throw Error('Wrong database')
    const rail = {
      mode: 'synthetic',
      pool,
      async send(instruction) {
        await db.query('INSERT INTO stage_receipts(reference, payload) VALUES ($1,$2)', [
          instruction.reference,
          { ...instruction, status: 'success' },
        ])
      },
      async lookup(instruction) {
        return (
          await db.query('SELECT payload FROM stage_receipts WHERE reference=$1', [instruction.reference])
        ).rows[0]?.payload
      },
    }
    const ledger = new RewardLedger(db)
    const worker = new RewardWorker(db, ledger, rail)
    const mode = process.argv[2]
    if (mode === 'init') {
      await db.query(
        'BEGIN;' +
          rewardSchema +
          `
        CREATE TABLE stage_receipts(reference uuid PRIMARY KEY, payload jsonb NOT NULL);
        CREATE TABLE stage_feed(connection text PRIMARY KEY REFERENCES reward_test_connections, payload jsonb NOT NULL);
        INSERT INTO reward_test_pools(id,available) VALUES ('${pool}',10000000);
        INSERT INTO reward_test_connections(connection,merchant,pool,enabled)
          VALUES ('qa-electronics','qa-electronics','${pool}',true),('qa-travel','qa-travel','${pool}',true);
        INSERT INTO stage_feed SELECT connection,jsonb_build_object('merchant',merchant,'connectionId',connection,
          'events','[]'::jsonb,'statements','[]'::jsonb) FROM reward_test_connections;
        COMMIT;`,
      )
      return
    }
    if (mode !== 'run' && mode !== 'once') throw Error('Invalid mode')
    const load = async () => {
      // The local table is the authoritative simulator. Do not refresh an external provider from a cached page.
      const rows = await db.query('SELECT payload FROM stage_feed ORDER BY connection')
      if (rows.rowCount !== 2) throw Error('Incomplete stage')
      for (const row of rows.rows) await saveSnapshot(db, pool, row.payload, Date.now())
      return readSnapshots(db, pool)
    }
    const controller = new AbortController()
    for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => controller.abort())
    const summary = await runStageWorker(worker, controller, mode, load, report)
    if (mode === 'once') {
      console.log(JSON.stringify(summary))
      if (summary.failed || summary.unresolved || summary.review) process.exitCode = 1
    }
  } finally {
    await db.end()
  }
}
main().catch(() => {
  console.error('Reward stage unavailable')
  process.exitCode = 1
})
