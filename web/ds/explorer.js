import { StoryArticle, mountPhotos } from './story/article.js'
import { storyPhotos, storyPoster } from './story/photos.js'
import { el } from './dom.js'
import { Icon } from './icon.js'
import { Button, IconButton } from './button.js'

const phone = matchMedia('(max-width: 760px)')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const control = (name, icon, click) =>
  IconButton({ label: name, icon, variant: 'ghost', onClick: click })
const pad = (n) => String(n).padStart(2, '0')

export function OverviewButton(onClick, preview = false) {
  const button = Button({
    label: '전체 보기',
    icon: 'fit',
    onClick,
    ...(preview ? { variant: 'ghost' } : { className: 'tour-overview' }),
  })
  return {
    button,
    setOverview(active) {
      button.querySelector('.ui-button__label').textContent = active
        ? '돌아가기'
        : '전체 보기'
    },
  }
}

const hasPhotos = (page) => Boolean(page?.date && storyPhotos(page).length)

function eventMeta(page) {
  if (!page?.date) return null
  return el(
    'span',
    { class: 'tour-meta' },
    el('time', { datetime: page.date.replaceAll('.', '-') }, page.date),
    page.venue && el('span', {}, page.venue),
  )
}

// Keep native scrolling in charge of momentum. The dot follows the track
// continuously, while room selection changes only at a card midpoint.
export function RoomDeck({
  rooms,
  select,
  open,
  reset,
  reader,
  draft = false,
}) {
  let index = 0,
    dotIndex = -1,
    followingRail = false,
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
    el(
      'div',
      { class: 'tour-pager' },
      el('span', { class: 'tour-pager-title' }, '방 이동'),
      prev,
      number,
      next,
    ),
  )
  function step(direction) {
    if (rooms.length) choose((index + direction + rooms.length) % rooms.length)
  }
  function choose(i) {
    select(rooms[i].id)
  }
  function advance(i = index) {
    const page = rooms[i]?.pages[0]
    if (!page) return false
    open(page, reader && hasPhotos(page) ? 1 : 2)
    return true
  }
  function paintDots(progress) {
    const nearest = Math.round(progress)
    dots.style.setProperty('--page', reduced.matches ? nearest : progress)
    if (nearest === dotIndex) return
    dotIndex = nearest
    Array.from(dots.children).forEach((node, i) =>
      node.setAttribute('aria-current', String(i === nearest)),
    )
  }
  let scrollFrame = 0
  function cancelAlign() {
    cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
    rail.style.removeProperty('scroll-snap-type')
    goal = null
  }
  function align(instant) {
    cancelAlign()
    if (!rail.children[index] || followingRail) return
    // All cards have the same width, with symmetric padding at the ends.
    const range = rail.scrollWidth - rail.clientWidth
    const left = (range * index) / Math.max(1, rooms.length - 1)
    const jump =
      instant || reduced.matches || Math.abs(rail.scrollLeft - left) < 1
    goal = jump ? null : left
    if (jump) paintDots(index)
    if (jump || !phone.matches) {
      rail.scrollTo({ left, behavior: jump ? 'instant' : 'smooth' })
      return
    }
    // Only drive button navigation. A touch immediately returns scrolling
    // to WebKit, with its normal momentum and snap points.
    const start = performance.now(),
      from = rail.scrollLeft
    rail.style.scrollSnapType = 'none'
    function advanceRail(now) {
      const t = Math.max(0, Math.min(1, (now - start) / 260))
      // Finish on the same frame that scrollLeft rounds to the target.
      // Otherwise focus/scrollIntoView can center a button independently
      // and restoring snap on pointerdown moves it out from under the tap.
      const remaining = (left - from) * (1 - t) ** 3
      if (Math.abs(remaining) > 1) {
        rail.scrollLeft = left - remaining
        scrollFrame = requestAnimationFrame(advanceRail)
      } else {
        rail.scrollLeft = left
        scrollFrame = 0
        rail.style.removeProperty('scroll-snap-type')
        paintDots(index)
        goal = null
      }
    }
    scrollFrame = requestAnimationFrame(advanceRail)
  }
  function sync(id, instant = false) {
    index = Math.max(
      0,
      rooms.findIndex((r) => r.id === id),
    )
    number.textContent = pad(index + 1) + ' / ' + pad(rooms.length)
    Array.from(rail.children).forEach((card, i) => {
      card.inert = i !== index
    })
    align(instant)
  }
  function trackScroll() {
    const range = rail.scrollWidth - rail.clientWidth
    if (range <= 0 || rooms.length < 2) return
    const x = Math.max(0, Math.min(range, rail.scrollLeft))
    const progress = ((rooms.length - 1) * x) / range
    paintDots(progress)
    // Dot and pin clicks already selected their final destination. Ignore
    // the rooms the browser scrolls through on the way there.
    if (scrollFrame) return
    if (goal !== null) {
      if (Math.abs(x - goal) < 1) goal = null
      return
    }
    const nearest = Math.round(progress)
    if (nearest === index) return
    followingRail = true
    try {
      choose(nearest)
    } finally {
      followingRail = false
    }
  }
  rail.addEventListener('scroll', trackScroll, { passive: true })
  for (const type of ['pointerdown', 'wheel', 'touchstart'])
    rail.addEventListener(type, cancelAlign, { passive: true })
  rooms.forEach((room, i) => {
    const page = room.pages[0]
    const title = room.title || page?.title || room.label
    const preview = Boolean(reader && hasPhotos(page))
    const card = el('article', { class: 'tour-card', 'data-room': room.id })
    const action = preview ? '사진 보기' : page ? '글 읽기' : '공간으로 이동'
    const copy = el(
      'button',
      {
        type: 'button',
        class: 'tour-info',
        'aria-label': action + ' · ' + title,
        onclick: () => (page ? advance(i) : choose(i)),
      },
      el('span', { class: 'tour-handle' }),
      el('strong', {}, title),
      el(
        'span',
        { class: 'tour-description' },
        room.summary || page?.summary || '공간 둘러보기',
      ),
      eventMeta(page),
      !preview && Icon(page ? 'arrow-right' : 'fit', 'sm'),
    )
    card.append(copy)
    if (preview) {
      copy.setAttribute('aria-keyshortcuts', 'E')
      copy.title = '사진 보기 (E)'
      const thumb = el('span', { class: 'tour-thumb', 'aria-hidden': 'true' })
      copy.prepend(thumb)
      const photos = storyPhotos(page, { draft })
      thumb.append(
        el('img', {
          src: photos[0].preview,
          loading: 'lazy',
          alt: '',
          draggable: 'false',
          decoding: 'async',
        }),
        el('span', {}, '사진 ' + photos.length),
      )
      card.append(
        el(
          'div',
          { class: 'tour-actions' },
          Button({
            label: '글 읽기',
            iconEnd: 'external',
            size: 'sm',
            variant: 'ghost',
            className: 'tour-skip',
            onClick: () => open(page, 2),
          }),
        ),
      )
    }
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
  let lifting = false,
    startedAt = 0
  let start = null,
    suppress = false
  rail.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    suppress = false
    startedAt = performance.now()
    start = { x: e.clientX, y: e.clientY }
  })
  rail.addEventListener('pointermove', (e) => {
    if (!start || !e.isPrimary || !phone.matches || !reader) return
    const dy = start.y - e.clientY
    if (!lifting) {
      if (dy < 8 || dy < Math.abs(e.clientX - start.x)) return
      const page = rooms[index]?.pages[0]
      if (!hasPhotos(page)) return
      rail.setPointerCapture(e.pointerId)
      suppress = lifting = true
      open(page, 1, true, true)
    }
    reader.pull(dy)
  })
  rail.addEventListener('pointercancel', () => {
    if (lifting) reader.release(0, true)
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
      reader.release(-dy, false, performance.now() - startedAt)
      return
    }
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
    suppress = true
    if (Math.abs(dx) > Math.abs(dy)) {
      if (e.pointerType === 'mouse') step(dx < 0 ? 1 : -1)
      return
    }
    const page = rooms[index]?.pages[0]
    if (page && dy < -22) open(page, dy < -145 || !hasPhotos(page) ? 2 : 1)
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
    advance,
    destroy() {
      cancelAlign()
      observer.disconnect()
      rail.removeEventListener('scroll', trackScroll)
    },
  }
}

/** A page written in the studio, as the nodes visitors read. */
export function StoryText(page, options) {
  const poster = storyPoster(page, options)
  const photo = (src, alt) =>
    el('img', { class: 'story-photo', src, alt, loading: 'lazy' })
  return [
    el('h2', {}, page.title),
    el('p', {}, page.summary),
    poster && photo(poster, page.title + ' 포스터'),
    el('p', { class: 'story-copy' }, page.body),
    ...storyPhotos(page, options).map((m, index) =>
      photo(m.display, page.title + ' 사진 ' + (index + 1)),
    ),
    page.url &&
      el(
        'a',
        { href: page.url, target: '_blank', rel: 'noopener' },
        '원문 보기 ↗',
      ),
  ].filter(Boolean)
}

export function StoryPanel({ dismiss, insets, draft = false }) {
  const content = el('article', { id: 'detail-content', tabindex: 0 })
  const handle = el(
    'button',
    {
      class: 'reader-handle',
      type: 'button',
      'aria-label': '패널 높이 변경',
      onclick: (e) => {
        if (e.detail && performance.now() < suppressHandleUntil) return
        if (hasPhotos(currentPage)) snap(level === 1 ? 2 : 1)
        else dismiss()
      },
    },
    el('span'),
  )
  const close = control('글 닫기', 'close', dismiss)
  const summary = el('div', { class: 'reader-summary' })
  const photos = el('div', { class: 'reader-photos' })
  const photoNav = el(
    'div',
    { class: 'reader-photo-nav' },
    control('이전 사진', 'arrow-left', () => gallery?.step(-1)),
    control('다음 사진', 'arrow-right', () => gallery?.step(1)),
  )
  const more = el(
    'button',
    {
      type: 'button',
      class: 'reader-more',
      'aria-keyshortcuts': 'E',
      onclick: () => snap(2),
    },
    '글 읽기',
    Icon('arrow-right', 'sm'),
  )
  const intro = el(
    'div',
    { class: 'reader-intro' },
    summary,
    photos,
    el('div', { class: 'reader-footer' }, photoNav, more),
  )
  const panel = el(
    'dialog',
    { id: 'detail' },
    el('div', { class: 'reader-head' }, handle, close),
    content,
  )
  document.body.append(panel)
  let suppressHandleUntil = 0,
    visitedPhotos = false,
    animation,
    level = 0,
    dispose,
    gesture
  // Keep the selected card itself. A slot of identical size holds the
  // scroll-snap position while that node belongs to the modal top layer.
  let card, slot, opening, closing, gallery, restoreFocus, currentPage
  function dock() {
    if (!slot) return
    const button = card.querySelector('.tour-info')
    button.setAttribute('aria-label', button.dataset.action)
    if (button.hasAttribute('aria-keyshortcuts')) button.title = '사진 보기 (E)'
    delete button.dataset.action
    const actions = card.querySelector('.tour-actions')
    if (actions) actions.inert = false
    slot.replaceWith(card)
    card = slot = dockRect = null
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
          el('span', { class: 'tour-description' }, page.summary),
          eventMeta(page),
        ),
      )
      return
    }
    const button = card.querySelector('.tour-info')
    button.dataset.action = button.getAttribute('aria-label')
    button.removeAttribute('title')
    const actions = card.querySelector('.tour-actions')
    if (actions) actions.inert = true
    button.setAttribute('aria-label', '글 읽기 · ' + page.title)
    const rect = card.getBoundingClientRect()
    slot = el('div', { class: 'tour-card', 'aria-hidden': 'true' })
    slot.dataset.room = page.room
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
  // The same physical top edge drives the card, photo strip and article.
  // Cache the anchor during the drag so each move only writes styles.
  let dockRect,
    amount = 0,
    settling = 0
  function base() {
    return dockRect ? 1 - dockRect.top / innerHeight : 0.12
  }
  function place(value) {
    const mid = position(1)
    amount = Math.max(base(), Math.min(position(2), value))
    const progress = Math.min(
      1,
      (amount - base()) / Math.max(0.01, mid - base()),
    )
    const story = Math.max(0, (amount - mid) / (position(2) - mid))
    panel.style.setProperty('--open', amount)
    panel.style.setProperty('--lift', progress)
    panel.style.setProperty('--story', story)
  }
  function measure() {
    dockRect = slot?.getBoundingClientRect()
    panel.style.setProperty('--dock-x', (dockRect?.left ?? 0) + 'px')
    panel.style.setProperty(
      '--dock-y',
      (dockRect ? innerHeight - dockRect.bottom : 0) + 'px',
    )
    panel.style.setProperty('--mid-height', position(1) * innerHeight + 'px')
  }
  function settle(target, instant = false, done) {
    cancelAnimationFrame(settling)
    const from = amount
    if (
      !phone.matches ||
      instant ||
      reduced.matches ||
      Math.abs(from - target) < 0.001
    ) {
      place(target)
      done?.()
      return
    }
    const start = performance.now()
    const duration =
      parseFloat(
        getComputedStyle(panel).getPropertyValue('--duration-reader'),
      ) || 0
    function frame(now) {
      const t = duration
        ? Math.min(1, Math.max(0, (now - start) / duration))
        : 1
      place(target + (from - target) * (1 - t) ** 3)
      if (t < 1) settling = requestAnimationFrame(frame)
      else done?.()
    }
    settling = requestAnimationFrame(frame)
  }
  function pull(dy) {
    place(base() + dy / innerHeight)
  }
  // A short deliberate flick advances one stop. A slow nudge springs back.
  function committed(distance, elapsed, span) {
    const travel = Math.abs(distance)
    return (
      travel >= 24 &&
      (travel >= Math.min(96, span * innerHeight * 0.24) ||
        travel / Math.max(1, elapsed) >= 0.55)
    )
  }
  function release(dy, cancel = false, elapsed = 0) {
    panel.classList.remove('dragging')
    if (cancel || dy <= 0 || !committed(dy, elapsed, position(1) - base()))
      dismiss()
    else
      snap(
        !hasPhotos(currentPage) || amount > (position(1) + position(2)) / 2
          ? 2
          : 1,
      )
  }
  function syncBody() {
    for (const node of content.children)
      if (node !== intro) node.inert = level === 1
  }
  // Animate the dialog's visual bounds without reflowing the 3D scene.
  function morph(from, to, reverse = false) {
    animation?.cancel()
    if (reduced.matches || !from?.width || !to.width) return
    const style = getComputedStyle(panel)
    animation = panel.animate(
      [
        {
          transform: `translate(${from.left - to.left}px,${from.top - to.top}px)`,
          clipPath: `inset(0 ${Math.max(0, to.width - from.width)}px ${Math.max(0, to.height - from.height)}px 0 round var(--radius-2xl))`,
          opacity: from.height > to.height ? 0.3 : 1,
        },
        {
          transform: 'translate(0,0)',
          clipPath: 'inset(0 round 0px)',
          opacity: 1,
        },
      ],
      {
        duration: parseFloat(style.getPropertyValue('--duration-reader')),
        easing: style.getPropertyValue('--ease-out').trim(),
        direction: reverse ? 'reverse' : 'normal',
        fill: reverse ? 'forwards' : 'none',
      },
    )
    return animation
  }
  function snap(n, instant = false) {
    const desktop = !phone.matches
    const previous = level
    const source = previous ? panel : n === 1 && slot?.closest('.tour-deck')
    const from =
      desktop && !instant && previous !== n && source
        ? source.getBoundingClientRect()
        : null
    animation?.cancel()
    if (n === 1) visitedPhotos = true
    level = n
    if (previous !== n || n === 1) content.scrollTop = 0
    const ratio = position(n)
    if (instant) measure()
    settle(ratio, instant)
    more.hidden = desktop && n === 2
    more.inert = n === 2
    syncBody()
    panel.dataset.level = n
    close.setAttribute('aria-label', n === 1 ? '사진 닫기' : '글 닫기')
    panel.classList.toggle('direct', desktop && !visitedPhotos && n === 2)
    if (desktop && n === 1) {
      const box = panel.getBoundingClientRect()
      insets(
        0,
        Math.min(0.72, (innerHeight - box.top) / innerHeight),
        instant,
        true,
      )
    } else if (desktop) insets(panel.offsetWidth / innerWidth, 0, instant)
    else insets(0, n === 1 ? ratio : 0.16, instant, n === 1)
    if (from) morph(from, panel.getBoundingClientRect())
    if (desktop && !instant) close.focus({ preventScroll: true })
    if (n === 2) dispose?.startMedia()
  }
  function begin(y, x, top = content.scrollTop) {
    if (!closing) gesture = { x, y, top, time: performance.now() }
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
      cancelAnimationFrame(settling)
      gesture.from = amount
      gesture.moving = true
      panel.classList.add('dragging')
    }
    place(gesture.from - dy / innerHeight)
    return true
  }
  function end(y, cancel = false) {
    const drag = gesture
    gesture = null
    if (!drag?.moving) return
    panel.classList.remove('dragging')
    const dy = drag.y - y
    const span =
      level === 1 && dy < 0 ? position(1) - base() : position(2) - position(1)
    if (cancel || !committed(dy, performance.now() - drag.time, span))
      return snap(level)
    if (
      dy < 0 &&
      (!hasPhotos(currentPage) ||
        level === 1 ||
        amount < (base() + position(1)) / 2)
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
      // Suppress only the synthesized tap following a drag.
      suppressHandleUntil = performance.now() + 350
    }
    end(e.clientY)
  }
  handle.onpointercancel = (e) => end(e.clientY, true)
  content.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length > 1) return end(0, true)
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
  panel.onkeydown = (e) => {
    if (
      closing ||
      e.defaultPrevented ||
      e.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.shiftKey ||
      level !== 1 ||
      e.target.isContentEditable ||
      e.target.closest('input, textarea, select')
    )
      return
    if (e.code === 'KeyE' && !e.repeat) snap(2)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      gallery?.step(e.key === 'ArrowLeft' ? -1 : 1)
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  panel.oncancel = (e) => {
    e.preventDefault()
    if (level === 2 && visitedPhotos) snap(1)
    else dismiss()
  }
  panel.onclick = (e) => {
    const box = panel.getBoundingClientRect()
    if (
      e.target === panel &&
      (e.clientX < box.left ||
        e.clientY < box.top ||
        e.clientX > box.right ||
        e.clientY > box.bottom)
    )
      dismiss()
  }
  window.addEventListener('resize', () => {
    if (panel.open && !closing && !panel.classList.contains('dragging')) {
      snap(level, true)
    }
  })
  async function show(page, n, dragging = false) {
    if (closing) finishClose()
    cancelAnimationFrame(opening)
    level = 0
    visitedPhotos = false
    restoreFocus = document.activeElement
    gallery?.()
    gallery = null
    photos.replaceChildren()
    dispose?.()
    dispose = null
    content.replaceChildren(el('h1', { class: 'sr-only' }, page.title))
    panel.setAttribute('aria-label', page.title)
    const first = !panel.open
    panel.classList.remove('direct')
    panel.dataset.level = n
    panel.classList.toggle('has-photos', hasPhotos(page))
    currentPage = page
    if (hasPhotos(page)) lift(page)
    else dock()
    if (!hasPhotos(page)) n = 2
    content.prepend(intro)
    cancelAnimationFrame(settling)
    measure()
    panel.classList.toggle('dragging', dragging)
    if (first && phone.matches && slot) pull(0)
    else place(position(n))
    if (first) panel.showModal()
    content.scrollTop = 0
    if (phone.matches) content.focus({ preventScroll: true })
    else close.focus({ preventScroll: true })
    if (dragging) {
      visitedPhotos = true
      close.setAttribute('aria-label', '사진 닫기')
      level = 1
      panel.dataset.level = '1'
      more.hidden = false
      more.inert = false
    } else if (first && phone.matches && slot && !reduced.matches) {
      panel.getBoundingClientRect()
      opening = requestAnimationFrame(() => snap(n))
    } else snap(n)
    if (page.date) {
      if (hasPhotos(page))
        gallery = mountPhotos(photos, page, photoNav, { draft })
      dispose = StoryArticle(content, page, { draft })
      syncBody()
      if (level === 2) dispose.startMedia()
    } else {
      content.append(...StoryText(page, { draft }))
    }
  }
  function finishClose() {
    cancelAnimationFrame(settling)
    if (typeof closing === 'number') clearTimeout(closing)
    animation?.cancel()
    animation = null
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
    cancelAnimationFrame(opening)
    gesture = null
    panel.classList.remove('dragging')
    insets(0, 0, false)
    const collapse = !phone.matches && level === 1 && slot && !reduced.matches
    level = 0
    if (collapse) {
      const end = slot.closest('.tour-deck').getBoundingClientRect()
      const anim = morph(end, panel.getBoundingClientRect(), true)
      if (anim) {
        closing = setTimeout(finishClose, anim.effect.getTiming().duration + 20)
        return
      }
    }
    if (!phone.matches || reduced.matches || !slot) return finishClose()
    panel.dataset.level = '0'
    content.scrollTop = 0
    closing = true
    settle(base(), false, finishClose)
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
