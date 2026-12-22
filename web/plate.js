import { plateSurround } from './plate-surround.js'

// Both renderers share tile selection. Tiles use the original raster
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

// A surface owns how the plate gets on screen: it reads a tile into a form it
// can show without further work, shows it, and frees it. A read settles as soon
// as it is aborted. Which tiles, and when, is decided by `mountPlate`.

// Desktop: one image element per tile, moved as a layer by the compositor.
function layerSurface(frame) {
  const root = document.createElement('div')
  const { width, height, padding } = frame
  return {
    root,
    place(canvas) {
      canvas.before(root)
    },
    showPreview(preview, around) {
      const x = (padding * width) / (preview.naturalWidth - 2 * padding)
      const y = (padding * height) / (preview.naturalHeight - 2 * padding)
      Object.assign(preview.style, {
        left: -x + 'px',
        top: -y + 'px',
        width: width + 2 * x + 'px',
        height: height + 2 * y + 'px',
        clipPath: `inset(${y}px ${x}px)`,
      })
      const outside = new Image()
      outside.src = around.canvas.toDataURL()
      for (const side of ['left', 'top', 'width', 'height'])
        outside.style[side] = around[side] + 'px'
      root.prepend(outside, preview)
    },
    read(url, tile, signal) {
      const img = new Image()
      img.decoding = 'async'
      Object.assign(img.style, { left: tile.left + 'px', top: tile.top + 'px' })
      img.src = url
      return new Promise((resolve, reject) => {
        // Chrome never settles `decode()` of an image that loses its source.
        signal.addEventListener('abort', () => {
          img.removeAttribute('src')
          reject(signal.reason)
        })
        img.decode().then(() => resolve(img), reject)
      })
    },
    show(img) {
      root.append(img)
    },
    free(img) {
      img.remove()
      img.removeAttribute('src')
    },
    move(x, y, sx, sy) {
      root.style.transform =
        'translate3d(' + x + 'px,' + y + 'px,0) scale(' + sx + ',' + sy + ')'
    },
    refresh() {},
    dispose() {},
  }
}

// Touch: a single viewport-sized backing store. In particular, never transform
// a padded 4K layer at device scale during an overview flight. Tiles are kept
// as bitmaps: a canvas decodes an image element again when it draws it, on the
// main thread, even after `decode()`.
function viewportSurface(root, ctx, frame) {
  const tiles = new Map()
  let view,
    preview = null,
    surround = null,
    pending = 0

  function paint() {
    pending = 0
    if (!view) return
    const { x, y, sx, sy, w, h } = view
    const rx = root.width / w,
      ry = root.height / h
    ctx.setTransform(rx * sx, 0, 0, ry * sy, rx * x, ry * y)
    if (surround) {
      const { canvas, left, top, width, height } = surround
      ctx.drawImage(canvas, left, top, width, height)
      const p = frame.padding
      ctx.drawImage(
        preview,
        p,
        p,
        preview.naturalWidth - 2 * p,
        preview.naturalHeight - 2 * p,
        0,
        0,
        frame.width,
        frame.height,
      )
    }
    for (const [bitmap, { left, top }] of tiles) {
      if (
        x + left * sx >= w ||
        y + top * sy >= h ||
        x + (left + bitmap.width) * sx <= 0 ||
        y + (top + bitmap.height) * sy <= 0
      )
        continue
      ctx.drawImage(bitmap, left, top)
    }
  }
  function refresh() {
    if (!pending) pending = requestAnimationFrame(paint)
  }
  return {
    root,
    place(canvas) {
      canvas.after(root)
    },
    showPreview(image, around) {
      preview = image
      surround = around
      refresh()
    },
    async read(url, tile, signal) {
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error('타일을 받지 못했습니다: ' + response.status)
      return createImageBitmap(await response.blob())
    },
    show(bitmap, tile) {
      tiles.set(bitmap, tile)
    },
    free(bitmap) {
      tiles.delete(bitmap)
      bitmap.close()
    },
    move(x, y, sx, sy, w, h, dpr) {
      // Don't reallocate during a zoom. Limit oversized tablet buffers.
      const density = Math.min(dpr, Math.sqrt(4_000_000 / (w * h)))
      const width = Math.round(w * density),
        height = Math.round(h * density)
      if (
        !pending &&
        view &&
        view.x === x &&
        view.y === y &&
        view.sx === sx &&
        view.sy === sy &&
        view.w === w &&
        view.h === h &&
        root.width === width &&
        root.height === height
      )
        return
      if (root.width !== width) root.width = width
      if (root.height !== height) root.height = height
      view = { x, y, sx, sy, w, h }
      if (pending) cancelAnimationFrame(pending)
      paint()
    },
    refresh,
    dispose() {
      cancelAnimationFrame(pending)
      root.width = root.height = 0
    },
  }
}

function plateSurface(frame) {
  if (matchMedia('(any-pointer: coarse), (max-width: 760px)').matches) {
    const root = document.createElement('canvas')
    const ctx = root.getContext('2d', { alpha: false })
    if (ctx) return viewportSurface(root, ctx, frame)
  }
  return layerSurface(frame)
}

// Milliseconds before failed tiles are asked for again. It doubles each time
// until one arrives.
const RETRY = { first: 2000, longest: 30000 }

export function mountPlate(canvas, frame, url) {
  const surface = plateSurface(frame)
  const { root } = surface
  root.className = 'world-plate'
  root.setAttribute('aria-hidden', 'true')
  const { width, height } = frame
  const preview = new Image()
  preview.src = 'data:image/webp;base64,' + frame.preview
  preview.onload = () => surface.showPreview(preview, plateSurround(preview, frame))
  surface.place(canvas)
  // Tile id → { tile, abort, picture, state }. A tile is 'reading', then
  // 'read' until its turn to be 'shown'; one that 'failed' leaves the preview
  // in its place until `retry`, also when it leaves the view meanwhile.
  const cache = new Map()
  let wanted = [],
    last = '',
    // Requests still out, also those no longer wanted.
    running = 0,
    disposed = false,
    flushFrame = 0,
    retryTimer = 0,
    retryDelay = RETRY.first
  const read = () => [...cache.values()].filter((e) => e.state === 'read')
  function drop(id) {
    const entry = cache.get(id)
    cache.delete(id)
    entry.abort.abort()
    if (entry.picture) surface.free(entry.picture)
  }
  // Async decodes can resolve in the same task. Limit both outstanding
  // work and the number of new images put on screen in one frame.
  function flush() {
    flushFrame = 0
    for (const entry of read().slice(0, 2)) {
      surface.show(entry.picture, entry.tile)
      entry.state = 'shown'
    }
    surface.refresh()
    schedule()
    pump()
  }
  function schedule() {
    if (!flushFrame && read().length) flushFrame = requestAnimationFrame(flush)
  }
  async function load(tile) {
    const entry = { tile, abort: new AbortController(), picture: null, state: 'reading' }
    cache.set(tile.id, entry)
    running++
    try {
      const picture = await surface.read(url + '?room=' + tile.id, tile, entry.abort.signal)
      if (cache.get(tile.id) === entry) {
        entry.picture = picture
        entry.state = 'read'
        answered()
      } else surface.free(picture)
    } catch {
      entry.state = 'failed'
      if (cache.get(tile.id) === entry && !retryTimer)
        retryTimer = setTimeout(retry, retryDelay)
    }
    running--
    if (disposed) return
    schedule()
    pump()
  }
  // By the clock, however much the view moves: a site in trouble must not get
  // more requests from everyone who drags the picture.
  function retry() {
    retryTimer = 0
    retryDelay = Math.min(retryDelay * 2, RETRY.longest)
    for (const [id, { state }] of cache) if (state === 'failed') drop(id)
    pump()
  }
  // The site is back: what failed does not sit out a long delay.
  function answered() {
    if (retryDelay === RETRY.first) return
    retryDelay = RETRY.first
    if (!retryTimer) return
    clearTimeout(retryTimer)
    retryTimer = setTimeout(retry, retryDelay)
  }
  function pump() {
    for (const tile of wanted) {
      if (running + read().length >= 4) break
      if (!cache.has(tile.id)) load(tile)
    }
    root.dataset.ready = String(
      wanted.every((t) => !t.visible || cache.get(t.id)?.state === 'shown'),
    )
    root.dataset.tiles = String(
      [...cache.values()].filter((e) => e.state === 'shown').length,
    )
  }
  return {
    draw(cx, cy, sx, sy, w, h, target, overview) {
      const dpr = window.devicePixelRatio || 1
      const x = Math.round((cx - (width * sx) / 2) * dpr) / dpr
      const y = Math.round((cy - (height * sy) / 2) * dpr) / dpr
      surface.move(x, y, sx, sy, w, h, dpr)
      // Keep the departing detail briefly without requesting any new area.
      if (overview?.departing) return
      // Fetch the destination immediately. Keep the departing tiles until
      // arrival, without requesting all the rooms crossed by a long flight.
      // On a phone the embedded overview already covers the map. Do not
      // decode the full atlas while zooming out or retain it on the way in.
      // Project the destination at its final scale, including the card inset.
      const ratio = overview?.ratio ?? 1
      const dx = (w * (1 - ratio)) / 2
      const dy = overview
        ? (h * (overview.top - overview.endTop * ratio)) / 2
        : 0
      const left = (-x + dx + (target?.[0] ?? 0)) / sx
      const top = (-y + dy - (target?.[1] ?? 0)) / sy
      const next = overview?.opening
        ? []
        : visibleTiles(
            frame,
            left,
            top,
            left + (w * ratio) / sx,
            top + (h * ratio) / sy,
          )
      const key =
        Number(!!target) + next.map((t) => t.id + Number(t.visible)).join()
      if (key === last) return
      last = key
      wanted = next
      const ids = new Set(next.map((t) => t.id))
      for (const [id, { state }] of cache)
        if (state === 'read' && !ids.has(id)) drop(id)
      if (target && !overview) {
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
      for (const [id, { state }] of cache)
        if (state !== 'failed' && !ids.has(id)) drop(id)
      surface.refresh()
      pump()
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(flushFrame)
      clearTimeout(retryTimer)
      preview.onload = null
      for (const id of cache.keys()) drop(id)
      root.remove()
      surface.dispose()
    },
  }
}
