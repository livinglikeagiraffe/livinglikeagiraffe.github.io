const clamp = (n, min, max) => Math.max(min, Math.min(max, n))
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
    if (reduced) this.velocity = [0, 0]
    const active =
      this.pan.some((v, i) => Math.abs(v - this.target[i]) > 1e-5) ||
      (!this.dragging && this.velocity.some((v) => Math.abs(v) > 1e-4))
    if (!active) {
      this.pan = [...this.target]
      this.velocity = [0, 0]
    }
    return active
  }
}

// A single screen scale for every room. Panel transitions only translate.
export function viewHeight(width, height, roomSize, span) {
  const scale = Math.max(
    width / span[0],
    height / span[1],
    Math.min(width, height) / roomSize,
  )
  return height / scale
}

// Fit the authored frame between the header and the deck. Account for a
// portrait phone's unused vertical space by centring in the free rectangle.
export function overviewFrame(w, h, span, top, bottom) {
  const free = Math.max(h * 0.25, bottom - top)
  const scale = 0.96 * Math.min(w / span[0], free / span[1])
  return { half: h / (2 * scale), center: (top + bottom) / (2 * h) }
}

export function pointPan(pan, limit, span, camera, x, y) {
  const dx = camera.orthoLeft + x * (camera.orthoRight - camera.orthoLeft)
  const dy = camera.orthoTop - y * (camera.orthoTop - camera.orthoBottom)
  return [dx, dy].map((d, i) => clamp(pan[i] + d / span, -limit, limit))
}

// Smooth acceleration and deceleration, independent of the panel's timing.
export const easeCamera = (t) => t * t * (3 - 2 * t)

export function bindExploration(
  canvas,
  signal,
  nav,
  { interrupt, pose, reset, tap, overlay, dragScale, canPan = () => true },
) {
  canvas.style.touchAction = 'none'
  if (overlay) overlay.style.touchAction = 'none'
  const opts = { signal },
    pointers = new Map()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let lastInput = 0,
    frame = 0,
    previousFrame = 0,
    multiTouch = false,
    suppressPinClick = false,
    start = null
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
  }
  // Labels remain native buttons. A second finger cancels the gesture.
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
    multiTouch = suppressPinClick = pointers.size > 1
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
    pointers.set(e.pointerId, next)
    if (!canPan()) return
    if (pointers.size === 1 && !multiTouch) {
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
    if (canPan()) animate()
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
  canvas.addEventListener(
    'keydown',
    (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'Home') reset()
      else if (canPan() && e.key.startsWith('Arrow')) {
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
  return { stop }
}
