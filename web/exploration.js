const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
export const EXPLORATION = {
  elevationLift: (8 * Math.PI) / 180,
  yaw: (10 * Math.PI) / 180,
}

// Seconds, not frames: a drag has the same coast on 60 Hz and 120 Hz screens.
export class Navigation {
  constructor(limit = 0.22, zoomLimit = 1) {
    this.limit = limit
    this.zoomLimit = zoomLimit
    this.reset()
  }
  reset() {
    this.pan = [0, 0]
    this.target = [0, 0]
    this.velocity = [0, 0]
    this.zoom = this.targetZoom = 0
    this.lift = this.targetLift = 0
    this.roomZoom = 0
    this.dragging = false
  }
  begin() {
    this.dragging = true
    this.velocity = [0, 0]
  }
  drag(dx, dy, seconds) {
    for (const [i, d] of [
      [0, dx],
      [1, dy],
    ]) {
      this.target[i] = clamp(this.target[i] + d, -this.limit, this.limit)
      const v = clamp(d / Math.max(seconds, 0.008), -1.2, 1.2)
      this.velocity[i] = this.velocity[i] * 0.35 + v * 0.65
    }
  }
  end(coast = true) {
    this.dragging = false
    if (!coast) this.velocity = [0, 0]
  }
  move(x, y) {
    this.velocity = [0, 0]
    this.target = [
      clamp(this.target[0] + x, -this.limit, this.limit),
      clamp(this.target[1] + y, -this.limit, this.limit),
    ]
  }
  zoomBy(delta) {
    const before = this.targetZoom
    this.targetZoom = clamp(before + delta, 0, this.zoomLimit)
    // Undo the automatic framing as the visitor widens the shot. This
    // also works when a wheel or pinch interrupts the flight halfway.
    const threshold = Math.min(before, this.roomZoom)
    if (this.targetZoom < threshold) {
      const fraction = this.targetZoom / threshold
      this.target = fraction ? this.target.map((v) => v * fraction) : [0, 0]
      this.targetLift = fraction ? this.targetLift * fraction : 0
      this.velocity = [0, 0]
      if (!this.targetZoom) this.roomZoom = 0
    }
  }
  step(seconds, reduced = false) {
    const dt = Math.min(Math.max(seconds, 0), 0.05),
      decay = Math.exp(-dt / 0.09)
    if (!this.dragging && !reduced)
      for (let i = 0; i < 2; i++) {
        const next = this.target[i] + this.velocity[i] * 0.09 * (1 - decay)
        this.target[i] = clamp(next, -this.limit, this.limit)
        this.velocity[i] =
          next === this.target[i] ? this.velocity[i] * decay : 0
      }
    const alpha = reduced
      ? 1
      : 1 - Math.exp(-dt / (this.dragging ? 0.055 : 0.065))
    for (let i = 0; i < 2; i++)
      this.pan[i] += (this.target[i] - this.pan[i]) * alpha
    const zoomAlpha = reduced ? 1 : 1 - Math.exp(-dt / 0.12)
    this.zoom += (this.targetZoom - this.zoom) * zoomAlpha
    this.lift += (this.targetLift - this.lift) * zoomAlpha
    if (reduced) this.velocity = [0, 0]
    const active =
      Math.abs(this.targetZoom - this.zoom) > 1e-5 ||
      Math.abs(this.targetLift - this.lift) > 1e-5 ||
      this.pan.some((v, i) => Math.abs(v - this.target[i]) > 1e-5) ||
      (!this.dragging && this.velocity.some((v) => Math.abs(v) > 1e-4))
    if (!active) {
      this.pan = [...this.target]
      this.zoom = this.targetZoom
      this.lift = this.targetLift
      this.velocity = [0, 0]
    }
    return active
  }
}

// Inverse of explorationPose's horizontal plane. Pins and manual input
// share one coordinate system and one set of world limits.
export function roomPan(alpha, span, dx, dz) {
  return [
    (Math.sin(alpha) * dx - Math.cos(alpha) * dz) / span,
    (-Math.cos(alpha) * dx - Math.sin(alpha) * dz) / span,
  ]
}

// Screen spans of a room's world-space bounds in the orthographic view.
// Fit the longer projected dimension with space around the room on both sides.
export function readerHeight(size, alpha, beta, aspect, factor = 1) {
  const x = Math.abs(Math.sin(alpha))
  const z = Math.abs(Math.cos(alpha))
  const width = size.x * x + size.z * z
  const height =
    size.y * Math.abs(Math.sin(beta)) +
    (size.x * z + size.z * x) * Math.abs(Math.cos(beta))
  return Math.max(width / aspect, height) / (0.84 * factor)
}

// Smooth acceleration and deceleration, independent of the panel's timing.
export const easeCamera = (t) => t * t * (3 - 2 * t)

// Babylon measures alpha from +X. The legacy camera's azimuth is from +Z.
export function explorationPose(alpha, elevation, span, navigation) {
  const t = Math.min(1, navigation.zoom)
  const [x, y] = navigation.pan.map((v) => v * span)
  return {
    dx: Math.sin(alpha) * x - Math.cos(alpha) * y,
    dz: -Math.cos(alpha) * x - Math.sin(alpha) * y,
    alpha:
      alpha -
      EXPLORATION.yaw * clamp(navigation.pan[0] / navigation.limit, -1, 1),
    beta:
      Math.PI / 2 -
      Math.min(1.4, elevation + EXPLORATION.elevationLift) +
      Math.min(Math.PI / 18, Math.max(0, elevation - 0.08)) * t,
    distance: 1 - 0.08 * t,
    zoom: 1 + 1.2 * navigation.zoom,
  }
}

export function bindExploration(
  canvas,
  signal,
  nav,
  { interrupt, pose, reset, tap, overlay },
) {
  canvas.style.touchAction = 'none'
  const opts = { signal },
    pointers = new Map()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let lastInput = 0,
    frame = 0,
    previousFrame = 0,
    start = null
  const distance = ([a, b]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  function animate() {
    if (frame) return
    previousFrame = performance.now()
    function tick(now) {
      frame = 0
      const active = nav.step((now - previousFrame) / 1000, reduced.matches)
      previousFrame = now
      pose()
      if (active) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame)
    frame = 0
    pointers.clear()
    start = null
    nav.end(false)
    nav.target = [...nav.pan]
    nav.targetZoom = nav.zoom
    nav.targetLift = nav.lift
  }
  function zoomBy(delta) {
    interrupt()
    nav.zoomBy(delta)
    animate()
  }
  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return
      interrupt()
      canvas.focus({ preventScroll: true })
      canvas.setPointerCapture(e.pointerId)
      const pt = { x: e.clientX, y: e.clientY }
      pointers.set(e.pointerId, pt)
      start = pointers.size === 1 ? pt : null
      nav.begin()
      lastInput = e.timeStamp
    },
    opts,
  )
  canvas.addEventListener(
    'pointermove',
    (e) => {
      const prev = pointers.get(e.pointerId)
      if (!prev) return
      const next = { x: e.clientX, y: e.clientY }
      if (start && Math.hypot(next.x - start.x, next.y - start.y) > 6)
        start = null
      const old = [...pointers.values()]
      const scale = 1 / (Math.max(canvas.clientHeight, 1) * (1 + nav.zoom))
      const divisor = pointers.size === 2 ? 2 : 1
      nav.drag(
        (-(next.x - prev.x) * scale) / divisor,
        ((next.y - prev.y) * scale) / divisor,
        (e.timeStamp - lastInput) / 1000,
      )
      lastInput = e.timeStamp
      pointers.set(e.pointerId, next)
      if (pointers.size === 2) {
        nav.zoomBy(Math.log(distance([...pointers.values()]) / distance(old)))
        nav.velocity = [0, 0]
      }
      animate()
    },
    opts,
  )
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(
      type,
      (e) => {
        if (!pointers.delete(e.pointerId)) return
        if (!pointers.size)
          nav.end(type === 'pointerup' && e.timeStamp - lastInput < 80)
        else nav.velocity = [0, 0]
        const click =
          start &&
          type === 'pointerup' &&
          Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 6
        start = null
        animate()
        if (click) tap(e)
      },
      opts,
    )
  }
  function wheel(e) {
    e.preventDefault()
    zoomBy(-e.deltaY * (e.deltaMode === 1 ? 0.025 : 0.0015))
  }
  // The cursor can be directly over a pin after selecting a room.
  canvas.addEventListener('wheel', wheel, { ...opts, passive: false })
  overlay?.addEventListener('wheel', wheel, { ...opts, passive: false })
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Home') reset()
      else if (['+', '=', '-'].includes(e.key))
        zoomBy(e.key === '-' ? -0.1 : 0.1)
      else if (e.key.startsWith('Arrow')) {
        interrupt()
        nav.move(
          e.key === 'ArrowLeft' ? -0.02 : e.key === 'ArrowRight' ? 0.02 : 0,
          e.key === 'ArrowUp' ? 0.02 : e.key === 'ArrowDown' ? -0.02 : 0,
        )
        animate()
      } else return
      e.preventDefault()
      e.stopPropagation()
    },
    opts,
  )
  window.addEventListener('blur', stop, opts)
  signal.addEventListener('abort', stop, { once: true })
  return { stop, zoomBy }
}
