// A private seven-room seed built from the repository's own v25 visitor model.
// Use its geometry as the editor stand-in too. No production data or Blender
// runtime is required to test the independent web publication path.
import path from 'node:path'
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

export async function installWebFixture({ bytes, model, state }) {
  const { default: sharp } = await import('sharp')
  const { root, put, modelDir, buildDir, writeAtomic } =
    await import('../server/world-files.mjs')
  const { studioFile } = await import('../server/studio-asset.mjs')
  put(path.join(modelDir('initial'), 'catalog.json'), model)
  writeAtomic(path.join(modelDir('initial'), 'source.blend'), '')
  // This visitor fixture lacks the editor's lighting table. Add a neutral
  // placeholder only to the mock editor file, preserving published bytes.
  const lut = await sharp({
    create: { width: 1, height: 1, channels: 3, background: '#ffffff' },
  })
    .png()
    .toBuffer()
  const end = 20 + bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.subarray(20, end))
  doc.nodes.find((node) => node.extras?.roomId).extras.studioLighting =
    JSON.stringify({
      lut: lut.toString('base64'),
      areas: [],
      field: {},
      ambientField: {},
    })
  const encoded = Buffer.from(JSON.stringify(doc))
  const chunk = Buffer.concat([
    encoded,
    Buffer.alloc((4 - (encoded.length % 4)) % 4, 32),
  ])
  const editor = Buffer.concat([
    bytes.subarray(0, 20),
    chunk,
    bytes.subarray(end),
  ])
  editor.writeUInt32LE(editor.length, 8)
  editor.writeUInt32LE(chunk.length, 12)
  writeAtomic(studioFile('initial'), editor)
  writeAtomic(path.join(buildDir('initial'), 'world.glb'), bytes)

  put(path.join(root, 'state.json'), state)
}
