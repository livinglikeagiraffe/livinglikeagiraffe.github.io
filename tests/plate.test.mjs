import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import sharp from 'sharp'
import { roomLayer } from '../shared/room-layers.mjs'
import { addPlate } from '../world/layers.mjs'
import { visibleTiles } from '../web/plate.js'
import { spread } from '../web/plate-surround.js'
import { validateResult } from '../cloud/glb.mjs'

const bytes = fs.readFileSync(
  new URL(
    '../web/public/data/42ce52e17b0d48bdeaf30123cbeb76de33dce351b4141ccbfbbd4cdc59dcf906.glb',
    import.meta.url,
  ),
)
const parse = (b) => JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)))
const doc = parse(bytes)
const base = roomLayer(bytes, null)
const frame = doc.nodes.find((n) => n.extras?.plate).extras.plate

test('정사영 개정은 판정 메시와 모든 배경 조각을 같은 개정에 보관한다', async () => {
  const ids = (k) =>
    doc.nodes.filter((n) => n.extras?.[k]).map((n) => ({ id: n.extras[k] }))
  assert.equal(ids('roomId').length, 7)
  assert.equal(ids('itemId').length, 127)
  validateResult(base, ids('roomId'), ids('itemId'))
  assert.ok(base.length < 2 * 1024 * 1024 && bytes.length <= 16 * 1024 * 1024)
  assert.equal(parse(base).asset.extras.tiles, undefined)
  assert.equal(roomLayer(base, 'tile-0'), null)
  assert.equal(roomLayer(bytes, 'tile-00'), null)
  assert.equal(roomLayer(bytes, 'tile-48'), null)
  const { width, height, size, gutter } = frame
  const all = visibleTiles(frame, 0, 0, width, height)
  assert.equal(all.length, doc.asset.extras.tiles.length)
  for (const t of all) {
    const image = roomLayer(bytes, t.id)
    assert.equal(image.toString('ascii', 12, 16), 'VP8L')
    const meta = await sharp(image).metadata()
    assert.equal(
      meta.width,
      Math.min(width - t.left, size + gutter + (t.left ? gutter : 0)),
    )
    assert.equal(
      meta.height,
      Math.min(height - t.top, size + gutter + (t.top ? gutter : 0)),
    )
  }
})

test('모바일은 화면과 가까운 조각만 요청하며 보이는 조각을 먼저 읽는다', () => {
  const tiles = visibleTiles(frame, 1276, 741, 2056, 2429)
  assert.ok(tiles.length < 20)
  assert.ok(tiles[0].visible)
  assert.ok(!tiles.at(-1).visible)
  assert.deepEqual(visibleTiles(frame, -800, -800, -500, -500), [])
})

test('경계와 마지막 불완전한 타일까지 원본과 같다', async () => {
  const width = 541,
    height = 513
  const raw = { width, height, channels: 3 }
  const input = Buffer.alloc(width * height * 3)
  for (let i = 0; i < input.length; i++) input[i] = i % 251
  const packed = await addPlate(base, { data: input, ...raw }, {})
  const layer = roomLayer(packed, 'tile-3')
  const crop = await sharp(input, { raw })
    .extract({ left: 510, top: 510, width: 31, height: 3 })
    .raw()
    .toBuffer()
  assert.deepEqual(await sharp(layer).raw().toBuffer(), crop)
})

test('그림 밖 여백은 가장자리 색에서 이어지고 멀어질수록 줄무늬가 없다', () => {
  const width = 40,
    height = 30,
    margin = 40
  // Every other column is bright: stretched outwards it would draw stripes.
  const pixels = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++)
    pixels.set((i % width) % 2 ? [120, 160, 60, 255] : [80, 120, 20, 255], i * 4)
  const out = spread(pixels, width, height, margin)
  const outer = width + 2 * margin
  const red = (x, y) => out[((y + margin) * outer + x + margin) * 4]
  for (let x = 0; x < width; x++) {
    assert.equal(red(x, 0), pixels[x * 4])
    assert.ok(Math.abs(red(x, -10) - red(x + 1, -10)) <= 4)
    assert.ok(Math.abs(red(x, -margin) - red(x + 1, -margin)) <= 2)
    assert.ok(Math.abs(red(x, height + margin - 1) - 100) <= 12)
  }
  for (let i = 3; i < out.length; i += 4) assert.equal(out[i], 255)
})
