import test from 'node:test'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import {
  bakedChecksum,
  bakedLimit,
  inspectBakedPackage,
} from '../shared/baked-package.mjs'
import { roomLayer } from '../shared/room-layers.mjs'
import { frame, rooms, items, rows, data, job } from './baked-fixture.mjs'

function unpack(bytes) {
  const end = 20 + bytes.readUInt32LE(12)
  return {
    doc: JSON.parse(bytes.toString('utf8', 20, end)),
    bin: bytes.subarray(end + 8),
  }
}

// Recompute integrity after a deliberate change, so each failing case exercises
// schema validation rather than only the transport check.
function change(bytes, mutate) {
  const { doc, bin } = unpack(Buffer.from(bytes))
  mutate(doc, bin)
  const json = Buffer.from(JSON.stringify(doc))
  const n = Math.ceil(json.length / 4) * 4
  const out = Buffer.alloc(n + 28 + bin.length, 32)
  bytes.copy(out, 0, 0, 20)
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(n, 12)
  json.copy(out, 20)
  out.writeUInt32LE(bin.length, n + 20)
  out.write('BIN\0', n + 24)
  bin.copy(out, n + 28)
  const { hex, start } = bakedChecksum(out)
  out.write(hex, start, 'ascii')
  return out
}

test('정사영을 방별 로컬 좌표로 인덱싱하고 작은 전경·가구·원본 픽셀을 보존한다', async (t) => {
  const { pack, read } = await job(t)
  const result = await pack()
  assert.equal(result.sourceTriangles, 4)
  assert.equal(result.triangles, 3)
  assert.ok(result.areas.every((n) => n > 0))
  assert.ok(result.bytes <= bakedLimit)
  assert.equal(result.gltfErrors, 0)
  assert.equal(result.changedPixels, 0)
  assert.equal(result.pixels, 640 * 256)
  assert.equal(result.tiles, 2)
  const bytes = await read()
  const view = Buffer.concat([Buffer.alloc(1), bytes]).subarray(1)
  assert.deepEqual(
    inspectBakedPackage(
      new Uint8Array(view.buffer, view.byteOffset, view.length),
    ),
    { rooms, items, frame },
  )
  const { doc, bin } = unpack(roomLayer(bytes, null))
  assert.deepEqual(doc.nodes[0].translation, rooms[0].position)
  assert.equal(doc.accessors[0].count, 4)
  assert.equal(doc.accessors[1].count, 6)
  assert.deepEqual(
    [0, 4, 8].map((i) => bin.readFloatLE(i)),
    [-2, 0, -1],
  )
  assert.deepEqual(doc.asset.extras.items, items)
  assert.equal((await sharp(roomLayer(bytes, 'tile-1')).metadata()).width, 130)
  assert.equal(roomLayer(bytes, 'tile-2'), null)
})

test('서버에서 손상·외부 참조·겹친 방과 가구·잘못된 카메라와 이미지·메시를 거절한다', async (t) => {
  const { pack, read } = await job(t)
  await pack()
  const bytes = await read()
  const reject = (buffer) =>
    assert.throws(() => inspectBakedPackage(buffer), { status: 422 })
  reject(Buffer.alloc(bakedLimit + 1))
  reject(bytes.subarray(0, -1))
  const broken = Buffer.from(bytes)
  broken[broken.length - 12] ^= 1
  reject(broken)
  assert.deepEqual(inspectBakedPackage(change(bytes, () => {})), {
    rooms,
    items,
    frame,
  })
  for (const edit of [
    (d) => (d.buffers[0].uri = 'https://example.invalid/model.bin'),
    (d) => (d.nodes[1].extensions = {}),
    (d) => (d.nodes[0].extras.plate.preview = 'data:image/png;base64,AA=='),
    (d) => (d.nodes[0].extras.plate.width = 50000),
    (d) => (d.nodes[0].extras.plate.up = [1, 0, 0]),
    (d) => (d.nodes[0].translation = [0, 0, null]),
    (d) => (d.nodes[0].children = [0]),
    (d) => {
      d.nodes[2].name = d.nodes[2].extras.roomId = 'shop'
      d.nodes[3].name = 'shop-geometry'
    },
    (d) => (d.asset.extras.items[0].room = 'missing'),
    (d) => (d.asset.extras.items[0].id = 'shop'),
    (d) => d.asset.extras.items.push(items[0]),
    (d) => (d.asset.extras.items[0].id = 'constructor'),
    (d) => d.asset.extras.tiles[1].offset--,
    (d) => d.asset.extras.tiles.pop(),
    (d) => (d.bufferViews[1].byteOffset = 0),
    (d) => (d.accessors[0].max[0] = 100),
    (d, b) => b.writeFloatLE(NaN, 0),
    (d, b) => b.writeUInt16LE(700, d.bufferViews[1].byteOffset),
    (d, b) => b.write('ANIM', d.asset.extras.tiles[0].offset + 12),
    (d, b) => b.writeUInt32LE(0xffffffff, d.asset.extras.tiles[0].offset + 21),
  ])
    reject(change(bytes, edit))
})

test('작업 폴더의 크기나 방 범위가 어긋나면 공개 파일을 만들지 않는다', async (t) => {
  const { pack, write, read } = await job(t)
  await write('pick.bin', data.subarray(12))
  await assert.rejects(pack(), /좌표/)
  await write('pick.bin', data)
  await write('pick.json', { rooms: [rows[0], { ...rows[1], offset: 6 }] })
  await assert.rejects(pack(), /범위/)
  await write('frame.json', { ...frame, width: 320, height: 128 })
  await assert.rejects(pack(), /PNG/)
  await assert.rejects(read(), { code: 'ENOENT' })
})
