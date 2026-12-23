// What the studio can say about one job: the stage, how far the bake is and
// roughly how long it will still take.
import { spawn } from 'node:child_process'

export function progress(now = Date.now) {
  let view = { stage: '이 컴퓨터에서 작업 대기 중' },
    first = null
  return {
    get view() {
      return view
    },
    at(stage, bakePercent) {
      if (stage !== view.stage || !(bakePercent >= view.bakePercent))
        first = null
      view = { stage }
      if (bakePercent == null) return
      view.bakePercent = bakePercent
      first ??= { at: now(), bakePercent }
      const done = bakePercent - first.bakePercent
      // The first few percent say little about the pace.
      if (done >= 5)
        view.minutesLeft = Math.ceil(
          (((now() - first.at) / done) * (100 - bakePercent)) / 60000,
        )
    },
  }
}

// Closing the lid still sleeps; an idle Mac does not while a job runs. On
// Windows the process that runs Blender asks for the same.
export function stayAwake() {
  if (process.platform !== 'darwin') return () => {}
  const child = spawn(
    '/usr/bin/caffeinate',
    ['-i', '-w', String(process.pid)],
    { stdio: 'ignore' },
  )
  child.on('error', () => {})
  return () => child.kill()
}
