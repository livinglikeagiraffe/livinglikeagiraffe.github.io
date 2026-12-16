const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
export const EXPLORATION = {
  elevationLift: (8 * Math.PI) / 180,
  yaw: (10 * Math.PI) / 180,
}

// Seconds, not frames: a drag has the same coast on 60 Hz and 120 Hz screens.
export class Navigation {
  constructor(limit = 0.22) {
    this.limit = limit
    this.reset()
  }
  reset() {
    this.pan = [0, 0]
    this.target = [0, 0]
    this.velocity = [0, 0]
    this.zoom = this.targetZoom = 0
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
    this.targetZoom = clamp(this.targetZoom + delta, 0, 1)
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
    this.zoom +=
      (this.targetZoom - this.zoom) * (reduced ? 1 : 1 - Math.exp(-dt / 0.12))
    if (reduced) this.velocity = [0, 0]
    const active =
      Math.abs(this.targetZoom - this.zoom) > 1e-5 ||
      this.pan.some((v, i) => Math.abs(v - this.target[i]) > 1e-5) ||
      (!this.dragging && this.velocity.some((v) => Math.abs(v) > 1e-4))
    if (!active) {
      this.pan = [...this.target]
      this.zoom = this.targetZoom
      this.velocity = [0, 0]
    }
    return active
  }
}

// Babylon measures alpha from +X. The legacy camera's azimuth is from +Z.
export function explorationPose(alpha, elevation, span, navigation) {
  const t = navigation.zoom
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
    zoom: 1 + 1.2 * t,
  }
}

export function bindExploration(
  canvas,
  signal,
  nav,
  { interrupt, pose, reset, tap },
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
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      zoomBy(-e.deltaY * (e.deltaMode === 1 ? 0.025 : 0.0015))
    },
    { ...opts, passive: false },
  )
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
