import { el } from '../dom.js'

const outline = [
  ['project-intro', '소개'],
  ['project-media', '사진'],
  ['project-people', '참여진'],
  ['project-sources', '출처'],
]

// The panel, the studio paper and the stand-alone reader scroll independently.
export function mountContents(root) {
  const body = root.querySelector('.detail-body')
  const topics = Array.from(
    body?.querySelectorAll(':scope > section[data-topic]') ?? [],
    (s) => [s.id, s.dataset.topic],
  )
  const items = (topics.length ? topics : outline).flatMap(([id, label]) => {
    const section = body?.querySelector('#' + id)
    if (!section) return []
    const link = el('a', { href: '#' + id }, label)
    if (topics.length) link.title = label
    return [{ section, link }]
  })
  if (items.length < 2) return () => {}
  const nav = el(
    'nav',
    { class: 'article-toc', 'aria-label': '글 목차' },
    items.map(({ link }) => link),
  )
  body.prepend(nav)
  if (topics.length) nav.classList.add('event-toc')
  const back = root.closest('#detail')?.querySelector('.reader-back')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let frame = 0
  let requested = null
  function destination(section) {
    return (
      root.scrollTop +
      section.getBoundingClientRect().top -
      root.getBoundingClientRect().top -
      parseFloat(getComputedStyle(section).scrollMarginTop)
    )
  }
  function update() {
    frame = 0
    const bar = nav.getBoundingClientRect()
    const control = back?.getBoundingClientRect()
    const reserve =
      control?.width && bar.top < control.bottom
        ? Math.max(0, control.right - bar.left)
        : 0
    nav.style.setProperty('--back-width', reserve + 'px')
    let current = items[0]
    for (const item of items)
      if (destination(item.section) <= root.scrollTop + 2) current = item
    // A short last section may already be on screen at the previous stop.
    // Keep the clicked tab active if both destinations clamp to the bottom.
    const end = root.scrollHeight - root.clientHeight
    if (end - root.scrollTop <= 2) {
      if (requested && destination(requested.section) >= end - 2)
        current = requested
      else if (root.scrollTop > 0) current = items.at(-1)
    }
    if (
      current.link.getAttribute('aria-current') !== 'location' &&
      nav.scrollWidth > nav.clientWidth
    )
      nav.scrollLeft =
        current.link.offsetLeft -
        (nav.clientWidth - current.link.offsetWidth) / 2
    for (const item of items) {
      if (item === current) item.link.setAttribute('aria-current', 'location')
      else item.link.removeAttribute('aria-current')
    }
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update)
  }
  function measure() {
    root.style.setProperty('--toc-height', nav.offsetHeight + 'px')
    schedule()
  }
  const observer = new ResizeObserver(measure)
  for (const target of [root, nav, body, back])
    if (target) observer.observe(target)
  for (const item of items) {
    item.link.onclick = (e) => {
      e.preventDefault()
      requested = item
      root.scrollTo({
        top: destination(item.section),
        behavior: reduced.matches ? 'instant' : 'smooth',
      })
      schedule()
    }
  }
  const clearRequest = () => {
    requested = null
  }
  root.addEventListener('scroll', schedule, { passive: true })
  root.addEventListener('wheel', clearRequest, { passive: true })
  root.addEventListener('touchmove', clearRequest, { passive: true })
  measure()
  return () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    root.removeEventListener('scroll', schedule)
    root.removeEventListener('wheel', clearRequest)
    root.removeEventListener('touchmove', clearRequest)
    root.style.removeProperty('--toc-height')
    nav.remove()
  }
}
