// On a wide reader the last photo stops at the right edge. Its left
// edge may never reach the start of the track, so compare actual stops.
export function galleryPosition(track, x = track.scrollLeft) {
  const origin = track.firstElementChild?.offsetLeft ?? 0
  const end = track.scrollWidth - track.clientWidth
  const stops = Array.from(track.children, (slide) =>
    Math.min(end, slide.offsetLeft - origin),
  )
  const index =
    end > 0 && x >= end - 2
      ? stops.length - 1
      : stops.reduce(
          (best, left, i) =>
            Math.abs(left - x) < Math.abs(stops[best] - x) ? i : best,
          0,
        )
  // The final stop can be much closer than a full slide width.
  const next = x < stops[index] ? index - 1 : index + 1
  const span = stops[next] - stops[index]
  const progress = span
    ? index + Math.sign(span) * Math.min(1, Math.abs((x - stops[index]) / span))
    : index
  return {
    index,
    progress,
    current: stops[index],
    previous: stops.findLast((left) => left < x - 2),
    next: stops.find((left) => left > x + 2),
  }
}

// Touch uses native overflow scrolling, including while images are loading.
// Mouse dragging is an enhancement; a lost release must never lock the gallery.
export function bindGalleryDrag(track, select) {
  let drag = null,
    suppressUntil = 0
  const reset = () => {
    const previous = drag
    drag = null
    track.classList.remove('is-dragging')
    if (previous && track.hasPointerCapture(previous.id))
      track.releasePointerCapture(previous.id)
  }
  const down = (e) => {
    if (e.pointerType !== 'mouse') {
      reset()
      return
    }
    if (e.isPrimary === false || e.button !== 0) return
    reset()
    drag = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: track.scrollLeft,
      horizontal: false,
    }
  }
  const move = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    if (e.buttons === 0) {
      reset()
      return
    }
    const dx = e.clientX - drag.x,
      dy = e.clientY - drag.y
    if (!drag.horizontal) {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        reset()
        return
      }
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.2) return
      drag.horizontal = true
      track.classList.add('is-dragging')
      track.setPointerCapture(e.pointerId)
    }
    if (e.cancelable) e.preventDefault()
    track.scrollLeft = drag.left - dx
  }
  const end = (e) => {
    if (!drag || drag.id !== e.pointerId) return
    const gesture = drag
    reset()
    if (!gesture.horizontal) return
    suppressUntil = performance.now() + 400
    const dx = e.clientX - gesture.x
    if (e.type === 'pointerup' && Math.abs(dx) > 35) {
      const start = galleryPosition(track, gesture.left)
      select((dx < 0 ? start.next : start.previous) ?? start.current)
    } else select(galleryPosition(track).current)
  }
  const click = (e) => {
    if (performance.now() < suppressUntil) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  }
  const bindings = [
    [track, 'pointerdown', down],
    [track, 'pointermove', move],
    [window, 'pointerup', end],
    [window, 'pointercancel', end],
    [track, 'lostpointercapture', reset],
    [window, 'blur', reset],
    [document, 'visibilitychange', reset],
  ]
  bindings.forEach(([target, type, fn]) => target.addEventListener(type, fn))
  track.addEventListener('click', click, true)
  return () => {
    reset()
    bindings.forEach(([target, type, fn]) =>
      target.removeEventListener(type, fn),
    )
    track.removeEventListener('click', click, true)
  }
}
