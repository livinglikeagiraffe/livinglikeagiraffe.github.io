import { cardOrder, stories, tourRooms } from '../../room-stories.js'
import * as ops from '../edit-ops.js'

// 콘텐츠: what visitors read and press — room cards, event pages and the
// click areas that open them.

export function contentCommands(ctx) {
  const { change, patch, select, notify, state } = ctx
  const page = (id) => ops.find(ctx.layout, 'pages', id)
  const linkedSpots = (id) =>
    ctx.layout.spots.filter((s) => s.action.page === id)

  function addPage() {
    const id = ctx.newId()
    change((d) => ops.addPage(d, { id }))
    // A new page starts with a placeholder title, ready to be typed over.
    select({ type: 'page', id })
    state.focusOn('label')
  }
  // Undo brings the click areas back, so deleting asks nothing first.
  function removePage(id) {
    const { title } = page(id)
    const spots = linkedSpots(id).length
    change((d) => ops.deletePage(d, id))
    notify(
      '‘' +
        title +
        '’ 삭제' +
        (spots ? ' · 클릭 영역 ' + spots + '개도 함께' : ''),
      true,
    )
  }
  /** `pageId`: the page the new area opens; the first page otherwise. */
  function addSpot(anchor, pageId) {
    const id = ctx.newId()
    // Over the furniture it belongs to, or a metre above a room's floor.
    const position = ctx.rooms.some((r) => r.id === anchor)
      ? ctx.landing(anchor, 1)
      : [0, 1, 0]
    change((d) => {
      const target =
        (pageId && ops.find(d, 'pages', pageId)) ||
        d.pages[0] ||
        ops.addPage(d, { id: ctx.newId() })
      ops.addSpot(d, { id, anchor, page: target, position })
    })
    select({ type: 'spot', id }, { frame: true })
    notify('클릭 영역을 추가했습니다. 끌어서 위치를 맞추세요.')
  }
  function removeSpot(id) {
    change((d) => ops.deleteSpot(d, id))
    notify('클릭 영역을 삭제했습니다.', true)
  }
  const card = (room) =>
    ctx.layout.roomTours?.find((t) => t.room === room) ?? {}
  const setIn = (d, room, key, value) => {
    d.roomTours ??= []
    let tour = d.roomTours.find((t) => t.room === room)
    if (!tour) d.roomTours.push((tour = { room }))
    if (value === '') delete tour[key]
    else tour[key] = value
  }
  /** Rooms in the order visitors tour them, with the page each card opens. */
  const tour = () =>
    tourRooms({ rooms: ctx.rooms, layout: ctx.layout }, stories(ctx.layout))

  return Object.freeze({
    page,
    /** Opens the card visitors meet first. */
    first() {
      const [room] = tour()
      if (room) select({ type: 'card', id: room.id }, { frame: true })
    },
    linkedSpots,
    addPage,
    patchPage: (id, values) => patch('pages', id, values),
    /**
     * Opens the saved draft of a page. The public /events route shows the
     * published world; `?draft` reads the draft instead. The tab opens first
     * so the browser does not block it.
     */
    async openPage(id) {
      const tab = window.open('about:blank', '_blank')
      if (!tab)
        return ctx.fail('브라우저가 새 창을 막았습니다. 팝업을 허용하세요.')
      tab.opener = null
      await ctx.flush().catch(() => {})
      tab.location.href = '/events/' + encodeURIComponent(id) + '?draft'
    },
    addSpot,
    patchSpot: (id, values, temporary) => patch('spots', id, values, temporary),
    /** Points a click area at a page, a new page or (later) an address. */
    linkSpot(id, target) {
      if (target === 'url') {
        // Keep the current link until a valid address is entered.
        state.set({ addressing: id })
        return state.focusOn('url')
      }
      state.set({ addressing: null })
      if (target !== 'new')
        return patch('spots', id, { action: { type: 'page', page: target } })
      const next = ctx.newId()
      const title = ops.find(ctx.layout, 'spots', id).label
      change((d) => {
        ops.addPage(d, { id: next, title })
        ops.find(d, 'spots', id).action = { type: 'page', page: next }
      })
      notify('새 페이지를 만들어 연결했습니다. 콘텐츠에서 내용을 채우세요.')
    },
    stories: () => stories(ctx.layout),
    card,
    tour,
    /** An empty string gives `key` its automatic value back. */
    setCard: (room, key, value) => change((d) => setIn(d, room, key, value)),
    moveCard(from, to) {
      const order = tour().map((r) => r.id)
      order.splice(to, 0, ...order.splice(from, 1))
      change((d) => {
        for (const [i, room] of order.entries())
          if (cardOrder(room, card(room)) !== i + 1)
            setIn(d, room, 'order', i + 1)
      })
    },
    verbs: {
      page: () => ({ remove: removePage }),
      spot: () => ({ remove: removeSpot }),
    },
  })
}
