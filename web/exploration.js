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
    this.frameRoom(0)
    this.dragging = false
  }
  frameRoom(zoom) {
    this.roomZoom = zoom
    this.returnFrom = null
  }
  begin() {
    this.dragging = true
    this.velocity = [0, 0]
  }
  drag(dx, dy, seconds) {
    this.returnFrom = null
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
    this.returnFrom = null
    this.velocity = [0, 0]
    this.target = [
      clamp(this.target[0] + x, -this.limit, this.limit),
      clamp(this.target[1] + y, -this.limit, this.limit),
    ]
  }
  zoomBy(delta) {
    const before = this.targetZoom
    // The selected shot still has close-up headroom. Its limits never
    // constrain panning. The overview keeps its original zoom range.
    const limit =
      this.roomZoom > 0
        ? Math.max(this.zoomLimit, 1 + 2.2 * this.roomZoom)
        : this.zoomLimit
    this.targetZoom = clamp(before + delta, 0, limit)
    if (!this.roomZoom) return

    // Remember the start of a pullback so reversing a wheel or pinch
    // follows the same path. A manual pan establishes a new starting point.
    const threshold = Math.min(before, this.roomZoom)
    if (!this.returnFrom && this.targetZoom < threshold) {
      this.returnFrom = {
        pan: [...this.target],
        lift: this.targetLift,
        zoom: threshold,
      }
      this.velocity = [0, 0]
    }
    if (!this.returnFrom) return
    const { pan, lift, zoom } = this.returnFrom
    const weight = easeCamera(Math.min(1, this.targetZoom / zoom))
    this.target = weight ? pan.map((v) => v * weight) : [0, 0]
    this.targetLift = weight ? lift * weight : 0
    if (this.targetZoom >= zoom) this.returnFrom = null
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
    const zoomAlpha = reduced ? 1 : 1 - Math.exp(-dt / 0.12)
    // Match zoom damping during a pullback so the room does not slide
    // away before it shrinks.
    const panAlpha = this.returnFrom ? zoomAlpha : alpha
    for (let i = 0; i < 2; i++)
      this.pan[i] += (this.target[i] - this.pan[i]) * panAlpha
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
      if (!this.zoom) this.frameRoom(0)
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
  { interrupt, pose, reset, tap, overlay, dragScale },
) {
  canvas.style.touchAction = 'none'
  if (overlay) overlay.style.touchAction = 'none'
  const opts = { signal },
    pointers = new Map()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let lastInput = 0,
    frame = 0,
    previousFrame = 0,
    suppressPinClick = false,
    start = null
  const distance = ([a, b]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
  function animate() {
    if (frame) return
    previousFrame = performance.now()
    function tick(now) {
      frame = 0
      const active = nav.step((now - previousFrame) / 1000, reduced.matches)
      previousFrame = now
      pose(active)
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
    nav.returnFrom = null
  }
  function zoomBy(delta) {
    interrupt()
    nav.zoomBy(delta)
    animate()
  }
  // Keep native pin clicks (including keyboard activation), but route
  // a drag or a two-finger pinch that starts over a label to the camera.
  function down(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    const pin = e.target.closest('.ui-pin')
    if (!pin && e.target !== canvas) return
    interrupt()
    const surface = pin || canvas
    surface.focus({ preventScroll: true })
    surface.setPointerCapture(e.pointerId)
    const pt = { x: e.clientX, y: e.clientY, pin }
    pointers.set(e.pointerId, pt)
    suppressPinClick = pointers.size > 1
    start = pointers.size === 1 ? pt : null
    nav.begin()
    lastInput = e.timeStamp
  }
  function move(e) {
    const prev = pointers.get(e.pointerId)
    if (!prev) return
    const next = { x: e.clientX, y: e.clientY }
    if (start) {
      if (Math.hypot(next.x - start.x, next.y - start.y) <= 6) return
      start = null
      suppressPinClick = true
    }
    const old = [...pointers.values()]
    pointers.set(e.pointerId, next)
    if (pointers.size === 2) {
      // Fingers report separately. Treating either as a drag would move
      // the camera while the other finger is still at its previous point.
      nav.zoomBy(Math.log(distance([...pointers.values()]) / distance(old)))
      nav.velocity = [0, 0]
    } else if (pointers.size === 1) {
      const [scaleX, scaleY] = dragScale()
      nav.drag(
        -(next.x - prev.x) * scaleX,
        (next.y - prev.y) * scaleY,
        (e.timeStamp - lastInput) / 1000,
      )
    }
    lastInput = e.timeStamp
    animate()
  }
  function up(e) {
    if (!pointers.delete(e.pointerId)) return
    if (!pointers.size)
      nav.end(e.type === 'pointerup' && e.timeStamp - lastInput < 80)
    else nav.velocity = [0, 0]
    const click =
      start &&
      !start.pin &&
      e.type === 'pointerup' &&
      Math.hypot(e.clientX - start.x, e.clientY - start.y) <= 6
    start = null
    animate()
    if (click) tap(e)
  }
  for (const surface of [canvas, overlay].filter(Boolean)) {
    surface.addEventListener('pointerdown', down, opts)
    surface.addEventListener('pointermove', move, opts)
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
      surface.addEventListener(type, up, opts)
  }
  overlay?.addEventListener(
    'click',
    (e) => {
      if (!suppressPinClick || !e.detail) return
      e.preventDefault()
      e.stopPropagation()
    },
    { ...opts, capture: true },
  )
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
