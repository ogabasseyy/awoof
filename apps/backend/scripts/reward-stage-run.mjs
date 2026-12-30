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
