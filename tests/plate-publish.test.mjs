import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { roomLayer } from '../shared/room-layers.mjs'
import { addPlate, addRenderedPlate, fidelity } from '../world/layers.mjs'

const parse = (b) => JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)))
const base = roomLayer(
  await fs.readFile(
    new URL(
      '../web/public/data/42ce52e17b0d48bdeaf30123cbeb76de33dce351b4141ccbfbbd4cdc59dcf906.glb',
      import.meta.url,
    ),
  ),
  null,
)
const kind = (image) => image.toString('ascii', 12, 16)

// Soft shading with a little grain, plus one tile of saturated checks that
// chroma subsampling cannot keep.
function picture(width, height, grain = 3) {
  const data = Buffer.alloc(width * height * 3)
  let seed = 1
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      seed = (seed * 48271) % 2147483647
      const checks = x < 512 && y < 512
      for (let k = 0; k < 3; k++)
        data[i++] = checks
          ? ((x + y) % 2 ? [255, 0, 40] : [0, 60, 255])[k]
          : 90 +
            50 * Math.sin(x / 90 + k) +
            40 * Math.cos(y / 70) +
            (seed % (grain + 1))
    }
  return { data, width, height, channels: 3 }
}

async function measure(packed, raster) {
  const { tiles } = parse(packed).asset.extras
  const { size, gutter } = parse(packed).nodes.find((n) => n.extras?.plate)
    .extras.plate
  const { data, ...raw } = raster
  const columns = Math.ceil(raw.width / size)
  return Promise.all(
    tiles.map(async (_, id) => {
      const image = roomLayer(packed, 'tile-' + id)
      const { data: decoded, info } = await sharp(image)
        .raw()
        .toBuffer({ resolveWithObject: true })
      const left = Math.max(0, (id % columns) * size - gutter)
      const top = Math.max(0, Math.floor(id / columns) * size - gutter)
      const source = await sharp(data, { raw })
        .extract({ left, top, width: info.width, height: info.height })
        .raw()
        .toBuffer()
      return {
        kind: kind(image),
        quality: fidelity(source, decoded, info),
      }
    }),
  )
}

test('배경이 한도를 넘으면 넘지 않는 가장 좋은 품질 단계로 낮춘다', async () => {
  const raster = picture(1500, 1100)
  const best = await addPlate(base, raster, {})
  const exact = await measure(best, raster)
  assert.ok(exact.every((t) => t.quality === Infinity && t.kind === 'VP8L'))

  // One byte less than lossless needs is enough to take the next step only.
  const near = await addPlate(base, raster, {}, best.length - 1)
  assert.ok(near.length < best.length)
  const close = await measure(near, raster)
  assert.ok(close.every((t) => t.kind === 'VP8L' && t.quality >= 45))
  assert.ok(close.some((t) => t.quality < Infinity))

  const small = await addPlate(base, raster, {}, base.length + 600_000)
  assert.ok(small.length < near.length)
  const lossy = await measure(small, raster)
  assert.ok(lossy.every((t) => t.quality >= 45))
  assert.ok(lossy.some((t) => t.kind !== 'VP8L'))
  // The checks would fall below the floor, so this tile alone stays lossless.
  assert.equal(lossy[0].kind, 'VP8L')
})

test('가장 낮은 품질로도 한도를 넘으면 발행을 멈춘다', async () => {
  await assert.rejects(
    addPlate(base, picture(700, 600), {}, base.length + 1000),
    /가장 낮은 품질로 줄여도 발행본이 16 MiB를 넘습니다/,
  )
})

test('타일 가장자리의 오차는 전체 평균에 묻히지 않는다', () => {
  const info = { width: 64, height: 64, channels: 3 }
  const source = Buffer.alloc(64 * 64 * 3, 100)
  const shifted = Buffer.from(source)
  for (let y = 0; y < 64; y++) shifted[y * 64 * 3] += 20
  assert.equal(fidelity(source, source, info), Infinity)
  const error = 64 * 400
  const whole = 10 * Math.log10((255 ** 2 * source.length) / error)
  assert.ok(fidelity(source, shifted, info) < whole - 3)
})

test('겹쳐 렌더한 띠에서 남길 행만 이어 원래 배경을 만든다', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'plate-bands-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  assert.equal(await addRenderedPlate(base, dir), base)

  const { data, ...raw } = picture(600, 900)
  const bands = [
    { rendered: [0, 428], kept: [0, 300] },
    { rendered: [172, 728], kept: [300, 600] },
    { rendered: [472, 900], kept: [600, 900] },
  ]
  for (const [i, { rendered, kept }] of bands.entries()) {
    const band = Buffer.from(
      data.subarray(rendered[0] * 1800, rendered[1] * 1800),
    )
    // Mark every row that must be discarded.
    band.fill(0, 0, (kept[0] - rendered[0]) * 1800)
    band.fill(0, (kept[1] - rendered[0]) * 1800)
    await sharp(band, {
      raw: { ...raw, height: rendered[1] - rendered[0] },
    })
      .png()
      .toFile(path.join(dir, `plate-${i}.png`))
  }
  const plan = { span: [6, 9], width: 600, height: 900, bands }
  await fs.writeFile(path.join(dir, 'plate.json'), JSON.stringify(plan))
  const packed = await addRenderedPlate(base, dir)
  assert.ok(
    (await measure(packed, { data, ...raw })).every(
      (tile) => tile.quality === Infinity,
    ),
  )
  const { plate } = parse(packed).nodes.find((n) => n.extras?.plate).extras
  assert.deepEqual([plate.width, plate.height, plate.span], [600, 900, [6, 9]])
  assert.equal(plate.bands, undefined)

  plan.bands[2].rendered[0]++
  await fs.writeFile(path.join(dir, 'plate.json'), JSON.stringify(plan))
  await assert.rejects(addRenderedPlate(base, dir), /크기가 계획과 다릅니다/)
})
