import { visitorMobileQuery } from './exploration.js'
import { stories, visitorRooms, storyInRoom } from './room-stories.js'
import { api, app, stage } from './ui.js'
import {
  el,
  Brand,
  brandName,
  Button,
  EmptyState,
  Icon,
  IconButton,
  NavLinks,
  RoomDeck,
  VisitorIndex,
  expandCover,
  StoryPanel,
  StoryReader,
  storyCover,
} from './ds/index.js'

const route = location.pathname
const webPreview =
  route === '/' ? new URLSearchParams(location.search).get('webPreview') : null
const storyDraft =
  route === '/' &&
  webPreview === null &&
  new URLSearchParams(location.search).has('storyPreview')
function previewMessage(type) {
  if (webPreview && window.parent !== window)
    window.parent.postMessage({ type, id: webPreview }, location.origin)
}
const studioAvailable = !matchMedia(
  '(pointer: coarse) and (max-device-width: 960px)',
).matches
// The studio opens an event page with `?draft` to show unpublished text.
// Without a studio login the published page is shown instead.
let draftView = new URLSearchParams(location.search).has('draft')
async function draftPages() {
  try {
    return stories((await api('admin/draft')).layout)
  } catch (e) {
    if (e.status !== 401) throw e
    draftView = false
    return null
  }
}

// ---- Site header ----
function header() {
  const section = route.startsWith('/events')
    ? 'events'
    : route === '/'
      ? 'world'
      : null
  document.querySelector('#site-header').replaceChildren(
    Brand({}),
    NavLinks({
      label: '주요 메뉴',
      items: [
        { label: '공간', href: '/', current: section === 'world' },
        { label: '행사 기록', href: '/events', current: section === 'events' },
      ],
    }),
  )
}

// ---- Event archive ----
function eventCard(p) {
  return el(
    'a',
    { class: 'event-card', href: '/events/' + p.id },
    el(
      'div',
      { class: 'event-card__media' },
      el('img', { src: storyCover(p), alt: '', loading: 'lazy' }),
    ),
    el(
      'div',
      { class: 'event-card__body' },
      el('h2', { class: 'event-card__title' }, p.title),
      el('p', { class: 'event-card__summary' }, p.summary),
      el(
        'span',
        { class: 'event-card__more' },
        '기록 읽기',
        Icon('arrow-right', 'sm'),
      ),
    ),
  )
}

function archive(pages) {
  app.replaceChildren(
    el(
      'section',
      { class: 'page' },
      el(
        'header',
        { class: 'page-header' },
        el(
          'span',
          { class: 'eyebrow' },
          '아카이브 · ' + pages.length + '개의 기록',
        ),
        el('h1', { class: 'page-title' }, '행사 기록'),
        el(
          'p',
          { class: 'page-lead' },
          `${brandName}의 공간에서 열린 행사들을 사진과 글로 남겨 둡니다.`,
        ),
      ),
      pages.length
        ? el('div', { class: 'event-grid' }, ...pages.map(eventCard))
        : EmptyState({
            icon: 'page',
            title: '아직 기록된 행사가 없습니다',
            description: '행사가 기록되면 이곳에 모입니다.',
          }),
    ),
  )
}

function detail(page) {
  const options = { draft: draftView }
  const paper = el('article', { id: 'detail-content', tabindex: 0 })
  app.replaceChildren(
    el(
      'section',
      { class: 'story-paper event-article' },
      el(
        'header',
        { class: 'event-article__header' },
        el(
          'span',
          { class: 'eyebrow' },
          draftView ? '행사 기록 · 공개 전 초안' : '행사 기록',
        ),
        el('h1', { class: 'sr-only' }, page.title),
        el('span', {}, page.summary),
      ),
      paper,
    ),
  )
  StoryReader(paper, page, options).startMedia?.()
}

function events(pages, id) {
  if (!id) return archive(pages)
  const page = pages.find((p) => p.id === id)
  if (page) return detail(page)
  app.replaceChildren(
    el(
      'section',
      { class: 'page page--reading' },
      EmptyState({
        size: 'lg',
        icon: 'page',
        title: '행사를 찾을 수 없습니다',
        description: '주소가 바뀌었거나 기록이 정리되었을 수 있습니다.',
        actions: [
          Button({
            label: '행사 기록으로',
            href: '/events',
            variant: 'primary',
            icon: 'arrow-left',
          }),
        ],
      }),
    ),
  )
}

// A baked model's first WebGL frame is only a transparent picking surface.
// Confirm this viewport only when its visible high-resolution tiles are on it.
// The review dialog owns the timeout, retry and removal of the entire iframe.
function waitForBakedPreview(host) {
  const plate = host.querySelector('.world-plate')
  if (!plate) throw Error('미리보기 배경을 찾을 수 없습니다.')
  return new Promise((resolve) => {
    const observer = new MutationObserver(check)
    function check() {
      if (plate.dataset.ready !== 'true' || !(Number(plate.dataset.tiles) > 0))
        return
      observer.disconnect()
      resolve()
    }
    observer.observe(plate, { attributeFilter: ['data-ready', 'data-tiles'] })
    check()
  })
}

// ---- World ----
async function visit(data, sceneModule) {
  // Overlap the content-addressed model transfer with engine startup.
  const modelURL =
    data.webModel && !data.baked ? data.asset : data.asset + '?base=1'
  const model = fetch(modelURL).then(async (response) => {
    if (!response.ok) throw Error('관람용 파일을 불러오지 못했습니다.')
    return new Uint8Array(await response.arrayBuffer())
  })
  const view = stage()
  let world
  const placeCard = el('article', {
    class: 'place-card',
    hidden: true,
    'aria-live': 'polite',
  })
  document.body.dataset.surface = 'explore'
  const pages = stories(data.layout)
  const rooms = visitorRooms(data, pages)
  const mobile = matchMedia(visitorMobileQuery)
  const linkedPages = rooms.flatMap((r) => r.pages)
  // Include stories without an assigned room. A studio card can link a story
  // to another room, so use its displayed room when entering from the index.
  const entries = pages.map(
    (p) => linkedPages.find((item) => item.id === p.id) ?? p,
  )
  let active = mobile.matches ? rooms[0]?.id : null
  let ticket = 0
  let reading = null
  const preview = webPreview || storyDraft
  const homeAddress = preview ? location.pathname + location.search : '/'
  const coverOf = (page) => storyCover(page, { draft: storyDraft })
  function frame(width, bottom, instant) {
    // The desktop reader now knows its actual width. Give the camera one
    // destination for both centring the room and fitting it beside the paper.
    if (width && reading?.room && !mobile.matches && world)
      return select(reading.room, { reading: true, readerInset: -width, instant })
    const sidebar = index.sidebar.offsetWidth / innerWidth
    const dock = Math.min(0.35, deck.offsetHeight / innerHeight)
    world?.setViewportInsets(
      mobile.matches ? 0 : -(width || sidebar),
      mobile.matches ? bottom || dock : 0,
      instant,
      Boolean(width || bottom),
    )
  }
  function reframe(instant = false) {
    if (!reader.visible || reader.closing) frame(0, 0, instant)
  }
  function dismiss() {
    if (reader.closing) return
    if (history.state?.story) history.back()
    else {
      history.replaceState(null, '', homeAddress)
      navigate()
    }
  }
  const followRoom = (from, to, progress) =>
    world?.followRoom?.(from, to, progress)
  const reader = StoryPanel({
    followRoom,
    draft: storyDraft,
    dismiss,
    adjacentPage: (direction) => {
      if (rooms.length < 2) return
      const room = adjacentRoom(direction)
      return room.pages[0] ?? roomIntro(room)
    },
    openPreview: (page) => read(page, 1),
    insets: frame,
  })
  function select(id, options) {
    active = id
    if (world) world.selectRoom(id, options)
    else update(id)
  }
  function roomIntro(room) {
    return {
      id: '',
      room: room.id,
      emptyRoom: true,
      title: room.title || room.label,
      summary: room.summary,
    }
  }
  function adjacentRoom(direction) {
    const pos = rooms.findIndex((room) => room.id === active)
    const start = pos < 0 && direction < 0 ? 0 : pos
    return rooms[(start + direction + rooms.length) % rooms.length]
  }
  function changeRoom(direction) {
    if (!rooms.length) return
    const room = adjacentRoom(direction)
    if (!mobile.matches && reader.visible) {
      read(room.pages[0] ?? roomIntro(room))
    } else select(room.id)
  }
  async function read(page, n = 2, push = true, dragging = false, source) {
    const revision = ++ticket
    const switching = reader.visible
    const focused = document.activeElement
    reading = page
    document.title = page.title + ' · ' + brandName
    if (page.room && (mobile.matches || !world))
      select(page.room, { reading: true })
    // A review stays on its authenticated URL, even if reloaded inside Studio.
    if (push) {
      const method = switching ? 'replaceState' : 'pushState'
      history[method](
        {
          story: switching ? !!history.state?.story : true,
          room: page.room,
          article: page.id,
          introduction: !!page.emptyRoom,
        },
        '',
        preview
          ? homeAddress
          : page.emptyRoom
            ? '/?room=' + encodeURIComponent(page.room)
            : '/events/' + page.id,
      )
    }
    try {
      await reader.show(page, mobile.matches ? n : 2, dragging)
      if (revision !== ticket || !reader.visible) return
      if (!mobile.matches) {
        if (switching && index.controls.contains(focused))
          focused.focus({ preventScroll: true })
        expandCover(reader.panel, source)
      }
    } catch (error) {
      if (revision !== ticket) return
      console.error(error)
      await reader.show(
        {
          title: page.title,
          summary: '글을 불러올 수 없습니다.',
          body: '새로고침 후 다시 시도해 주세요.',
        },
        2,
      )
    }
  }
  const { deck, sync, step, advance } = RoomDeck({
    followRoom,
    rooms,
    select,
    open: read,
    reader,
    draft: storyDraft,
  })
  const index = VisitorIndex({
    intro: roomIntro,
    rooms,
    pages: entries,
    coverOf,
    home: homeAddress,
    step: changeRoom,
    highlight: (id) => world?.highlightRoom?.(id),
    open: (page, cover) => read(page, 2, true, false, cover),
  })
  // The controls belong to the modal's top layer, outside its scrolling paper.
  reader.panel.append(index.controls)
  view.host.append(
    index.sidebar,
    index.mobileBrand,
    ...(index.records ? [index.records] : []),
    index.center,
    deck,
    placeCard,
  )
  app.replaceChildren(view.host)
  index.sync(active)
  function update(id, { keepCard = false } = {}) {
    if (!keepCard || id) active = id
    placeCard.hidden = true
    if (!keepCard) sync(id)
    index.sync(id)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.target.isContentEditable ||
        e.target.closest?.('input, textarea, select, .media-gallery')
      )
        return
      if (reader.closing) return
      if (reader.visible) {
        if (
          !mobile.matches &&
          reader.panel.contains(e.target) &&
          (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
        ) {
          e.preventDefault()
          e.stopPropagation()
          changeRoom(e.key === 'ArrowRight' ? 1 : -1)
        }
        return
      }
      if (e.target.closest?.('dialog')) return
      if (e.code === 'KeyE' && !e.repeat) {
        if (mobile.matches) {
          if (advance()) e.preventDefault()
        } else {
          const room = rooms.find((r) => r.id === active) || rooms[0]
          if (room) {
            e.preventDefault()
            read(room.pages[0] ?? roomIntro(room))
          }
        }
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        const move = mobile.matches ? step : changeRoom
        move(e.key === 'ArrowRight' ? 1 : -1)
      }
      if (e.key === 'Escape') {
        if (!placeCard.hidden) placeCard.hidden = true
        else select(mobile.matches ? rooms[0]?.id : null)
      }
    },
    { capture: true },
  )
  mobile.addEventListener('change', () => {
    if (mobile.matches && !active) select(rooms[0]?.id, { instant: true })
    if (!reader.visible) reframe(true)
  })
  window.addEventListener('resize', () => reframe(true))
  function navigate() {
    const id = preview
      ? history.state?.article
      : location.pathname.split('/')[2]
    const page = entries.find((p) => p.id === id)
    const introId = preview
      ? history.state?.introduction && history.state.room
      : new URLSearchParams(location.search).get('room')
    const room = rooms.find((r) => r.id === introId)
    if (room && !page) {
      read(room.pages[0] ?? roomIntro(room), 2, false)
    } else if (page)
      read(
        storyInRoom(page, history.state?.room, rooms, data.layout.items),
        2,
        false,
      )
    else if (reader.visible) {
      if (reader.closing) return
      ticket++
      reading = null
      document.title = brandName
      if (!mobile.matches) {
        const inset = -index.sidebar.offsetWidth / innerWidth
        select(null, { listReturn: { inset, duration: 460 } })
      }
      reader.hide()
    }
  }
  window.addEventListener('popstate', navigate)
  navigate()
  function open(s) {
    const p = storyInRoom(
      entries.find((p) => p.id === s.action.page),
      s.anchor,
      rooms,
      data.layout.items,
    )
    placeCard.className = 'place-card' + (p ? '' : ' place-card--text-only')
    placeCard.replaceChildren(
      p
        ? el('img', {
            class: 'place-card__media',
            src: coverOf(p),
            alt: '',
          })
        : '',
      el(
        'div',
        { class: 'place-card__body' },
        el(
          'span',
          { class: 'place-card__eyebrow' },
          p ? '행사 기록' : '외부 링크',
        ),
        el('h2', { class: 'place-card__title' }, s.label),
        p ? el('p', { class: 'place-card__summary' }, p.summary) : null,
        p
          ? Button({
              label: '행사 자세히 보기',
              onClick: () => read(p),
              variant: 'primary',
              iconEnd: 'arrow-right',
              className: 'place-card__action',
            })
          : Button({
              label: '링크 열기',
              href: s.action.url,
              external: true,
              variant: 'primary',
              iconEnd: 'external',
              className: 'place-card__action',
            }),
      ),
      IconButton({
        icon: 'close',
        label: '닫기',
        size: 'sm',
        className: 'place-card__close',
        onClick: () => (placeCard.hidden = true),
      }),
    )
    placeCard.hidden = false
  }

  // Characters of the published world.
  let cast = null
  try {
    const [{ openVisitorScene }, asset] = await Promise.all([
      sceneModule ?? import('./scene.js'),
      model,
    ])
    // A review is ready only after the first rendered frame, never on iframe load.
    let onReady
    const frame =
      webPreview &&
      new Promise((resolve) => {
        onReady = resolve
      })
    world = await openVisitorScene(
      view,
      { ...data, asset, layerURL: data.asset },
      {
        onReady,
        onPick: (owner) => !!cast?.pick(owner),
        tour: true,
        closeUp: true,
        firstRoom: active || rooms[0]?.id,
        onRoom: update,
        onSpot: open,
      },
    )
    reframe(true)
    world.selectRoom(active, { instant: true, reading: !!reading })
    if (reader.visible) window.dispatchEvent(new Event('resize'))
    if (data.characters)
      cast = (await import('./visitor-characters.js')).visitorCharacters(
        world,
        data,
        {
          onPage: (page, c) =>
            open({
              label: c.label,
              anchor: c.room,
              action: { type: 'page', page },
            }),
        },
      )
    // `?perf` shows frame time and draw counts for the performance budget.
    if (new URLSearchParams(location.search).has('perf'))
      (await import('./perf-readout.js')).perfReadout(view.host, world, {
        characters: () => cast?.stats(),
      })
    if (webPreview) {
      await frame
      if (data.baked) await waitForBakedPreview(view.host)
      previewMessage('web-preview-ready')
    }
  } catch (e) {
    previewMessage('web-preview-error')
    view.loading.hidden = false
    view.loading.replaceChildren(
      Icon('alert', 'sm'),
      '3D 공간을 열 수 없습니다.',
      el('a', { href: '/events' }, '행사 기록 보기'),
    )
    console.error(e)
  }
}

// ---- Boot ----
header()
try {
  if (route === '/studio' && studioAvailable)
    await (await import('./studio/index.js')).studio()
  else {
    const id = route.split('/')[2]
    if (route.startsWith('/events') && id && draftView)
      events((await draftPages()) ?? stories((await api('world')).layout), id)
    else {
      const earlyScene = route === '/' ? import('./scene.js') : null
      earlyScene?.catch(() => {}) // The metadata request can fail first.
      if (webPreview !== null && !/^[a-f0-9-]{36}$/.test(webPreview))
        throw Error('미리보기 주소를 확인해 주세요.')
      const state = await api(
        webPreview
          ? 'admin/web-model/' + webPreview
          : storyDraft
            ? 'admin/stories/preview?' +
              new URLSearchParams({
                revision: new URLSearchParams(location.search).get(
                  'storyPreview',
                ),
                token: new URLSearchParams(location.search).get('token'),
              })
            : 'world',
      )
      if (webPreview && (!state.webModel || state.id !== webPreview))
        throw Error('검사한 모델을 찾지 못했습니다.')
      const available = stories(state.layout)
      if (route.startsWith('/events') && !available.some((p) => p.id === id))
        events(available, id)
      else await visit(state, earlyScene)
    }
  }
} catch (e) {
  previewMessage('web-preview-error')
  app.replaceChildren(
    el(
      'section',
      { class: 'page page--reading' },
      EmptyState({
        size: 'lg',
        icon: 'alert',
        title: '페이지를 열 수 없습니다',
        description: e.message,
        actions: [
          Button({ label: '공간으로 돌아가기', href: '/', variant: 'primary' }),
        ],
      }),
    ),
  )
}
