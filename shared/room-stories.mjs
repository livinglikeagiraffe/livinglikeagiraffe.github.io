// Stable event IDs own the original media, even when another room opens them.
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
export const originalOf = (id) => originals.find((page) => page.id === id)
/** A photo of the event, or the world itself for a page without one. */
export const coverOf = (id) => originalOf(id)?.cover ?? '/images/world.jpg'
export function stories(layout) {
  const pages = new Map(originals.map((p) => [p.id, p]))
  for (const p of layout.pages) {
    const original = originalOf(p.id)
    const spot = layout.spots.find((s) => s.action.page === p.id)
    const anchor = spot?.anchor
    const room =
      p.room ||
      original?.room ||
      layout.items.find((i) => i.id === anchor)?.room ||
      anchor
    const page = { ...original, ...p, room }
    if (original) {
      page.date = p.article?.date ?? original.date
      page.venue = p.article?.venue ?? original.venue
    }
    pages.set(p.id, page)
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
