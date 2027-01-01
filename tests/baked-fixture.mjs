import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { packBakedModel } from '../world/blend-zip/pack.mjs'

const frame = {
  eye: [10, 8, 4],
  right: [1, 0, 0],
  up: [0, 0.6, -0.8],
  forward: [0, -0.8, -0.6],
  span: [5, 2],
  width: 640,
  height: 256,
}
const rooms = [
  { id: 'shop', label: '편집샵', position: [10, 0, -2] },
  { id: 'release', position: [11, 1, -2] },
]
const items = [{ id: 'counter', room: 'shop', position: [9, 1, -2] }]
const rows = rooms.map((room, i) => ({
  ...room,
  offset: i ? 9 : 0,
  count: i ? 3 : 9,
}))
const data = Buffer.from(
  new Float32Array([
    8, 0, -3, 8, 0, -1, 12, 0, -1, 8, 0, -3, 12, 0, -1, 12, 0, -3,
    // Two small triangles. Only the one in front can receive a click.
    9, -1, -2, 9.1, -1, -2, 9, -1, -2.1, 11, 1, -2, 11.1, 1, -2, 11, 1, -2.1,
  ]).buffer,
)
async function job(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-blend-pack-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const write = (file, value) =>
    writeFile(
      join(dir, file),
      Buffer.isBuffer(value) ? value : JSON.stringify(value),
    )
  await Promise.all([
    write('frame.json', frame),
    write('pick.json', { rooms: rows, units: 'vertices', format: 'float32le' }),
    write('items.json', items),
    write('pick.bin', data),
    sharp({
      create: {
        width: frame.width,
        height: frame.height,
        channels: 4,
        background: { r: 185, g: 73, b: 10, alpha: 0.7 },
      },
    })
      .png()
      .toFile(join(dir, 'world.png')),
  ])
  return {
    write,
    pack: () => packBakedModel(dir),
    read: () => readFile(join(dir, 'world.glb')),
  }
}

export { frame, rooms, items, rows, data, job }
