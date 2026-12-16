export function navigationCursor(canvas, signal) {
  const cursor = document.createElement('div')
  cursor.setAttribute('aria-hidden', 'true')
  cursor.hidden = true
  cursor.innerHTML =
    '<svg viewBox="0 0 80 80" width="80" height="80" fill="none"><circle cx="40" cy="40" r="29" stroke="currentColor" stroke-width="1"/><path fill="currentColor" d="M38 38h4v4h-4z"/><g opacity="0"><path fill="currentColor" d="m40 1 3 5h-6z m0 78-3-5h6z M1 40l5-3v6z m78 0-5 3v-6z"/></g></svg>'
  cursor.className = 'ui-exploration-cursor'
  ;(canvas.closest('dialog') || document.body).append(cursor)
  const arrows = cursor.querySelector('g'),
    ring = cursor.querySelector('circle')
  canvas.style.cursor = 'grab'
  const hide = () => {
    cursor.hidden = true
    canvas.style.cursor = 'grab'
  }
  const show = (e) => {
    if (e.pointerType !== 'mouse') {
      hide()
      return
    }
    cursor.hidden = false
    canvas.style.cursor = 'none'
    cursor.style.transform = `translate3d(${e.clientX - 40}px,${e.clientY - 40}px,0)`
  }
  const press = () => {
    arrows.setAttribute('opacity', '0.55')
    ring.setAttribute('r', '25')
  }
  const release = () => {
    arrows.setAttribute('opacity', '0')
    ring.setAttribute('r', '29')
  }
  for (const name of ['pointerenter', 'pointermove'])
    canvas.addEventListener(name, show, { signal })
  canvas.addEventListener('pointerleave', hide, { signal })
  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') press()
    else hide()
  }, { signal })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture'])
    canvas.addEventListener(name, release, { signal })
  window.addEventListener(
    'blur',
    () => {
      hide()
      release()
    },
    { signal },
  )
  signal.addEventListener('abort', () => cursor.remove(), { once: true })
}
