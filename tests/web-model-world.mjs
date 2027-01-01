// A private seven-room seed built from the repository's own v25 visitor model.
// Use its geometry as the editor stand-in too. No production data or Blender
// runtime is required to test the independent web publication path.
import { readFileSync } from 'node:fs'
import { validate } from '../server/layout.mjs'
import { randomUUID } from 'node:crypto'

export function webModelWorld() {
  const file =
    'web/public/data/b45596014238a60468dca4abe5e7eb85a6b558a9651e7ce02e5d0246051ed70d.glb'
  const bytes = readFileSync(file)
  const { nodes } = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)))
  const transform = (node) => ({
    position: node.translation ?? [0, 0, 0],
    rotation: node.rotation ?? [0, 0, 0, 1],
    scale: node.scale ?? [1, 1, 1],
  })
  const rooms = [],
    items = []
  for (const room of nodes.filter((n) => n.extras?.roomId)) {
    const id = room.extras.roomId
    rooms.push({ id, label: room.extras.label, ...transform(room) })
    for (const child of room.children) {
      const node = nodes[child]
      if (!node.extras?.itemId) continue
      const { itemId, kind, label, color, finish } = node.extras
      items.push({
        id: itemId,
        kind,
        label,
        color,
        finish,
        room: id,
        ...transform(node),
      })
    }
  }
  const model = { rooms, items, lights: [], sourceLights: [], options: {} }
  const pages = [
    {
      id: 'vintage-story',
      title: '빈티지 숍의 기록',
      summary: '테스트 행사',
      body: '그날 함께 골랐던 물건을 기억합니다.',
      url: 'https://example.org/vintage',
    },
  ]
  const roomTours = [{ room: 'vintage', page: pages[0].id, order: 3 }]
  const layout = validate({ items, spots: [], pages, roomTours }, model)
  const draft = { id: randomUUID(), model: 'initial', layout }
  const published = { ...draft, asset: 'initial' }
  return {
    bytes,
    model,
    state: { draft, published, previous: null, job: null },
  }
}
