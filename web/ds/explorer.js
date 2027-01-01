import { splitBrief, eventBrief } from './story/records.js'
import { mountContents } from './story/contents.js'
import { InstagramText } from './story/instagram.js'
import { originalOf } from '../room-stories.js'
import { visitorMobileQuery } from '../exploration.js'
import { StoryArticle, mountPhotos } from './story/article.js'
import { storyCover, storyPhotos, storyPoster } from './story/photos.js'
import { el } from './dom.js'
import { Icon } from './icon.js'
import { Button, IconButton } from './button.js'

const phone = matchMedia(visitorMobileQuery)
const hasPhotos = (page) => Boolean(page && storyPhotos(page).length)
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

function eventMeta(page) {
  const date = page?.date?.trim()
  const venue = page?.venue?.trim()
  if (!date && !venue) return null
  return el(
    'span',
    { class: 'tour-meta' },
    date && el('time', { datetime: date.replaceAll('.', '-') }, date),
    venue && el('span', {}, venue),
  )
}

// Both stops use the same travel, easing and frame clock as the camera.
const roomThreshold = 35
function glideRoom(distance, paint, done) {
  const start = performance.now()
  let frame
  function tick(now) {
    const t = Math.max(0, Math.min(1, (now - start) / 280))
    const remaining = (1 - t) ** 3
    if (remaining * Math.abs(distance) < 1) {
      paint(1)
      done()
    } else {
      paint(1 - remaining)
      frame = requestAnimationFrame(tick)
    }
  }
  frame = requestAnimationFrame(tick)
  return () => cancelAnimationFrame(frame)
}

export function RoomDeck({
  rooms,
  select,
  open,
  reader,
  followRoom,
  draft = false,
}) {
  let index = 0,
    dotIndex = -1,
    followingRail = false,
    goal = null
  const rail = el('div', { class: 'tour-rail' })
  if (reader) rail.classList.add('tour-rail--swipe')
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
    return openPage(rooms[i]?.pages[0])
  }
  function openPage(page) {
    if (!page) return false
    open(page, reader && phone.matches && hasPhotos(page) ? 1 : 2)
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
  // The native rail ends at the first and last cards. Show the opposite
  // card beside it during a wrap, without changing its scroll range.
  let edge, stopGlide
  function removeEdge() {
    rail.style.removeProperty('transform')
    edge.node.remove()
    edge = null
  }
  function pullEdge(from, dx, step) {
    const last = rooms.length - 1
    const wrap =
      last > 0 && ((from === 0 && dx > 0) || (from === last && dx < 0))
    if (!wrap) {
      if (edge) removeEdge()
      return false
    }
    if (!edge) {
      rail.scrollLeft = from * step
      trackScroll()
      const to = from === 0 ? last : 0
      const node = rail.children[to].cloneNode(true)
      node.inert = true
      node.classList.add('tour-edge')
      deck.append(node)
      edge = { from, to, node, offset: Math.sign(dx) * step }
    }
    moveEdge(Math.min(1, Math.abs(dx) / step))
    return true
  }
  function moveEdge(t) {
    const { from, to, offset, node } = edge
    edge.progress = t
    rail.style.transform = 'translateX(' + offset * t + 'px)'
    node.style.transform = 'translateX(' + offset * (t - 1) + 'px)'
    paintDots(t < 0.5 ? from : to)
    followRoom?.(rooms[from].id, rooms[to].id, t)
  }
  function settleEdge(commit) {
    const { offset, progress, to } = edge
    const delta = Number(commit) - progress
    const finish = () => {
      stopGlide = null
      moveEdge(Number(commit))
      if (commit) select(rooms[to].id, { instant: true })
      removeEdge()
      rail.style.removeProperty('scroll-snap-type')
    }
    const stop = glideRoom(
      delta * offset,
      (t) => moveEdge(progress + delta * t),
      finish,
    )
    stopGlide = () => {
      stop()
      finish()
    }
  }
  function cancelAlign() {
    stopGlide?.()
    stopGlide = null
    rail.style.removeProperty('scroll-snap-type')
    goal = null
  }
  function align(instant) {
    if (!rail.children[index] || followingRail) return
    stopGlide?.()
    stopGlide = null
    // All cards have the same width, with symmetric padding at the ends.
    const range = rail.scrollWidth - rail.clientWidth
    const left = (range * index) / Math.max(1, rooms.length - 1)
    const jump =
      instant || reduced.matches || Math.abs(rail.scrollLeft - left) < 1
    goal = jump ? null : left
    if (jump) paintDots(index)
    if (jump || !phone.matches) {
      rail.scrollTo({ left, behavior: jump ? 'instant' : 'smooth' })
      rail.style.removeProperty('scroll-snap-type')
      return
    }
    const from = rail.scrollLeft
    const step = range / (rooms.length - 1)
    const adjacent = Math.abs(left - from) <= step + 1
    rail.style.scrollSnapType = 'none'
    const paint = (t) => {
      rail.scrollLeft = from + (left - from) * t
      const progress = t === 1 ? index : rail.scrollLeft / step
      paintDots(progress)
      if (adjacent) followTrack(progress)
    }
    paint(0)
    stopGlide = glideRoom(left - from, paint, cancelAlign)
  }
  function followTrack(progress) {
    if (!followRoom || !phone.matches || reader?.visible || rooms.length < 2)
      return
    const p = Math.max(0, Math.min(rooms.length - 1, progress))
    const i = Math.min(Math.floor(p), rooms.length - 2)
    followRoom(rooms[i].id, rooms[i + 1].id, p - i)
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
    align(instant || reader?.visible || !!edge)
  }
  function trackScroll() {
    if (edge) return
    const range = rail.scrollWidth - rail.clientWidth
    if (range <= 0 || rooms.length < 2) return
    const x = Math.max(0, Math.min(range, rail.scrollLeft))
    const progress = ((rooms.length - 1) * x) / range
    paintDots(progress)
    // Dot and pin clicks already selected their final destination. Ignore
    // the rooms the browser scrolls through on the way there.
    if (stopGlide) return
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
    const preview = reader && hasPhotos(page)
    const card = el('article', {
      class: 'tour-card',
      'data-room': room.id,
      'data-story': page?.id ?? '',
    })
    const action = preview ? '사진 보기' : page ? '글 읽기' : '공간으로 이동'
    const copy = el(
      'button',
      {
        type: 'button',
        class: 'tour-info',
        'aria-label': action + ' · ' + title,
        onclick: () => (page ? advance(i) : choose(i)),
      },
      page && el('span', { class: 'tour-handle' }),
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
    }
    for (const item of room.pages.slice(1))
      card.append(
        el(
          'button',
          { type: 'button', class: 'tour-more', onclick: () => openPage(item) },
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
  // Native scroll snapping can undo a deliberate short swipe. For the
  // visitor deck, follow one pointer and commit at most one adjacent room.
  // Wheel/trackpad scrolling and the Studio deck keep native scrolling.
  let start = null,
    suppress = false
  rail.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || e.button !== 0) return
    suppress = false
    const mobileReader = reader && phone.matches
    if (!mobileReader && e.pointerType !== 'mouse') return
    start = {
      mobileReader,
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      time: performance.now(),
      left: rail.scrollLeft,
      index,
    }
  })
  rail.addEventListener('pointermove', (e) => {
    if (!start?.mobileReader || start.id !== e.pointerId) return
    const dx = e.clientX - start.x
    const dy = start.y - e.clientY
    if (!start.axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
      suppress = true
      const horizontal = Math.abs(dx) > Math.abs(dy)
      if (!horizontal && (dy <= 0 || !hasPhotos(rooms[index]?.pages[0]))) {
        start = null
        return
      }
      rail.setPointerCapture(e.pointerId)
      start.axis = horizontal ? 'x' : 'y'
      if (horizontal) rail.style.scrollSnapType = 'none'
      else open(rooms[index].pages[0], 1, true, true)
    }
    if (start.axis === 'x') {
      if (reduced.matches) return
      const step =
        (rail.scrollWidth - rail.clientWidth) / Math.max(1, rooms.length - 1)
      if (step && pullEdge(start.index, dx, step)) return
      rail.scrollLeft = start.left - Math.max(-step, Math.min(step, dx))
      trackScroll()
      if (step) followTrack(rail.scrollLeft / step)
    } else reader.pull(dy)
  })
  function finishDrag(e) {
    // A touch starts with implicit capture on the tapped child. Handing
    // capture to the rail also emits a bubbling loss from that child.
    if (e.type === 'lostpointercapture' && e.target !== rail) return
    if (!start || start.id !== e.pointerId) return
    const drag = start
    start = null
    const cancel = e.type !== 'pointerup'
    const dx = e.clientX - drag.x
    if (!drag.mobileReader) {
      // Studio uses native touch scrolling and discrete mouse swipes.
      const dy = e.clientY - drag.y
      if (cancel || Math.max(Math.abs(dx), Math.abs(dy)) < 12) return
      suppress = true
      if (Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1)
      return
    }
    if (!drag.axis) return
    const elapsed = performance.now() - drag.time
    if (drag.axis === 'y') {
      reader.release(drag.y - e.clientY, cancel, elapsed)
      return
    }
    const moved = !cancel && Math.abs(dx) >= roomThreshold
    if (edge) return settleEdge(moved && dx * edge.offset > 0)
    const target = drag.index + (moved ? -Math.sign(dx) : 0)
    if (!rooms.length) return
    const next = (target + rooms.length) % rooms.length
    if (next === index) align(false)
    else choose(next)
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    rail.addEventListener(type, finishDrag)
  rail.addEventListener(
    'click',
    (e) => {
      if (suppress && e.detail) {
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
  if (page.emptyRoom)
    return [
      el(
        'div',
        { class: 'story-empty-room' },
        el('span', {}, '공간 소개'),
        el('h2', {}, page.title),
        page.summary && el('p', {}, page.summary),
        page.body && el('p', { class: 'story-copy' }, page.body),
      ),
    ]
  const posts = InstagramText(page, options)
  if (posts) return posts
  const poster = storyPoster(page, options)
  const cover = page.article?.cover && storyCover(page, options)
  const photos = storyPhotos(page, options).filter((m) => m.display !== cover)
  const photo = (src, alt) =>
    el('img', { class: 'story-photo', src, alt, loading: 'lazy' })
  return [
    el(
      'figure',
      { class: 'article-hero' },
      cover &&
        el('img', {
          class: 'article-cover',
          src: cover,
          alt: page.title + ' 대표 이미지',
        }),
      el(
        'figcaption',
        { class: 'poster-caption' },
        el('strong', {}, page.title),
      ),
    ),
    el(
      'div',
      { class: 'detail-body' },
      (page.summary || page.body) &&
        el(
          'section',
          { id: 'project-intro' },
          page.summary && el('p', {}, page.summary),
          page.body && el('p', { class: 'story-copy' }, page.body),
        ),
      (poster || photos.length > 0) &&
        el(
          'section',
          { id: 'project-media' },
          el('h2', {}, '사진'),
          poster && photo(poster, page.title + ' 포스터'),
          photos.map((m, i) =>
            photo(m.display, page.title + ' 사진 ' + (i + 1)),
          ),
        ),
      page.url &&
        el(
          'section',
          { id: 'project-sources', class: 'source-list' },
          el('h2', {}, '출처'),
          el(
            'a',
            { href: page.url, target: '_blank', rel: 'noopener' },
            '원문 보기 ↗',
          ),
        ),
    ),
  ]
}

export function StoryReader(root, record, options) {
  if (record.article?.record) return StoryArticle(root, record, options)
  const brief = splitBrief(record)
  const { page } = brief
  let dispose
  if (originalOf(page.id)) dispose = StoryArticle(root, page, options)
  else {
    root.append(...StoryText(page, options))
    dispose = mountContents(root)
  }
  if (brief.purpose)
    root.querySelector('#project-intro')?.prepend(eventBrief(brief))
  return dispose
}

export function StoryPanel({
  dismiss,
  insets,
  adjacentPage,
  openPreview,
  followRoom,
  draft = false,
}) {
  const content = el('article', { id: 'detail-content', tabindex: 0 })
  const handle = el(
    'button',
    {
      class: 'reader-handle',
      type: 'button',
      'aria-label': '패널 높이 변경',
      onclick: (e) => {
        if (e.detail && performance.now() < suppressHandleUntil) return
        if (hasPreview) snap(level === 1 ? 2 : 1)
        else dismiss()
      },
    },
    el('span'),
  )
  const close = control('글 닫기', 'close', dismiss)
  const back = Button({
    label: '목록으로',
    icon: 'arrow-left',
    variant: 'ghost',
    className: 'reader-back',
    onClick: dismiss,
  })
  const summary = el('div', { class: 'reader-summary' })
  const photos = el('div', { class: 'reader-photos' })
  const intro = el('div', { class: 'reader-intro' }, summary, photos)
  const head = el('div', { class: 'reader-head' }, back, handle, close)
  const panel = el('dialog', { id: 'detail' }, head, content)
  document.body.append(panel)
  let suppressHandleUntil = 0,
    visitedPhotos = false,
    level = 0,
    dispose,
    gesture,
    hasPreview = false
  // Keep the selected card itself. A slot of identical size holds the
  // scroll-snap position while that node belongs to the modal top layer.
  let card, slot, closing, gallery, restoreFocus
  function dock() {
    if (!slot) return
    const button = card.querySelector('.tour-info')
    button.setAttribute('aria-label', button.dataset.action)
    if (button.hasAttribute('aria-keyshortcuts')) button.title = '사진 보기 (E)'
    delete button.dataset.action
    // Another room may have become active while this sheet was settling.
    card.inert = slot.inert
    slot.replaceWith(card)
    card = slot = null
  }
  function deckCard(page) {
    return Array.from(
      document.querySelectorAll('.tour-rail > .tour-card'),
    ).find(
      (node) =>
        node.dataset.room === page.room && node.dataset.story === page.id,
    )
  }
  function noPhotos(page) {
    return el(
      'p',
      { class: 'reader-no-photos' },
      page.emptyRoom
        ? '아직 등록된 행사가 없습니다.'
        : '아직 등록된 사진이 없습니다.',
    )
  }
  function lift(page) {
    dock()
    summary.replaceChildren()
    delete panel.dataset.previous
    delete panel.dataset.next
    card = deckCard(page)
    if (card?.inert) card = null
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
    if (panel.open) restoreFocus = button
    button.dataset.action = button.getAttribute('aria-label')
    button.removeAttribute('title')
    button.setAttribute('aria-label', '상세 보기 · ' + page.title)
    const rect = card.getBoundingClientRect()
    slot = el('div', { class: 'tour-card', 'aria-hidden': 'true' })
    slot.dataset.room = page.room
    slot.style.height = rect.height ? rect.height + 'px' : ''
    if (card.previousElementSibling) panel.dataset.previous = ''
    if (card.nextElementSibling) panel.dataset.next = ''
    card.replaceWith(slot)
    summary.append(card)
  }
  summary.addEventListener(
    'click',
    (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (!e.detail || performance.now() >= suppressHandleUntil) snap(2)
    },
    true,
  )
  // The card floats over the map at both lower stops. Only the article
  // reaches the screen edges. The top edge always follows the finger.
  let amount = 0,
    settling = 0,
    base = 0,
    mid = 0
  const position = (n) => (n === 2 ? 1 : mid)
  // Keep the original slide in its scrolling track so a touch starting
  // on the image keeps its target even when the sheet reverses direction.
  let transfer = null,
    origin,
    directCover = false,
    undoCover = null
  function returnImage() {
    if (!transfer) return
    transfer.remove()
    origin.style.visibility = ''
    panel.classList.remove('transferring')
    transfer = null
  }
  function resetPhoto() {
    returnImage()
    origin = undefined
    directCover = false
    undoCover?.()
    undoCover = null
  }
  function sharePhoto(progress) {
    if (!phone.matches || !gallery || !hasPreview) return
    // Both directions use the same slide and the same geometry. Do not
    // undo a selection while a finger can still reverse a downward pull.
    if (closing) return
    if (progress === 0) {
      if (level !== 2) resetPhoto()
      else returnImage()
      return
    }
    if (!visitedPhotos && !gesture?.moving && !transfer) return
    if (!transfer && (progress < 1 || origin === undefined)) {
      const hero = content.querySelector('.article-cover')
      if (!hero) return
      if (origin === undefined)
        origin = gallery.anchor(directCover ? hero.src : undefined)
      const image = origin
      if (!image) return
      const button = image.parentElement
      const strip = button.parentElement
      const from = button.getBoundingClientRect()
      const bounds = strip.getBoundingClientRect()
      if (!from.width) return
      if (!undoCover && !directCover) {
        // Only the current reading session changes. A direct URL and Studio
        // keep the original cover. Keep uploaded photos available exactly once.
        const original = hero.cloneNode()
        const match = Array.from(content.querySelectorAll('.story-photo')).find(
          (n) => n.src === image.src,
        )
        const saved = match?.cloneNode()
        function assign(node, src, alt, width, height) {
          node.src = src
          node.alt = alt
          if (width && height) {
            node.width = width
            node.height = height
          }
          const link = node.closest('a')
          if (link) {
            link.href = src
            link.setAttribute('aria-label', alt + ' 새 창에서 크게 보기')
          } else
            node
              .closest('button')
              ?.setAttribute('aria-label', alt + ' 크게 보기')
        }
        const restore = (node, snapshot) =>
          assign(
            node,
            snapshot.src,
            snapshot.alt,
            snapshot.getAttribute('width'),
            snapshot.getAttribute('height'),
          )
        if (match)
          assign(
            match,
            hero.src,
            hero.alt,
            hero.naturalWidth,
            hero.naturalHeight,
          )
        assign(hero, image.src, image.alt)
        undoCover = () => {
          restore(hero, original)
          if (match) restore(match, saved)
        }
      }
      if (
        progress < 1 &&
        image.complete &&
        image.naturalWidth &&
        !reduced.matches
      ) {
        transfer = image.cloneNode()
        transfer.loading = 'eager'
        transfer.setAttribute('aria-hidden', 'true')
        image.style.visibility = 'hidden'
        for (const [key, n] of Object.entries({
          x: from.left - bounds.left,
          w: from.width,
          h: from.height,
        }))
          transfer.style.setProperty('--from-' + key, n + 'px')
        transfer.className = 'reader-transfer'
        panel.classList.add('transferring')
        panel.append(transfer)
      }
    }
    if (progress === 1) returnImage()
  }
  function place(value) {
    amount = Math.max(base, Math.min(position(2), value))
    const lift = Math.min(1, (amount - base) / Math.max(0.01, mid - base))
    const story = Math.max(0, (amount - mid) / (position(2) - mid))
    sharePhoto(story)
    panel.style.setProperty('--open', amount)
    panel.style.setProperty('--lift', lift)
    panel.style.setProperty('--story', story)
  }
  function measure() {
    if (!phone.matches) return
    const dock = slot?.getBoundingClientRect()
    // Resolve device safe area once on open / resize, never while dragging.
    const gap = dock?.height ? innerHeight - dock.bottom : 14
    base = Math.min(0.62, ((dock?.height || 128) + gap) / innerHeight)
    // The preview adds a 16px position indicator below the 154px photo strip.
    mid = Math.min(0.76, Math.max(base + 0.08, (281 + gap + 6) / innerHeight))
    panel.style.setProperty('--dock-y', gap + 'px')
    panel.style.setProperty('--mid-height', mid * innerHeight - gap - 6 + 'px')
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
    // CSS minification may express the same time in seconds.
    const time = getComputedStyle(panel)
      .getPropertyValue(
        target === 1 || from > mid ? '--duration-photo' : '--duration-reader',
      )
      .trim()
    // A nearly completed pull needs only a short landing after release.
    const remaining = Math.min(1, Math.abs(target - from) / (1 - mid))
    const duration =
      (parseFloat(time) || 0) *
      (time.endsWith('ms') ? 1 : 1000) *
      (from > mid && from < 1 ? Math.sqrt(remaining) : 1)
    // A tap plays one reversible timeline. A finger release already has
    // momentum, so it decelerates over just the remaining distance.
    const fullPhotoStep =
      (from === mid && target === 1) || (from === 1 && target === mid)
    function frame(now) {
      const t = duration
        ? Math.min(1, Math.max(0, (now - start) / duration))
        : 1
      const progress = fullPhotoStep ? t * t * (3 - 2 * t) : 1 - (1 - t) ** 3
      place(t === 1 ? target : from + (target - from) * progress)
      if (t < 1) settling = requestAnimationFrame(frame)
      else done?.()
    }
    settling = requestAnimationFrame(frame)
  }
  function pull(dy) {
    place(Math.min(mid, base + dy / innerHeight))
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
    if (cancel || dy <= 0 || !committed(dy, elapsed, position(1) - base))
      dismiss()
    else snap(1)
  }
  function syncBody() {
    intro.inert = level !== 1
    for (const node of content.children)
      if (node !== intro) node.inert = level === 1
  }
  function snap(n, instant = false) {
    clearSlide()
    const desktop = !phone.matches
    if (desktop) resetPhoto()
    if (desktop || !hasPreview) n = 2
    if (n === 1) visitedPhotos = true
    if (level !== n || n === 1) content.scrollTop = 0
    level = n
    if (instant) measure()
    settle(position(n), instant)
    syncBody()
    // A button on the previous stop may have become inert, leaving Escape
    // addressed to the document instead of this sheet.
    if (
      !desktop &&
      (!panel.contains(document.activeElement) ||
        document.activeElement.closest('[inert]'))
    )
      content.focus({ preventScroll: true })
    panel.dataset.level = n
    const label = n === 1 ? '사진 닫기' : '글 닫기'
    close.setAttribute('aria-label', label)
    close.title = label
    handle.setAttribute(
      'aria-label',
      n === 1 ? '상세 보기' : hasPreview ? '사진으로 돌아가기' : '글 닫기',
    )
    if (desktop) insets(panel.offsetWidth / innerWidth, 0, instant)
    else insets(0, n === 1 ? mid : 0.16, instant, n === 1)
    if (n === 2) dispose?.startMedia?.()
  }
  function begin(y, x, top = content.scrollTop) {
    if (landing) clearSlide()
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
    const minimum = level === 2 && hasPreview ? mid : base
    place(Math.max(minimum, gesture.from - dy / innerHeight))
    return true
  }
  function end(y, cancel = false) {
    const drag = gesture
    gesture = null
    if (!drag?.moving) return
    panel.classList.remove('dragging')
    const dy = drag.y - y
    const span =
      level === 1 && dy < 0 ? position(1) - base : position(2) - position(1)
    if (cancel || !committed(dy, performance.now() - drag.time, span))
      return snap(level)
    if (dy < 0 && (!hasPreview || level === 1)) dismiss()
    else snap(dy > 0 ? 2 : 1)
  }
  // The dialog is the moving card. Put the other card in its top layer,
  // outside its rounded edge, so a single transform keeps the gutter fixed.
  let neighbor, landing
  function clearSlide() {
    landing?.()
    landing = null
    panel.style.removeProperty('transform')
    neighbor?.dispose?.()
    neighbor?.node?.remove()
    neighbor = null
  }
  function beside(preview, direction) {
    const node = el(
      'div',
      { class: 'reader-neighbor', inert: true },
      head.cloneNode(true),
      preview,
    )
    node.style.setProperty('--side', direction)
    panel.append(node)
    return node
  }
  const translate = (x) => 'translateX(' + x + 'px)'
  function slideTo(dx) {
    const direction = dx < 0 ? 1 : -1
    if (neighbor?.direction !== direction) {
      clearSlide()
      const page = adjacentPage?.(direction)
      if (!page) return
      if (reduced.matches) {
        neighbor = { direction, page }
        return
      }
      const copy = deckCard(page)?.cloneNode(true)
      if (!copy) return
      const title = el('div', { class: 'reader-summary' }, copy)
      const media = el('div', { class: 'reader-photos' })
      const node = beside(
        el('div', { class: 'reader-intro' }, title, media),
        direction,
      )
      const offset =
        node.getBoundingClientRect().left - panel.getBoundingClientRect().left
      neighbor = { direction, page, node, offset, from: card?.dataset.room }
      if (hasPhotos(page))
        neighbor.dispose = mountPhotos(media, page, { draft })
      else title.append(noPhotos(page))
    }
    if (!neighbor.node) return
    neighbor.x = -direction * Math.min(Math.abs(dx), Math.abs(neighbor.offset))
    panel.style.transform = translate(neighbor.x)
    followRoom?.(
      neighbor.from,
      neighbor.page.room,
      -neighbor.x / neighbor.offset,
    )
  }
  function landSlide(commit) {
    if (!neighbor) return
    const { page, direction, offset, x, node, from } = neighbor
    if (!node || reduced.matches) {
      clearSlide()
      if (commit) openPreview(page)
      return
    }
    // On release, make the destination the live card without changing
    // either card's screen position. Keep the old photo scroll until it exits.
    if (commit) {
      const outgoing = intro.cloneNode(true)
      const scroll = photos.querySelector('.reader-strip')?.scrollLeft
      openPreview(page)
      neighbor = { node: beside(outgoing, -direction) }
      if (scroll) outgoing.querySelector('.reader-strip').scrollLeft = scroll
    }
    const start = commit ? x + offset : x
    const paint = (t) => {
      const shift = start * (1 - t)
      panel.style.transform = translate(shift)
      followRoom?.(from, page.room, (commit ? 1 : 0) - shift / offset)
    }
    paint(0)
    const stop = glideRoom(start, paint, clearSlide)
    landing = () => {
      stop()
      paint(1)
    }
  }

  // Title and handle change rooms. Only the photo strip consumes
  // horizontal gestures as media navigation, using native scrolling.
  for (const node of [handle, summary]) {
    node.onpointerdown = (e) => {
      if (!e.isPrimary || e.button !== 0) return
      suppressHandleUntil = 0
      begin(e.clientY, e.clientX, 0)
      if (gesture) {
        gesture.canChangeRoom = level === 1
        node.setPointerCapture(e.pointerId)
      }
    }
    node.onpointermove = (e) => {
      if (!gesture || !e.isPrimary) return
      const dx = e.clientX - gesture.x
      if (
        gesture.canChangeRoom &&
        !gesture.moving &&
        Math.abs(dx) > Math.max(8, Math.abs(e.clientY - gesture.y))
      )
        gesture.horizontal = true
      if (gesture.horizontal) slideTo(dx)
      else move(e.clientY, e.clientX)
    }
    node.onpointerup = (e) => {
      if (!gesture || !e.isPrimary) return
      if (gesture.moving || gesture.horizontal)
        suppressHandleUntil = performance.now() + 350
      if (gesture.horizontal) {
        const dx = e.clientX - gesture.x
        gesture = null
        if (Math.abs(dx) >= roomThreshold) slideTo(dx)
        landSlide(Math.abs(dx) >= roomThreshold)
        return
      }
      end(e.clientY)
    }
    node.onpointercancel = (e) => {
      if (gesture?.horizontal) landSlide(false)
      end(e.clientY, true)
    }
  }
  content.addEventListener(
    'touchstart',
    (e) => {
      if (summary.contains(e.target)) return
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
        !summary.contains(e.target) &&
        e.touches.length === 1 &&
        move(e.touches[0].clientY, e.touches[0].clientX) &&
        e.cancelable
      )
        e.preventDefault()
    },
    { passive: false },
  )
  content.addEventListener('touchend', (e) => {
    if (!summary.contains(e.target)) end(e.changedTouches[0].clientY)
  })
  content.addEventListener('touchcancel', () => end(0, true))
  panel.onkeydown = (e) => {
    if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) {
      e.preventDefault()
      if (!closing && !e.repeat) cancelReader()
      return
    }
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
  function cancelReader() {
    if (level === 2 && visitedPhotos && phone.matches) snap(1)
    else dismiss()
  }
  panel.oncancel = (e) => {
    if (!e.cancelable) {
      dismiss()
      insets(0, 0, false)
      finishClose()
      return
    }
    e.preventDefault()
    cancelReader()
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
  function show(page, n = 2, dragging = false) {
    clearSlide()
    if (closing) finishClose()
    panel.querySelector('.visitor-flying-cover')?.remove()
    resetPhoto()
    const withPhotos = hasPhotos(page)
    // A room reached sideways keeps its stop even without a photo gallery.
    hasPreview = withPhotos || (phone.matches && n === 1)
    if (!phone.matches || !hasPreview) n = 2
    level = 0
    visitedPhotos = false
    directCover = n === 2
    if (!panel.open) restoreFocus = document.activeElement
    gallery?.()
    gallery = null
    photos.replaceChildren()
    dispose?.()
    dispose = null
    content.replaceChildren(el('h1', { class: 'sr-only' }, page.title))
    panel.setAttribute('aria-label', page.title)
    const first = !panel.open
    panel.dataset.level = n
    panel.classList.toggle('has-photos', hasPreview)
    if (hasPreview) lift(page)
    else dock()
    content.prepend(intro)
    cancelAnimationFrame(settling)
    measure()
    panel.classList.toggle('dragging', dragging)
    if (first && phone.matches && slot) pull(0)
    else place(position(n))
    if (first) panel.showModal()
    content.scrollTop = 0
    if (phone.matches) content.focus({ preventScroll: true })
    else back.focus({ preventScroll: true })
    if (dragging) {
      visitedPhotos = true
      close.setAttribute('aria-label', '사진 닫기')
      level = 1
      panel.dataset.level = '1'
      syncBody()
    } else snap(n)
    if (withPhotos) gallery = mountPhotos(photos, page, { draft })
    else if (hasPreview) summary.append(noPhotos(page))
    dispose = StoryReader(content, page, { draft })
    syncBody()
    if (level === 2) dispose?.startMedia?.()
  }
  function finishClose() {
    cancelAnimationFrame(settling)
    panel.querySelector('.visitor-flying-cover')?.remove()
    closing = null
    resetPhoto()
    gallery?.()
    gallery = null
    hasPreview = false
    dispose?.()
    dispose = null
    dock()
    panel.close()
    content.replaceChildren()
    restoreFocus?.focus?.({ preventScroll: true })
  }
  function hide() {
    if (!panel.open || closing) return
    clearSlide()
    gesture = null
    panel.classList.remove('dragging')
    level = 0
    if (!phone.matches) return finishClose()
    returnImage()
    insets(0, 0, false)
    if (reduced.matches || !slot) return finishClose()
    panel.dataset.level = '0'
    content.scrollTop = 0
    closing = true
    settle(base, false, finishClose)
  }
  return {
    panel,
    content,
    get level() {
      return level
    },
    show,
    hide,
    pull,
    release,
    get closing() {
      return !!closing
    },
    get visible() {
      return panel.open
    },
  }
}
