import { isDeepStrictEqual } from 'node:util'
import { originals } from '../shared/room-stories.mjs'

// Card copy and links follow the article publication. Zoom and the position
// of an in-world link belong to the scene that was reviewed.
export function contentOf(layout) {
  const roomTours = (layout.roomTours ?? [])
    .map(({ zoom, ...card }) => card)
    .filter((card) => Object.keys(card).length > 1)
  return { pages: layout.pages, roomTours }
}

function mergeCards(layout, cards) {
  const map = new Map(cards.map((c) => [c.room, c]))
  for (const { room, zoom } of layout.roomTours ?? [])
    if (zoom !== undefined) map.set(room, { ...map.get(room), room, zoom })
  if (!map.size && !layout.roomTours) return {}
  return { roomTours: [...map.values()] }
}

export function withStories(snap, { pages, roomTours }) {
  if (!snap.layout?.pages || !pages) return snap
  const layout = {
    ...snap.layout,
    pages,
    ...mergeCards(snap.layout, roomTours),
  }
  const ids = new Set([...originals, ...pages].map((page) => page.id))
  const links = [
    ...(layout.spots ?? []).map((s) => s.action),
    ...(layout.characters ?? []),
  ]
  if (links.some((link) => link?.page && !ids.has(link.page)))
    throw Object.assign(
      Error(
        '장면에 연결된 글이 있습니다. 먼저 장면에서 해당 연결을 해제해 발행하거나 글을 유지해 주세요.',
      ),
      { status: 409 },
    )
  if (!snap.webModel) return { ...snap, layout }
  const { rooms, patch: old } = snap.webModel
  const roomIds = new Set(rooms.map((r) => r.id))
  const alias = (id) =>
    id === 'vintage' && roomIds.has('shop') && !roomIds.has(id) ? 'shop' : id
  const cards = (layout.roomTours ?? []).map((r) => ({
    ...r,
    room: alias(r.room),
  }))
  // A room added only by the ZIP has no source card and stays empty.
  const extra =
    snap.webModel.addedRooms ??
    (old.roomTours?.some((c) => c.room === 'release') ? ['release'] : [])
  for (const room of extra)
    if (roomIds.has(room) && !cards.some((r) => r.room === room))
      cards.push({
        room,
        order: Math.max(100, ...cards.map((c) => c.order ?? 100)),
      })
  const patch = { ...old, roomTours: cards }
  delete patch.pages
  if (pages.some((p) => p.room && alias(p.room) !== p.room))
    patch.pages = pages.map((p) => (p.room ? { ...p, room: alias(p.room) } : p))
  return { ...snap, layout, webModel: { ...snap.webModel, patch } }
}

// The draft is shared, so saving a title changes draft.id even though
// the published scene and all its click targets are already up to date.
function sceneLayout({ pages, roomTours = [], ...scene }) {
  return {
    ...scene,
    roomTours: roomTours
      .filter((r) => r.zoom !== undefined)
      .map(({ room, zoom }) => ({ room, zoom }))
      .sort((a, b) => a.room.localeCompare(b.room)),
  }
}
export function publicSceneRevision({ draft, published }) {
  if (
    published.webModel ||
    !draft?.layout ||
    !published.layout ||
    published.model !== draft.model
  )
    return null
  return isDeepStrictEqual(
    sceneLayout(published.layout),
    sceneLayout(draft.layout),
  )
    ? draft.id
    : null
}

export function modelOnly(source, target) {
  return source?.layout?.pages
    ? withStories(target, contentOf(source.layout))
    : target
}
