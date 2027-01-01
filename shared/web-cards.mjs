// A web publication changes the visible room IDs, not the keys used by
// the original scene or its history. Project only when reading a draft.
export function webRoomId(rooms, id) {
  return id === 'vintage' &&
    rooms.some((r) => r.id === 'shop') &&
    !rooms.some((r) => r.id === id)
    ? 'shop'
    : id
}

export function webCards({ rooms, addedRooms = ['release'] }, tours = []) {
  const cards = tours.map((card) => ({
    ...card,
    room: webRoomId(rooms, card.room),
  }))
  const order = Math.max(100, ...cards.map((c) => c.order ?? 100))
  for (const room of addedRooms)
    if (rooms.some((r) => r.id === room) && !cards.some((c) => c.room === room))
      cards.push({ room, order })
  return cards
}
