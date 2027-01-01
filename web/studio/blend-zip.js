// A server job outlives its dialog. Only read one status at a time, and
// ignore even a successful response once a cancellation question is open.
export function followBlendZip({ id, read, update, finish, error, reconnect }) {
  const controller = new AbortController()
  const { signal } = controller
  let timer
  let failures = 0
  const schedule = () => {
    timer = setTimeout(check, Math.min(30_000, 4000 * 2 ** failures))
  }
  async function check() {
    let next
    try {
      next = await read(AbortSignal.any([signal, AbortSignal.timeout(30_000)]))
    } catch (problem) {
      if (signal.aborted) return
      if (
        problem.status >= 400 &&
        problem.status < 500 &&
        problem.status !== 429
      )
        return error(problem)
      failures = Math.min(3, failures + 1)
      reconnect()
      schedule()
      return
    }
    if (signal.aborted) return
    if (next.bake?.id !== id || next.bake.stage === 'failed')
      return finish(next)
    failures = 0
    update(next.bake)
    schedule()
  }
  schedule()
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}
