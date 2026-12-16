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
export function RoomDeck({ rooms, select, open, reset }) {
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
          if (page) open(page, 2)
          else choose(i)
        },
      },
      el('span', { class: 'tour-handle' }),
      el('strong', {}, title),
      el('span', {}, room.summary || page?.summary || '공간 둘러보기'),
      Icon(page ? 'arrow-right' : 'fit', 'sm'),
    )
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
  let start = null,
    suppress = false
  rail.addEventListener('pointerdown', (e) => {
    suppress = false
    start = { x: e.clientX, y: e.clientY }
  })
  rail.addEventListener('pointercancel', () => (start = null))
  rail.addEventListener('pointerup', (e) => {
    if (!start) return
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y
    start = null
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
    suppress = true
    if (Math.abs(dx) > Math.abs(dy)) {
      if (e.pointerType === 'mouse') step(dx < 0 ? 1 : -1)
      return
    }
    const page = rooms[index]?.pages[0]
    if (page && dy < -22) open(page, dy < -145 ? 2 : 1)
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
      onclick: () => snap(level === 1 ? 2 : 1),
    },
    el('span'),
  )
  const close = control('글 닫기', 'close', dismiss)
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
  const position = (n) => (n === 2 ? 0.94 : 0.52)
  function snap(n, instant = false) {
    level = n
    if (n === 1) content.scrollTop = 0
    const ratio = position(n)
    panel.style.setProperty('--open', ratio)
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
    panel.style.setProperty(
      '--open',
      Math.max(0.1, Math.min(0.96, position(level) - dy / innerHeight)),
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
      (level === 1 ||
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
    if (panel.open) snap(level, true)
  })
  async function show(page, n) {
    const ticket = ++revision
    dispose?.()
    content.replaceChildren(el('h1', { class: 'sr-only' }, page.title))
    panel.setAttribute('aria-label', page.title)
    if (!panel.open) panel.showModal()
    content.scrollTop = 0
    close.focus({ preventScroll: true })
    snap(n)
    if (page.date) {
      const { renderArticle, mountArticle } = await import('./story/article.js')
      if (ticket !== revision) return
      content.insertAdjacentHTML(
        'beforeend',
        renderArticle({
          ...page,
          id: page.sourceRoom || page.room,
          image: '/assets/projects/' + (page.sourceRoom || page.room) + '.jpg',
        }),
      )
      dispose = mountArticle(content)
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
  function hide() {
    revision++
    dispose?.()
    dispose = null
    panel.close()
    content.replaceChildren()
    snap(0)
  }
  return {
    show,
    hide,
    get visible() {
      return panel.open
    },
  }
}
