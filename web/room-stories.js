// Only these two records have a static media collection. Other stories are
// published by Studio and stay plain text, never interpolated into HTML.
export const originals = [
  {
    id: 'mental-sauna',
    room: 'sauna',
    title: '멘탈 사우나',
    date: '2026.05.11',
    venue: '연희예술극장',
    summary: '감각을 깨우고, 마음에 쌓인 것을 비우다.',
    cover: '/assets/projects/previews/sauna-bts/01-display.jpg',
  },
  {
    id: 'sports-day',
    room: 'sports',
    title: 'ㅊㅊㅊ 운동회',
    date: '2026.08.22',
    venue: '누부크',
    summary: '함께 움직이며, 새롭게 나를 찾는 시간.',
    cover: '/assets/projects/previews/sports-photos/04-display.jpg',
  },
]
/** A photo of the event, or the world itself for a page without one. */
export const coverOf = (id) =>
  originals.find((page) => page.id === id)?.cover ?? '/images/world.jpg'
export function stories(layout) {
  const pages = new Map(originals.map((p) => [p.id, p]))
  for (const p of layout.pages) {
    const spot = layout.spots.find((s) => s.action.page === p.id)
    const anchor = spot?.anchor
    const room =
      p.room ||
      layout.items.find((i) => i.id === anchor)?.room ||
      anchor ||
      pages.get(p.id)?.room
    pages.set(p.id, { ...p, room })
  }
  return [...pages.values()]
}
const firstRooms = ['sauna', 'sports']
/** Where a room's card comes in the tour, unless an operator placed it. */
export const cardOrder = (room, config) =>
  config?.order ?? (firstRooms.indexOf(room) + 1 || 100)
export function tourRooms(data, pages) {
  return data.rooms
    .map((r) => {
      const config = data.layout.roomTours?.find((t) => t.room === r.id)
      const linked = pages.find((p) => p.id === config?.page)
      return {
        ...r,
        ...config,
        pages: linked
          ? [{ ...linked, room: r.id, sourceRoom: linked.room }]
          : pages.filter((p) => p.room === r.id),
      }
    })
    .sort((a, b) => cardOrder(a.id, a) - cardOrder(b.id, b))
}
