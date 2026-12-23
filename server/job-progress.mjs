// What the studio can say about one job on this computer: the stage, how far the
// bake is and roughly how long it will still take.
import { awakeClock } from './blender.mjs'

export function progress() {
  let view = { stage: '이 컴퓨터에서 작업 대기 중' },
    first = null
  return {
    get view() {
      return view
    },
    at(stage, bakePercent) {
      if (stage !== view.stage || !(bakePercent >= view.bakePercent)) {
        first?.clock.stop()
        first = null
      }
      view = { stage }
      if (bakePercent == null) return
      view.bakePercent = bakePercent
      // A night with the lid closed says nothing about the pace either.
      first ??= { clock: awakeClock(5000), bakePercent }
      const done = bakePercent - first.bakePercent
      // The first few percent say little about the pace.
      if (done >= 5)
        view.minutesLeft = Math.ceil(
          ((first.clock.elapsed() / done) * (100 - bakePercent)) / 60000,
        )
    },
  }
}
