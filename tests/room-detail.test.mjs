import test from 'node:test'
import assert from 'node:assert/strict'
import { roomDetail } from '../web/room-detail.js'
import { setImmediate as flush } from 'node:timers/promises'
import fs from 'node:fs'
import { roomLayer } from '../shared/room-layers.mjs'
import { layerResponse } from '../cloud/room-layers.mjs'
import { validateResult } from '../cloud/glb.mjs'
import sharp from 'sharp'
import { createHash } from 'node:crypto'

const frames = new Map([
  ['a', [1]],
  ['b', [2]],
  ['c', [3]],
])
test('이동 중 확대 전송을 취소하고 정지 후 마지막 방만 올린다', async () => {
  const pending = new Map(),
    drawn = [],
    released = []
  const cache = roomDetail(
    frames,
    (id, signal) =>
      new Promise((resolve) => pending.set(id, { signal, resolve })),
    async ({ id }) => {
      drawn.push(id)
      return {
        dispose() {
          released.push(id)
        },
      }
    },
    () => {},
  )
  cache.select('a')
  cache.select('b')
  assert.ok(pending.get('a').signal.aborted)
  for (const [id, { resolve }] of pending) resolve({ id, size: 4 })
  await flush()
  cache.tick(10, 'move', true)
  cache.tick(120, 'stop', false)
  cache.tick(200, 'stop', false)
  assert.deepEqual(drawn, [])
  cache.tick(225, 'stop', false)
  await flush()
  assert.deepEqual(drawn, ['b'])
  assert.deepEqual(cache.state.frame, [2])
  cache.select(null)
  assert.equal(cache.state.texture, null)
  assert.deepEqual(released, ['b'])
  cache.dispose()
})

test('캐시 한도와 확대 실패, 디코딩 도중 이동해도 기본 장면을 유지한다', async () => {
  const calls = [],
    closed = []
  let done
  const cache = roomDetail(
    frames,
    async (id) => {
      calls.push(id)
      if (id === 'c') throw Error('offline')
      return { id, size: 3 }
    },
    async ({ id }) => {
      if (id === 'b') await new Promise((r) => (done = r))
      return {
        dispose() {
          closed.push(id)
        },
      }
    },
    () => {},
    5,
  )
  cache.tick(0, 'still', false)
  for (const id of ['a', null, 'a', 'b', 'c', 'a']) {
    cache.select(id)
    await flush()
    cache.tick(performance.now() + 200, 'still', false)
    await flush()
    if (id === 'c') assert.equal(cache.state.texture, null)
  }
  done()
  await flush()
  assert.deepEqual(calls, ['a', 'b', 'c', 'a'])
  assert.deepEqual(cache.state.frame, [1])
  assert.deepEqual(closed, ['a', 'a', 'b'])
  cache.dispose()
})

test('전체 발행본과 기본 장면은 같은 방·가구를 가지며 확대 데이터만 분리된다', async () => {
  const dir = new URL('../web/public/data/', import.meta.url)
  const bytes = fs.readFileSync(
    new URL(
      '509cd24027339c08d9bc810aadcf6b34b37a23e04b33a5d3a98f52bad6b123a3.glb',
      dir,
    ),
  )
  const parse = (b) => JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)))
  const doc = parse(bytes)
  const ids = (k) =>
    doc.nodes.filter((n) => n.extras?.[k]).map((n) => ({ id: n.extras[k] }))
  const rooms = ids('roomId'),
    items = ids('itemId')
  assert.equal(rooms.length, 7)
  assert.equal(items.length, 127)
  assert.ok(bytes.length <= 16 * 1024 * 1024)
  const base = roomLayer(bytes, null)
  assert.ok(base.length < 10.5e6)
  assert.equal(parse(base).asset.extras?.roomLayerStart, undefined)
  validateResult(base, rooms, items)
  assert.deepEqual(roomLayer(base, null), base)
  const hashes = new Set()
  for (const { id } of rooms) {
    const layer = roomLayer(bytes, id)
    const { width, height, hasAlpha } = await sharp(layer).metadata()
    assert.ok(hasAlpha && width <= 2304 && height <= 2304)
    hashes.add(createHash('sha256').update(layer).digest('hex'))
    assert.equal(roomLayer(base, id), null)
    const frame = parse(base).nodes.find((n) => n.extras?.roomId === id).extras
      .roomLight.frame
    assert.equal(frame.length, 12)
    assert.ok(frame.every(Number.isFinite))
  }
  assert.equal(hashes.size, rooms.length)
  const res = await layerResponse(new Response(bytes), 'missing')
  assert.equal(res.status, 404)
  const preview = await layerResponse(new Response(bytes), rooms[0].id)
  assert.equal(preview.headers.get('cache-control'), 'private, no-store')
  assert.equal(preview.headers.get('content-type'), 'image/webp')
})
