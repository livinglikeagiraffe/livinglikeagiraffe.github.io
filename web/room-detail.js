// One GPU texture, plus a bounded cache of compressed responses for backtracking.
// Fetch during the flight. Decode and upload only after the camera settles.
export function roomDetail(
  frames,
  load,
  upload,
  wake,
  limit = 2 * 1024 * 1024,
) {
  let active = null,
    request,
    pending,
    latest = null,
    lastMove = 0,
    start
  const cache = new Map()
  let used = 0
  const state = { texture: null, frame: null, weight: 0 }

  function release() {
    state.weight = 0
    state.texture?.dispose()
    state.texture = null
    state.frame = null
  }

  async function fetchRoom(id, signal) {
    try {
      let blob = cache.get(id)
      if (!blob) {
        blob = await load(id, signal)
        if (signal.aborted) return
        if (blob.size <= limit) {
          while (used + blob.size > limit) {
            const first = cache.keys().next().value
            used -= cache.get(first).size
            cache.delete(first)
          }
          used += blob.size
          cache.set(id, blob)
        }
      } else {
        cache.delete(id)
        cache.set(id, blob)
      }
      pending = { id, blob, signal }
      wake()
    } catch {
      /* The base GLB remains usable offline. */
    }
  }

  function select(id) {
    if (!frames.has(id)) id = null
    if (active === id) return
    request?.abort()
    pending = null
    release()
    lastMove = performance.now()
    active = id
    if (!id) return
    request = new AbortController()
    fetchRoom(id, request.signal)
  }

  async function install({ id, blob, signal }) {
    try {
      const texture = await upload(
        blob,
        signal,
        () => performance.now() - lastMove >= 100,
      )
      if (signal.aborted) return texture?.dispose()
      if (!texture) {
        pending = { id, blob, signal }
      } else {
        state.texture = texture
        state.frame = frames.get(id)
        start = performance.now()
        performance.mark('riragi-room-ready-' + id)
      }
      wake()
    } catch {
      /* Decode and GPU limits must never block navigation. */
    }
  }

  return {
    state,
    select,
    tick(now, pose, dragging) {
      if (pose !== latest || dragging) lastMove = now
      latest = pose
      if (pending && now - lastMove >= 100) {
        const job = pending
        pending = null
        install(job)
      }
      if (state.texture)
        state.weight = Math.min(1, Math.max(0, (now - start) / 150))
    },
    reset() {
      select(null)
    },
    dispose() {
      select(null)
      cache.clear()
      used = 0
    },
  }
}
