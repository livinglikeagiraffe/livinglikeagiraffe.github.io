import { stories, tourRooms } from './room-stories.js'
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
  OverviewButton,
  StoryPanel,
} from './ds/index.js'

const route = location.pathname
const studioAvailable = !matchMedia(
  '(pointer: coarse) and (max-device-width: 960px)',
).matches
// The studio opens an event page with `?draft` to show unpublished text.
// Without a studio login the published page is shown instead.
let draftView = new URLSearchParams(location.search).has('draft')
async function draftPages() {
  try {
    return (await api('admin/draft')).layout.pages
  } catch (e) {
    if (e.status !== 401) throw e
    draftView = false
    return null
  }
}
const photo = (id) =>
  id === 'mental-sauna' ? 'sauna' : id === 'sports-day' ? 'sports' : 'world'
const coverSrc = (id) => '/images/' + photo(id) + '.jpg'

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
    el(
      'div',
      { class: 'site-header__end', hidden: !studioAvailable },
      Button({
        label: '스튜디오',
        href: '/studio',
        variant: 'ghost',
        iconEnd: 'external',
      }),
    ),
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
      el('img', { src: coverSrc(p.id), alt: '', loading: 'lazy' }),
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
  app.replaceChildren(
    el(
      'article',
      { class: 'page page--reading event-detail' },
      Button({
        label: '행사 기록',
        href: '/events',
        variant: 'ghost',
        size: 'sm',
        icon: 'arrow-left',
        className: 'event-detail__back',
      }),
      el(
        'header',
        { class: 'page-header' },
        el(
          'span',
          { class: 'eyebrow' },
          draftView ? '행사 기록 · 공개 전 초안' : '행사 기록',
        ),
        el('h1', { class: 'page-title' }, page.title),
        el('p', { class: 'page-lead' }, page.summary),
      ),
      el('img', {
        class: 'event-detail__cover',
        src: coverSrc(page.id),
        alt: '',
      }),
      el('p', { class: 'prose' }, page.body),
      el(
        'footer',
        { class: 'event-detail__footer' },
        page.url
          ? Button({
              label: '원문 보기',
              href: page.url,
              external: true,
              variant: 'primary',
              size: 'lg',
              iconEnd: 'external',
            })
          : null,
        Button({
          label: '공간에서 보기',
          href: '/',
          variant: 'secondary',
          size: 'lg',
          icon: 'map',
        }),
      ),
    ),
  )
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

// ---- World ----
async function visit(data, sceneModule) {
  // Overlap the content-addressed model transfer with engine startup.
  const model = fetch(data.asset + '?base=1').then(async (response) => {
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
  const rooms = tourRooms(data, pages)
  const mobile = matchMedia('(max-width:760px)')
  let active = rooms[0]?.id ?? null
  function reframe(instant = false) {
    if (!reader.visible)
      world?.setViewportInsets(
        0,
        mobile.matches ? Math.min(0.35, deck.offsetHeight / innerHeight) : 0,
        instant,
      )
  }
  const reader = StoryPanel({
    dismiss: () => {
      if (history.state?.story) history.back()
      else {
        history.replaceState(null, '', '/')
        reader.hide()
        reframe()
      }
    },
    insets: (right, bottom, instant, preview) =>
      world?.setViewportInsets(
        right,
        bottom ||
          (!right && mobile.matches
            ? Math.min(0.35, deck.offsetHeight / innerHeight)
            : 0),
        instant,
        preview,
      ),
  })
  const select = (id, options) => {
    if (world) world.selectRoom(id, options)
    else update(id)
  }
  function read(page, n = 2, push = true, dragging = false) {
    if (page.room) select(page.room, { reading: true })
    if (push)
      history.pushState({ story: true, room: active }, '', '/events/' + page.id)
    reader.show(page, n, dragging).catch((error) => {
      console.error(error)
      reader.show(
        {
          title: page.title,
          summary: '글을 불러올 수 없습니다.',
          body: '새로고침 후 다시 시도해 주세요.',
        },
        2,
      )
    })
  }
  const { deck, sync, step, advance } = RoomDeck({
    rooms,
    select,
    open: read,
    reader,
    reset: () => select(null),
  })
  const brand = el(
    'a',
    { class: 'tour-brand', href: '/' },
    'Living like',
    el('br'),
    'a giraffe',
  )
  const links = el(
    'nav',
    { class: 'tour-links', 'aria-label': '기록 및 편집' },
    el('a', { href: '/events' }, '행사 기록'),
    studioAvailable && el('a', { href: '/studio' }, 'Studio ↗'),
  )
  const mapControl = OverviewButton(() => world?.toggleOverview())
  view.host.append(brand, links, mapControl.button, deck, placeCard)
  app.replaceChildren(view.host)
  function update(id, { keepCard = false } = {}) {
    active = id
    placeCard.hidden = true
    if (!keepCard) sync(id)
  }
  window.addEventListener(
    'keydown',
    (e) => {
      if (
        reader.visible ||
        e.defaultPrevented ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        e.target.isContentEditable ||
        e.target.closest?.('input, textarea, select, dialog')
      )
        return
      if (e.code === 'KeyE' && !e.repeat && advance()) e.preventDefault()
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        e.stopPropagation()
        step(e.key === 'ArrowRight' ? 1 : -1)
      }
      if (e.key === 'Escape') {
        if (view.host.dataset.overview === 'true') world?.toggleOverview()
        else select(null)
      }
    },
    { capture: true },
  )
  window.addEventListener('resize', () => reframe(true))
  function navigate() {
    const page = pages.find((p) => location.pathname === '/events/' + p.id)
    if (page)
      read(
        rooms
          .flatMap((r) => r.pages)
          .find((p) => p.id === page.id && p.room === history.state?.room) ??
          page,
        2,
        false,
      )
    else if (reader.visible) reader.hide()
  }
  window.addEventListener('popstate', navigate)
  navigate()
  function open(s) {
    const p = data.layout.pages.find((p) => p.id === s.action.page)
    placeCard.className = 'place-card' + (p ? '' : ' place-card--text-only')
    placeCard.replaceChildren(
      p
        ? el('img', {
            class: 'place-card__media',
            src: coverSrc(p.id),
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
              href: '/events/' + p.id,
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
    world = await openVisitorScene(
      view,
      { ...data, asset, layerURL: data.asset },
      {
        onPick: (owner) => !!cast?.pick(owner),
        tour: true,
        closeUp: true,
        onRoom: update,
        onOverview(active) {
          view.host.dataset.overview = String(active)
          mapControl.setOverview(active)
        },
        onSpot: open,
      },
    )
    reframe(true)
    if (active) world.selectRoom(active, { instant: true })
    if (reader.visible) window.dispatchEvent(new Event('resize'))
    if (data.characters)
      cast = (await import('./visitor-characters.js')).visitorCharacters(
        world,
        data,
        {
          onPage: (page, c) =>
            open({ label: c.label, action: { type: 'page', page } }),
        },
      )
    // `?perf` shows frame time and draw counts for the performance budget.
    if (new URLSearchParams(location.search).has('perf'))
      (await import('./perf-readout.js')).perfReadout(view.host, world, {
        characters: () => cast?.stats(),
      })
  } catch (e) {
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
      events((await draftPages()) ?? (await api('world')).layout.pages, id)
    else {
      const earlyScene = route === '/' ? import('./scene.js') : null
      earlyScene?.catch(() => {}) // The metadata request can fail first.
      const state = await api('world')
      const available = stories(state.layout)
      if (
        route.startsWith('/events') &&
        !available.some((p) => p.id === id && p.date)
      )
        events(available, id)
      else await visit(state, earlyScene)
    }
  }
} catch (e) {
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
