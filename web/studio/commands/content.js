import {
  cardOrder,
  originalOf,
  stories,
  visitorRooms,
} from '../../room-stories.js'
import { webCards, webRoomId } from '../../../shared/web-cards.mjs'
import { recordForForm } from '../../../shared/story-record.mjs'
import * as ops from '../edit-ops.js'

// 콘텐츠: what visitors read and press — room cards, event pages and the
// click areas that open them.

const uploadPhoto = async (file) =>
  (await import('../story-upload.js')).uploadStoryPhoto(file)

export function contentCommands(ctx, upload = uploadPhoto) {
  const { change, patch, select, notify, state } = ctx
  const page = (id) => stories(ctx.layout).find((p) => p.id === id)
  let uploading = false
  const linkedSpots = (id) =>
    ctx.layout.spots.filter((s) => s.action.page === id)

  // Materialise an original on the first edit only. Never persist a computed
  // room, a thumbnail URL, or the merged gallery of a built-in event.
  function editPage({ id, title, summary, body, url }, edit) {
    change((d) => {
      let row = ops.find(d, 'pages', id)
      if (!row) d.pages.push((row = { id, title, summary, body, url }))
      edit(row)
    })
  }
  function setArticle(target, key, value) {
    editPage(target, (row) => {
      row.article ??= {}
      if (value === undefined) delete row.article[key]
      else row.article[key] = value
      if (!Object.keys(row.article).length) delete row.article
    })
  }
  function restoreText(original) {
    const { id, title, summary, body, url } = original
    change((d) => {
      const row = ops.find(d, 'pages', id)
      const { cover, poster, intro, gallery } = row.article ?? {}
      const article = {}
      if (cover) article.cover = cover
      if (poster) article.poster = poster
      if (intro) article.intro = intro
      if (gallery) article.gallery = gallery
      if (Object.keys(article).length)
        Object.assign(row, { title, summary, body, url, article })
      else d.pages = d.pages.filter((p) => p.id !== id)
    })
    notify('글을 원본으로 복원했습니다. 사진과 연결은 그대로입니다.', true)
  }
  function removePhoto(target, section, entries, index) {
    if (uploading || entries[index]?.media.type !== 'image') return
    const refs = entries.map((entry) => entry.ref)
    refs.splice(index, 1)
    setArticle(target, section, refs)
    notify('사진 한 장을 뺐습니다.', true)
  }
  async function addPhoto(
    target,
    section,
    file,
    entries = [],
    index = entries.length,
  ) {
    if (uploading) return
    if (index === entries.length && entries.length >= 50)
      return ctx.fail('사진과 영상을 합해 한 구역에 50개까지 넣을 수 있습니다.')
    if (index < entries.length && entries[index].media.type !== 'image') return
    const stored = ops.find(ctx.layout, 'pages', target.id)
    uploading = true
    state.refresh()
    try {
      const photo = await upload(file)
      const current = page(target.id)
      // Undo, deletion and editing can happen while the file is in flight.
      if (
        !current ||
        (stored && !ops.find(ctx.layout, 'pages', target.id)) ||
        JSON.stringify(current.article?.[section]) !==
          JSON.stringify(target.article?.[section])
      )
        return ctx.fail(
          '올리는 동안 사진 목록이 바뀌었습니다. 목록을 확인한 뒤 다시 올리세요.',
        )
      if (section === 'cover' || section === 'poster') {
        setArticle(target, section, photo)
      } else {
        const refs = entries.map((entry) => entry.ref)
        refs[index] = photo
        setArticle(target, section, refs)
      }
      notify(
        section === 'cover'
          ? '초안의 대표 이미지를 바꿨습니다.'
          : '사진을 초안에 넣었습니다.',
        true,
      )
    } catch (error) {
      ctx.fail(
        error instanceof TypeError
          ? '사진을 올리지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.'
          : error.message,
      )
    } finally {
      uploading = false
      state.refresh()
    }
  }
  function editRecord(target, update) {
    editPage(target, (row) => {
      row.article ??= {}
      const record = (row.article.record ??= structuredClone(
        recordForForm(target),
      ))
      update(record)
    })
  }
  async function eventPhoto(target, eventIndex, file, index) {
    if (uploading) return
    const events = target.article?.record?.events
    const snapshot = JSON.stringify(events)
    const event = events?.[eventIndex]
    if (!event || (index === undefined && event.photos.length >= 50)) return
    uploading = true
    state.refresh()
    try {
      const photo = await upload(file)
      const current = page(target.id)?.article?.record?.events
      if (JSON.stringify(current) !== snapshot)
        return ctx.fail(
          '행사 목록이 바뀌었습니다. 행사를 확인하고 다시 올려 주세요.',
        )
      editRecord(target, (record) => {
        const list = record.events[eventIndex].photos
        list[index ?? list.length] = photo
      })
      notify('이 행사에 사진을 저장했습니다.', true)
    } catch (error) {
      ctx.fail(error.message)
    } finally {
      uploading = false
      state.refresh()
    }
  }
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
        (pageId && page(pageId)) ||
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
  const web = () => ctx.publicCards?.()
  const storedRoom = (room) =>
    room === 'shop' &&
    web() &&
    !ctx.rooms.some((r) => r.id === room) &&
    ctx.rooms.some((r) => r.id === 'vintage') &&
    webRoomId(web().rooms, 'vintage') === room
      ? 'vintage'
      : room
  const card = (room) =>
    ctx.layout.roomTours?.find((t) => t.room === storedRoom(room)) ?? {}
  const setIn = (d, room, key, value) => {
    room = storedRoom(room)
    d.roomTours ??= []
    let tour = d.roomTours.find((t) => t.room === room)
    if (!tour) d.roomTours.push((tour = { room }))
    if (value === '') delete tour[key]
    else tour[key] = value
  }
  /** Rooms in the order visitors tour them, with the page each card opens. */
  function tour() {
    const model = web()
    const pages = stories(ctx.layout)
    if (!model)
      return visitorRooms({ rooms: ctx.rooms, layout: ctx.layout }, pages)
    const { rooms } = model
    const layout = { roomTours: webCards(model, ctx.layout.roomTours) }
    return visitorRooms(
      { rooms, layout, webModel: true },
      pages.map((p) => ({ ...p, room: webRoomId(rooms, p.room) })),
    )
  }

  return Object.freeze({
    page,
    get webModel() {
      return web()
    },
    /** Opens the card visitors meet first. */
    first() {
      const [room] = tour()
      if (room) select({ type: 'card', id: room.id }, { frame: true })
    },
    get canImportLaunch() {
      return !ctx.layout.pages.length && !uploading
    },
    async importLaunch(file, report) {
      if (uploading || ctx.layout.pages.length)
        throw Error('기존 초안을 확인하세요.')
      uploading = true
      try {
        const { readLaunchStories } = await import('../launch-stories.js')
        const { pages, cards } = await readLaunchStories(
          file,
          ctx.rooms,
          report,
        )
        if (ctx.layout.pages.length) throw Error('초안이 변경되었습니다.')
        change((d) => {
          d.pages = pages
          for (const { room, ...fields } of cards)
            for (const [key, value] of Object.entries(fields))
              setIn(d, room, key, value)
        })
      } finally {
        uploading = false
      }
    },
    linkedSpots,
    addPage,
    get uploading() {
      return uploading
    },
    patchPage: (target, values) =>
      editPage(target, (row) => Object.assign(row, values)),
    setArticle,
    editRecord,
    eventPhoto,
    restoreText,
    addPhoto,
    removePhoto,
    resetPhotos(target, section) {
      setArticle(target, section, undefined)
      if (section === 'cover')
        return notify('기본 이미지로 돌아갔습니다.', true)
      notify(
        originalOf(target.id)
          ? '원본 사진으로 복원했습니다.'
          : '사진을 뺐습니다.',
        true,
      )
    },
    /**
     * Opens the saved draft of a page. The public /events route shows the
     * published world; `?draft` reads the draft instead. The tab opens first
     * so the browser does not block it.
     */
    async openPage(id) {
      if (uploading) return ctx.fail('사진을 올린 뒤 초안을 열어 주세요.')
      const tab = window.open('about:blank', '_blank')
      if (!tab)
        return ctx.fail('브라우저가 새 창을 막았습니다. 팝업을 허용하세요.')
      tab.opener = null
      try {
        await ctx.flush()
      } catch (error) {
        tab.close()
        return ctx.fail(error.message)
      }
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
      page: (id) => (originalOf(id) ? {} : { remove: removePage }),
      spot: () => ({ remove: removeSpot }),
    },
  })
}
