import { el } from './dom.js'
import { Icon } from './icon.js'
import { IconButton } from './button.js'

const phone = matchMedia('(max-width: 760px)')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const control = (name, icon, click) =>
  IconButton({ label: name, icon, variant: 'ghost', onClick: click })
const pad = (n) => String(n).padStart(2, '0')

// A single selected room drives the pager and the scene. Native scroll
// snapping handles touch momentum. A camera request happens after settling.
export function RoomDeck({ rooms, select, open, reset, reader }) {
  let index = 0,
    timer,
    goal = null
  const rail = el('div', { class: 'tour-rail' })
  const dots = el('div', { class: 'tour-dots', 'aria-label': '공간 선택' })
  const number = el('span', { 'aria-live': 'polite' })
  const prev = control('이전 공간', 'arrow-left', () => step(-1))
  const next = control('다음 공간', 'arrow-right', () => step(1))
  const deck = el(
    'section',
    { class: 'tour-deck', 'aria-label': '공간 둘러보기' },
    dots,
    rail,
    el('div', { class: 'tour-pager' }, prev, number, next),
  )
  function step(direction) {
    if (rooms.length) choose((index + direction + rooms.length) % rooms.length)
  }
  function choose(i) {
    select(rooms[i].id)
  }
  function align(instant) {
    const slide = rail.children[index]
    if (!slide) return
    const left = slide.offsetLeft - (rail.clientWidth - slide.offsetWidth) / 2
    goal = index
    rail.scrollTo({
      left,
      behavior: instant || reduced.matches ? 'instant' : 'smooth',
    })
  }
  function sync(id, instant = false) {
    index = Math.max(
      0,
      rooms.findIndex((r) => r.id === id),
    )
    number.textContent = pad(index + 1) + ' / ' + pad(rooms.length)
    Array.from(dots.children).forEach((node, i) =>
      node.setAttribute('aria-current', String(i === index)),
    )
    Array.from(rail.children).forEach((card, i) => {
      card.inert = i !== index
    })
    align(instant)
  }
  rail.addEventListener(
    'scroll',
    () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        const mid = rail.scrollLeft + rail.clientWidth / 2
        const i = Array.from(rail.children).findIndex(
          (c) =>
            Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) <
            c.offsetWidth / 2,
        )
        if (i >= 0 && i !== index && goal === null) choose(i)
        if (i === goal) goal = null
      }, 105)
    },
    { passive: true },
  )
  for (const type of ['pointerdown', 'wheel', 'touchstart'])
    rail.addEventListener(
      type,
      () => {
        goal = null
      },
      { passive: true },
    )
  rooms.forEach((room, i) => {
    const page = room.pages[0]
    const title = room.title || page?.title || room.label
    const card = el('article', { class: 'tour-card' })
    const copy = el(
      'button',
      {
        type: 'button',
        class: 'tour-info',
        'aria-label': page ? '글 읽기 · ' + title : '공간 확대 · ' + title,
        onclick: () => {
          if (page) open(page, reader && phone.matches ? 1 : 2)
          else choose(i)
        },
      },
      el('span', { class: 'tour-handle' }),
      el('strong', {}, title),
      el('span', {}, room.summary || page?.summary || '공간 둘러보기'),
      Icon(page ? 'arrow-right' : 'fit', 'sm'),
    )
    card.dataset.room = room.id
    card.append(copy)
    for (const item of room.pages.slice(1))
      card.append(
        el(
          'button',
          { type: 'button', class: 'tour-more', onclick: () => open(item, 2) },
          item.title,
        ),
      )
    rail.append(card)
    dots.append(
      el('button', {
        'aria-label': room.label + ' 선택',
        type: 'button',
        onclick: () => choose(i),
      }),
    )
  })
  let lifting = false
  let start = null,
    suppress = false
  rail.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    suppress = false
    start = { x: e.clientX, y: e.clientY }
  })
  rail.addEventListener('pointermove', (e) => {
    if (!start || !e.isPrimary || !phone.matches || !reader) return
    const dy = start.y - e.clientY
    if (!lifting) {
      if (dy < 8 || dy < Math.abs(e.clientX - start.x)) return
      const page = rooms[index]?.pages[0]
      if (!page?.date) return
      rail.setPointerCapture(e.pointerId)
      suppress = lifting = true
      open(page, 1, true, true)
    }
    reader.pull(dy)
  })
  rail.addEventListener('pointercancel', () => {
    if (lifting) reader.release(0)
    lifting = false
    start = null
  })
  rail.addEventListener('pointerup', (e) => {
    if (!start) return
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y
    start = null
    if (lifting) {
      lifting = false
      reader.release(-dy)
      return
    }
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
    suppress = true
    if (Math.abs(dx) > Math.abs(dy)) {
      if (e.pointerType === 'mouse') step(dx < 0 ? 1 : -1)
      return
    }
    const page = rooms[index]?.pages[0]
    if (page && dy < -22) open(page, dy < -145 || !page.date ? 2 : 1)
    else if (dy > 40) reset()
  })
  rail.addEventListener(
    'click',
    (e) => {
      if (suppress) {
        e.preventDefault()
        e.stopPropagation()
        suppress = false
      }
    },
    true,
  )
  sync(null, true)
  const observer = new ResizeObserver(() => align(true))
  observer.observe(rail)
  deck.hidden = rooms.length === 0
  return {
    deck,
    sync,
    step,
    destroy() {
      observer.disconnect()
      clearTimeout(timer)
    },
  }
}

export function StoryPanel({ dismiss, insets }) {
  const content = el('article', { id: 'detail-content', tabindex: 0 })
  const handle = el(
    'button',
    {
      class: 'reader-handle',
      type: 'button',
      'aria-label': '패널 높이 변경',
      onclick: () =>
        currentPage?.date ? snap(level === 1 ? 2 : 1) : dismiss(),
    },
    el('span'),
  )
  const close = control('글 닫기', 'close', dismiss)
  const summary = el('div', { class: 'reader-summary' })
  const photos = el('div', { class: 'reader-photos' })
  const more = el(
    'button',
    { type: 'button', class: 'reader-more', onclick: () => snap(2) },
    '글 읽기',
    Icon('arrow-right', 'sm'),
  )
  const intro = el('div', { class: 'reader-intro' }, summary, photos, more)
  const panel = el(
    'dialog',
    { id: 'detail' },
    el('div', { class: 'reader-head' }, handle, close),
    content,
  )
  document.body.append(panel)
  let level = 0,
    dispose,
    gesture,
    revision = 0
  // Keep the selected card itself. A slot of identical size holds the
  // scroll-snap position while that node belongs to the modal top layer.
  let card, slot, opening, closing, gallery, restoreFocus, currentPage
  function dock() {
    if (!slot) return
    slot.replaceWith(card)
    card = slot = null
  }
  function lift(page) {
    dock()
    summary.replaceChildren()
    card = Array.from(
      document.querySelectorAll('.tour-rail > .tour-card'),
    ).find((node) => node.dataset.room === page.room && !node.inert)
    if (!card) {
      summary.append(
        el(
          'div',
          { class: 'tour-info' },
          el('strong', {}, page.title),
          el('span', {}, page.summary),
        ),
      )
      return
    }
    const rect = card.getBoundingClientRect()
    slot = el('div', { class: 'tour-card', 'aria-hidden': 'true' })
    slot.style.height = rect.height + 'px'
    card.replaceWith(slot)
    summary.append(card)
  }
  summary.addEventListener(
    'click',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      snap(2)
    },
    true,
  )
  function position(n) {
    return n === 2 ? 0.94 : Math.min(0.76, Math.max(0.52, 370 / innerHeight))
  }
  function place(amount) {
    const rect = slot?.getBoundingClientRect()
    const base = rect ? (innerHeight - rect.top) / innerHeight : 0.15
    const fraction = Math.min(
      1,
      Math.max(0, (amount - base) / Math.max(0.01, position(1) - base)),
    )
    panel.style.setProperty('--open', amount)
    panel.style.setProperty('--lift', fraction)
    panel.style.setProperty('--dock-x', (rect?.left ?? 0) + 'px')
    panel.style.setProperty(
      '--dock-y',
      (rect ? innerHeight - rect.bottom : 0) + 'px',
    )
    panel.style.setProperty('--mid-height', position(1) * innerHeight + 'px')
  }
  function pull(dy) {
    const rect = slot?.getBoundingClientRect()
    place(
      Math.min(
        0.94,
        (innerHeight - (rect?.top ?? innerHeight) + Math.max(0, dy)) /
          innerHeight,
      ),
    )
  }
  function release(dy) {
    panel.classList.remove('dragging')
    if (dy < 22) dismiss()
    else snap(!currentPage?.date || dy > innerHeight * 0.54 ? 2 : 1)
  }
  function syncBody() {
    for (const node of content.children)
      if (node !== intro) node.inert = phone.matches && level === 1
  }
  function snap(n, instant = false) {
    level = n
    if (n === 1) content.scrollTop = 0
    const ratio = position(n)
    place(ratio)
    more.hidden = n === 2
    syncBody()
    panel.dataset.level = n
    if (!phone.matches || !n)
      insets(n ? panel.offsetWidth / innerWidth : 0, 0, instant)
    else insets(0, n === 1 ? ratio : 0.16, instant)
  }
  function begin(y, x, top = content.scrollTop) {
    gesture = { x, y, time: performance.now(), top }
  }
  function move(y, x) {
    if (!gesture || !phone.matches) return false
    const dy = y - gesture.y
    if (!gesture.moving) {
      if (
        Math.abs(x - gesture.x) > Math.max(8, Math.abs(dy)) ||
        gesture.top > 1 ||
        (level === 2 && dy < -6)
      ) {
        gesture = null
        return false
      }
      if (Math.abs(dy) < 7) return false
      gesture.moving = true
      panel.classList.add('dragging')
    }
    place(
      Math.max(
        slot ? 1 - slot.getBoundingClientRect().top / innerHeight : 0.12,
        Math.min(0.94, position(level) - dy / innerHeight),
      ),
    )
    return true
  }
  function end(y, cancel = false) {
    if (!gesture) return
    const { moving, time, y: start } = gesture
    gesture = null
    if (!moving) return
    panel.classList.remove('dragging')
    const dy = start - y
    if (cancel || Math.abs(dy) < 32) return snap(level)
    if (
      dy < 0 &&
      (!currentPage?.date ||
        level === 1 ||
        -dy > innerHeight * 0.48 ||
        dy / (performance.now() - time) < -1.25)
    )
      dismiss()
    else snap(dy > 0 ? 2 : 1)
  }
  handle.onpointerdown = (e) => {
    begin(e.clientY, e.clientX, 0)
    handle.setPointerCapture(e.pointerId)
  }
  handle.onpointermove = (e) => move(e.clientY, e.clientX)
  handle.onpointerup = (e) => {
    if (gesture?.moving) {
      handle.onclick = null
      setTimeout(() => (handle.onclick = () => snap(level === 1 ? 2 : 1)), 350)
    }
    end(e.clientY)
  }
  handle.onpointercancel = (e) => end(e.clientY, true)
  content.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1)
        begin(e.touches[0].clientY, e.touches[0].clientX)
    },
    { passive: true },
  )
  content.addEventListener(
    'touchmove',
    (e) => {
      if (
        e.touches.length === 1 &&
        move(e.touches[0].clientY, e.touches[0].clientX) &&
        e.cancelable
      )
        e.preventDefault()
    },
    { passive: false },
  )
  content.addEventListener('touchend', (e) => end(e.changedTouches[0].clientY))
  content.addEventListener('touchcancel', () => end(0, true))
  panel.oncancel = (e) => {
    e.preventDefault()
    dismiss()
  }
  panel.onclick = (e) => {
    const box = panel.getBoundingClientRect()
    if (e.target === panel && (e.clientX < box.left || e.clientY < box.top))
      dismiss()
  }
  window.addEventListener('resize', () => {
    if (panel.open && !closing) {
      if (!phone.matches) dock()
      else if (!slot && currentPage) lift(currentPage)
      snap(phone.matches ? level : 2, true)
    }
  })
  async function show(page, n, dragging = false) {
    if (closing) finishClose()
    cancelAnimationFrame(opening)
    restoreFocus = document.activeElement
    gallery?.()
    photos.replaceChildren()
    const ticket = ++revision
    dispose?.()
    content.replaceChildren(el('h1', { class: 'sr-only' }, page.title))
    panel.setAttribute('aria-label', page.title)
    const first = !panel.open
    panel.classList.toggle('has-photos', Boolean(page.date))
    currentPage = page
    if (phone.matches) lift(page)
    if (!page.date) n = 2
    content.prepend(intro)
    panel.classList.toggle('dragging', dragging)
    if (first && phone.matches && slot) pull(0)
    else place(position(n))
    if (first) panel.showModal()
    content.scrollTop = 0
    if (phone.matches) content.focus({ preventScroll: true })
    else close.focus({ preventScroll: true })
    if (dragging) {
      level = 1
      panel.dataset.level = '1'
      more.hidden = false
    } else if (first && phone.matches && slot && !reduced.matches) {
      panel.getBoundingClientRect()
      opening = requestAnimationFrame(() => snap(n))
    } else snap(n)
    if (page.date) {
      const { renderArticle, mountArticle, mountPhotos } =
        await import('./story/article.js')
      if (ticket !== revision) return
      content.insertAdjacentHTML(
        'beforeend',
        renderArticle({
          ...page,
          id: page.sourceRoom || page.room,
          image: '/assets/projects/' + (page.sourceRoom || page.room) + '.jpg',
        }),
      )
      gallery = mountPhotos(photos, page)
      dispose = mountArticle(content)
      syncBody()
      dispose.startMedia()
    } else {
      content.append(
        el('h2', {}, page.title),
        el('p', {}, page.summary),
        el('p', { class: 'story-copy' }, page.body),
      )
      if (page.url)
        content.append(
          el(
            'a',
            { href: page.url, target: '_blank', rel: 'noopener' },
            '원문 보기 ↗',
          ),
        )
    }
  }
  function finishClose() {
    clearTimeout(closing)
    closing = null
    gallery?.()
    gallery = null
    currentPage = null
    dispose?.()
    dispose = null
    dock()
    panel.close()
    content.replaceChildren()
    restoreFocus?.focus?.({ preventScroll: true })
  }
  function hide() {
    if (!panel.open || closing) return
    revision++
    cancelAnimationFrame(opening)
    gesture = null
    panel.classList.remove('dragging')
    insets(0, 0, false)
    level = 0
    if (!phone.matches || reduced.matches || !slot) return finishClose()
    panel.dataset.level = '0'
    content.scrollTop = 0
    pull(0)
    closing = setTimeout(finishClose, 260)
  }
  return {
    show,
    hide,
    pull,
    release,
    get visible() {
      return panel.open
    },
  }
}
