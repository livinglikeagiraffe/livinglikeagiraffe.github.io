import { el } from './dom.js'
import { Icon } from './icon.js'

// A picture is its address, or a function that promises one; the icon stays
// until it arrives. Loading waits until the picture is near the visible part
// of its list, so a hundred items cost only what is seen.
let sight = null
const waiting = new WeakMap()
function whenSeen(node, run) {
  sight ??= new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        sight.unobserve(target)
        waiting.get(target)?.()
        waiting.delete(target)
      }
    },
    { rootMargin: '120px' },
  )
  waiting.set(node, run)
  sight.observe(node)
}

/** The picture slot of a component, styled by its own class `name`. */
export function Picture(name, source, icon) {
  const slot = el(
    'span',
    { class: name, 'aria-hidden': 'true' },
    Icon(icon, 'lg'),
  )
  const show = (src) => {
    if (src)
      slot.replaceChildren(el('img', { src, alt: '', draggable: 'false' }))
  }
  if (typeof source === 'function')
    whenSeen(slot, () => source().then(show, () => {}))
  else show(source)
  return slot
}
