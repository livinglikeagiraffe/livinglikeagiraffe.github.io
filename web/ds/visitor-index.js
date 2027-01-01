import { el } from './dom.js'
import { Button, IconButton } from './button.js'
import { TextInput } from './form.js'
import { Icon } from './icon.js'
import { is, options } from './contract.js'

const number = (n) => String(n).padStart(2, '0')
const reduced = matchMedia('(prefers-reduced-motion: reduce)')

function wordmark(className, home) {
  return el(
    'a',
    { href: home, class: className, 'aria-label': 'Living like a giraffe 홈' },
    'Living like',
    el('br'),
    'a giraffe',
  )
}

// The list owns the search and scroll position. Opening a story never rebuilds
// this element. The map has one stop per room, including rooms without stories.
export function VisitorIndex(props) {
  const { pages, rooms, coverOf, open, intro, step, highlight, home } = options(
    'VisitorIndex',
    props,
    {
      pages: is.array().required,
      rooms: is.array().required,
      coverOf: is.func().required,
      open: is.func().required,
      intro: is.func().required,
      step: is.func().required,
      highlight: is.func().required,
      home: is.string().required,
    },
  )
  const review = home !== '/'
  const rows = pages.map((page) => {
    const cover = el('img', {
      src: coverOf(page),
      alt: '',
      decoding: 'async',
    })
    const node = el(
      'a',
      {
        class: 'visitor-entry',
        href: review ? home : '/events/' + page.id,
        'data-story': page.id,
        onmouseenter: () => highlight(page.room),
        onmouseleave: () => highlight(null),
        onfocus: (event) => {
          if (event.currentTarget.matches(':focus-visible'))
            highlight(page.room)
        },
        onblur: () => highlight(null),
        onclick: (event) => {
          if (
            event.button ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return
          event.preventDefault()
          highlight(null)
          open(page, cover)
        },
      },
      cover,
      el(
        'div',
        { class: 'visitor-entry-copy' },
        el('h2', {}, page.title),
        el('p', {}, page.summary),
        el(
          'span',
          {},
          [page.date?.trim(), page.venue?.trim()].filter(Boolean).join(' · '),
        ),
      ),
    )
    const locations = rooms
      .filter(
        (r) => r.id === page.room || r.pages.some((p) => p.id === page.id),
      )
      .flatMap((r) => [r.title, r.label])
    const terms = [
      page.title,
      page.venue,
      page.summary,
      page.date,
      ...locations,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return { node, page, terms, cover }
  })
  const list = el(
    'div',
    { class: 'visitor-stories' },
    rows.map((r) => r.node),
  )
  const empty = el(
    'p',
    { class: 'visitor-empty', role: 'status', hidden: !!rows.length },
    '검색 결과가 없습니다.',
  )
  function filter(text) {
    const query = text.trim().toLowerCase()
    for (const r of rows) r.node.hidden = !!query && !r.terms.includes(query)
    empty.hidden = rows.some((r) => !r.node.hidden)
    all.setAttribute('aria-pressed', String(!query))
    list.scrollTop = 0
  }
  const search = TextInput({
    type: 'search',
    label: '행사 및 장소 검색',
    placeholder: '행사 · 장소 검색',
    icon: 'search',
    onInput: filter,
  })
  const all = Button({
    label: '전체 ' + pages.length,
    pressed: true,
    variant: 'ghost',
    onClick: () => {
      search.querySelector('input').value = ''
      filter('')
    },
  })
  const sidebar = el(
    'aside',
    { class: 'visitor-index', 'aria-label': '행사 기록' },
    wordmark('visitor-wordmark', home),
    el('div', { class: 'visitor-search' }, all, search),
    list,
    empty,
    !review &&
      el(
        'footer',
        { class: 'visitor-foot' },
        el('a', { href: '/events' }, '행사 기록', Icon('arrow-right', 'sm')),
      ),
  )
  const center = el('div', {
    class: 'visitor-current',
    'aria-live': 'polite',
    hidden: true,
  })
  const move = (offset) =>
    IconButton({
      icon: 'chevron-right',
      variant: 'ghost',
      label: offset === 1 ? '다음 방' : '이전 방',
      onClick: () => step(offset),
    })
  const controls = el(
    'nav',
    {
      class: 'visitor-arrows',
      'aria-label': '방 이동',
      hidden: rooms.length < 2,
    },
    move(-1),
    move(1),
  )
  const mobileBrand = wordmark('tour-brand', home)
  const records = review
    ? null
    : el(
        'a',
        {
          href: '/events',
          class: 'visitor-records',
          'aria-label': '행사 기록',
          title: '행사 기록',
        },
        Icon('content', 'md'),
      )
  function sync(id) {
    const idx = rooms.findIndex((r) => r.id === id)
    const room = rooms[idx]
    for (const row of rows) {
      const selected = room?.pages.some((p) => p.id === row.page.id)
      if (selected) row.node.setAttribute('aria-current', 'location')
      else row.node.removeAttribute('aria-current')
    }
    center.hidden = !room
    if (!room) return
    const title = el('span', {}, room.title || room.label)
    const count = el(
      'span',
      { class: 'visitor-progress' },
      number(idx + 1) + ' / ' + number(rooms.length),
    )
    const record = room.pages[0]
    const target = record && rows.find((r) => r.page.id === record.id)
    center.replaceChildren(count, title)
    center.append(
      Button({
        variant: 'ghost',
        size: 'sm',
        label: record ? '기록 보기' : '공간 소개',
        iconEnd: 'arrow-right',
        onClick: () => open(record ?? intro(room), target?.cover),
      }),
    )
  }
  return { sidebar, controls, center, mobileBrand, records, sync }
}

const bounds = ({ left, top, width, height }) => ({
  left: left + 'px',
  top: top + 'px',
  width: width + 'px',
  height: height + 'px',
})

// Keep a square thumbnail and a wide hero cropped around the same focal
// point. The dialog is in the browser's top layer, so animate inside it.
export function expandCover(panel, source) {
  if (!source || reduced.matches || !panel.open) return
  const hero = panel.querySelector('.article-cover')
  if (!hero || source.src !== hero.src || !source.naturalWidth) return
  const a = source.getBoundingClientRect(),
    b = hero.getBoundingClientRect()
  if (!a.width || !b.width || a.bottom < 0 || a.top > innerHeight) return
  const copy = source.cloneNode()
  copy.className = 'visitor-flying-cover'
  copy.setAttribute('aria-hidden', 'true')
  panel.append(copy)
  const timing = { duration: 300, easing: 'cubic-bezier(.2,.75,.25,1)' }
  hero.animate(
    [{ opacity: 0 }, { opacity: 0, offset: 0.85 }, { opacity: 1 }],
    timing,
  )
  const animation = copy.animate([bounds(a), bounds(b)], timing)
  animation.finished.then(
    () => copy.remove(),
    () => copy.remove(),
  )
}
