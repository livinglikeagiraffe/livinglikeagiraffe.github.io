// The parent moves as one compositor layer. Tiles use the original raster
// coordinates, including a shared border, regardless of the device density.
export function visibleTiles(frame, left, top, right, bottom) {
  const { width, height, size, gutter } = frame
  const cx = (left + right) / 2,
    cy = (top + bottom) / 2
  const list = []
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size) {
      const dx = Math.max(left - x - size, x - right, 0),
        dy = Math.max(top - y - size, y - bottom, 0)
      if (Math.max(dx, dy) > size / 3) continue
      list.push({
        id:
          'tile-' + (Math.floor(y / size) * Math.ceil(width / size) + x / size),
        left: Math.max(0, x - gutter),
        top: Math.max(0, y - gutter),
        visible: !dx && !dy,
        distance: Math.hypot(x + size / 2 - cx, y + size / 2 - cy),
      })
    }
  return list.sort((a, b) => b.visible - a.visible || a.distance - b.distance)
}

export function mountPlate(canvas, frame, url) {
  const root = document.createElement('div')
  root.className = 'world-plate'
  root.setAttribute('aria-hidden', 'true')
  const preview = new Image()
  const { width, height, padding } = frame
  preview.src = 'data:image/webp;base64,' + frame.preview
  preview.onload = () => {
    const x = (padding * width) / (preview.naturalWidth - 2 * padding)
    const y = (padding * height) / (preview.naturalHeight - 2 * padding)
    Object.assign(preview.style, {
      left: -x + 'px',
      top: -y + 'px',
      width: width + 2 * x + 'px',
      height: height + 2 * y + 'px',
    })
    root.prepend(preview)
  }
  canvas.before(root)
  const cache = new Map()
  let wanted = [],
    last = '',
    running = 0,
    disposed = false
  function pump() {
    if (disposed) return
    for (const t of wanted) {
      if (running >= 4) break
      if (cache.has(t.id)) continue
      const img = new Image()
      img.decoding = 'async'
      img.dataset.tile = t.id
      Object.assign(img.style, { left: t.left + 'px', top: t.top + 'px' })
      cache.set(t.id, img)
      running++
      img.src = url + '?room=' + t.id
      img
        .decode()
        .then(() => {
          if (cache.get(t.id) === img) root.append(img)
        })
        .catch(() => {
          if (cache.get(t.id) === img) cache.set(t.id, null)
        })
        .finally(() => {
          running--
          pump()
        })
    }
    root.dataset.ready = String(
      wanted.every((t) => !t.visible || cache.get(t.id)?.isConnected),
    )
  }
  return {
    draw(cx, cy, sx, sy, w, h, target) {
      const dpr = window.devicePixelRatio || 1
      const x = Math.round((cx - (width * sx) / 2) * dpr) / dpr
      const y = Math.round((cy - (height * sy) / 2) * dpr) / dpr
      root.style.transform =
        'translate3d(' + x + 'px,' + y + 'px,0) scale(' + sx + ',' + sy + ')'
      // Fetch the destination immediately. Keep the departing tiles until
      // arrival, without requesting all the rooms crossed by a long flight.
      const left = (-x + (target?.[0] ?? 0)) / sx
      const top = (-y - (target?.[1] ?? 0)) / sy
      const next = visibleTiles(frame, left, top, left + w / sx, top + h / sy)
      const key =
        Number(!!target) + next.map((t) => t.id + Number(t.visible)).join()
      if (key === last) return
      last = key
      wanted = next
      const ids = new Set(next.map((t) => t.id))
      if (target) {
        // A swipe may interrupt many flights in a row. Retain only the
        // actual viewport and the latest destination, even mid-flight.
        for (const t of visibleTiles(
          frame,
          -x / sx,
          -y / sy,
          (w - x) / sx,
          (h - y) / sy,
        ))
          ids.add(t.id)
      }
      for (const [id, img] of cache)
        if (!ids.has(id)) {
          img?.remove()
          if (img && !img.complete) img.removeAttribute('src')
          cache.delete(id)
        }
      pump()
    },
    dispose() {
      disposed = true
      preview.onload = null
      for (const img of cache.values()) img?.removeAttribute('src')
      cache.clear()
      root.remove()
    },
  }
}
