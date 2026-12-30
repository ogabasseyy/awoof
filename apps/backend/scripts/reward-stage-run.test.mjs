import assert from 'node:assert/strict'
import test from 'node:test'
import { runStageWorker } from './reward-stage-run.mjs'

test('once stops even if the worker catches a health write failure', async () => {
  const controller = new AbortController()
  const worker = {
    async run(signal, load, alert) {
      await alert({ failed: false, unresolved: 0, review: 0 }).catch(() => {})
      assert.ok(signal.aborted)
    },
  }
  await assert.rejects(
    runStageWorker(worker, controller, 'once', async () => [], async () => { throw Error('disk full') }),
    /disk full/,
  )
})

test('continuous reporting failure is left to the worker retry loop', async () => {
  const controller = new AbortController()
  const worker = {
    async run(signal, load, alert) {
      await assert.rejects(alert({}), /disk full/)
      assert.equal(signal.aborted, false)
    },
  }
  await runStageWorker(worker, controller, 'run', async () => [], async () => { throw Error('disk full') })
})

test('idle database errors publish failure and leave the pool available for recovery', async () => {
  const { EventEmitter } = await import('node:events')
  const { monitorStagePool } = await import('./reward-stage-run.mjs')
  const pool = new EventEmitter()
  const reports = []
  monitorStagePool(pool, (summary) => reports.push(summary))
  pool.emit('error', new Error('connection lost'))
  pool.emit('error', new Error('second idle client'))
  assert.deepEqual(reports, Array(2).fill({ failed: true, review: 0, unresolved: 0 }))
})
