// Stable event IDs own the original media, even when another room opens them.
export const originals = [
  {
    id: 'mental-sauna',
    room: 'sauna',
    title: '멘탈 사우나',
    date: '2026.05.11',
    venue: '연희예술극장',
    summary: '연희동에 개장한 수상한 사우나♨️',
    cover: '/assets/projects/previews/sauna-bts/01-display.jpg',
  },
  {
    id: 'sports-day',
    room: 'sports',
    title: 'ㅊㅊㅊ 운동회',
    date: '2026.08.22',
    venue: '누부크',
    summary: '우리가 운동회를 만드는 방식',
    cover: '/assets/projects/sports-group.svg',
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
      anchor ||
      (p.id === 'sangil-ro' && !layout.roomTours?.some((c) => c.page === p.id)
        ? 'release'
        : undefined)
    const page = { ...original, ...p, room }
    const record = p.article?.record
    if (record) {
      page.date = record.date
      page.venue = record.venue
    } else if (original) {
      page.date = p.article?.date ?? original.date
      page.venue = p.article?.venue ?? original.venue
    }
    pages.set(p.id, page)
  }
  return [...pages.values()]
}
const firstRooms = ['sauna', 'sports', 'supporters']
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
