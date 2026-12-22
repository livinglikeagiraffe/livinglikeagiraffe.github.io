// Change only the world canvas, after sustained slow or fast rendering.
// DOM controls and the focused character stage keep their own resolution.
// Levels are relative to the screen's pixel density, capped at 2x: a
// high-density screen starts sharp and gives up density before CSS size.
const scales = [1, 1.25, 1.6, 2]
export function sceneResolution(setScale, density = 1) {
  const capped = (value) => Math.min(Math.max(value || 1, 1), 2)
  let ratio = capped(density)
  let settled = false,
    focused = false
  const apply = (level) => setScale(scales[level] / ratio)
  let level = 0,
    previous = null
  const samples = []
  function pause() {
    previous = null
    samples.length = 0
  }
  return {
    pause,
    // Render the last static frame once at full density. Remember the
    // sustainable level so waking a slow device never restarts the ramp.
    settle() {
      pause()
      if (focused || settled || !level) return false
      settled = true
      apply(0)
      return true
    },
    frame(now) {
      if (settled) {
        settled = false
        apply(level)
      }
      if (previous !== null) samples.push(now - previous)
      previous = now
      if (samples.length < 24) return
      const median = samples.sort((a, b) => a - b)[12]
      samples.length = 0
      const next =
        median > 42
          ? Math.min(level + 1, scales.length - 1)
          : median < 19
            ? Math.max(0, level - 1)
            : level
      if (next !== level) {
        level = next
        apply(level)
        pause()
      }
    },
    density(value) {
      const next = capped(value)
      if (next === ratio) return false
      pause()
      ratio = next
      apply(focused || settled ? 0 : level)
      return true
    },
    focus(on) {
      focused = on
      pause()
      settled = false
      if (level) apply(on ? 0 : level)
    },
    // The engine starts at CSS resolution; call once after creating it.
    start() {
      apply(level)
    },
  }
}
