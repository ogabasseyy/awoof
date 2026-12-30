export async function runStageWorker(worker, controller, mode, load, report) {
  if (mode !== 'once') return worker.run(controller.signal, load, report)
  // The continuous loop tolerates reporting failures. In one-shot mode report
  // outside that loop so the caller can close the pool and exit unsuccessfully.
  let result
  await worker.run(controller.signal, load, async (summary) => {
    result = summary
    controller.abort()
  })
  if (!result) throw Error('Reward stage interrupted')
  await report(result)
  return result
}

export function monitorStagePool(pool, report) {
  pool.on('error', () => {
    // pg removes the failed idle client. Leave the worker running for the next sweep.
    console.error('Reward stage lost an idle database connection')
    try {
      report({ failed: true, review: 0, unresolved: 0 })
    } catch {
      console.error('Reward stage health write failed')
    }
  })
}
