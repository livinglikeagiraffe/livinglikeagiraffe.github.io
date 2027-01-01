import { tourRooms } from '../shared/room-stories.mjs'
// The server's web-model review uses the same event list and room ordering.
export {
  originals,
  originalOf,
  coverOf,
  stories,
  cardOrder,
  tourRooms,
} from '../shared/room-stories.mjs'

// The room index and Studio share ordering and links. Supply visual captions
// only for empty spaces in the web delivery. An editor's text takes priority.
export function visitorRooms(data, pages) {
  const rooms = tourRooms(data, pages)
  if (data.webModel) {
    const scenes = {
      supporters: '기린 조각상이 늘어선 긴 회랑',
      shop: '옷과 책, 소품이 모여 있는 작은 가게',
      plaza: '게시판과 나무 그늘 아래 벤치가 있는 광장',
      rooftop: '긴 작업대와 DJ 부스가 놓인 옥상',
      construction: '굴착기와 노란 안전모가 있는 작업장',
      release: 'DJ 부스가 있는 감자탕집',
    }
    for (const room of rooms)
      if (!room.pages.length && !room.summary && Object.hasOwn(scenes, room.id))
        room.summary = 'AI 작성 · ' + scenes[room.id]
  }
  return rooms
}

// A single article can be reached from several rooms or their furniture.
// Keep the point of entry on back/forward and use the canonical room otherwise.
export function storyInRoom(page, anchor, rooms, items) {
  if (!page || !anchor) return page
  const room = items.find((i) => i.id === anchor)?.room ?? anchor
  if (room === page.room || !rooms.some((r) => r.id === room)) return page
  return { ...page, room, sourceRoom: page.sourceRoom ?? page.room }
}
