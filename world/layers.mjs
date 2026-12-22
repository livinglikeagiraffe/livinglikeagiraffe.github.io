import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { withRoomLayers } from '../shared/room-layers.mjs'

const maxBytes = 16 * 1024 * 1024
const size = 512,
  gutter = 2,
  padding = 320
// Phones show only this preview in the overview, about 1040 to 1270 physical
// pixels wide.
const previewEdge = 1280

// Best first. The whole picture moves down one step at a time until it fits.
// A tile that a step would push below the floor keeps its previous image.
const steps = [
  { lossless: true, effort: 4 },
  { nearLossless: true, quality: 80, effort: 4 },
  { nearLossless: true, quality: 60, effort: 4 },
  { nearLossless: true, quality: 40, effort: 4 },
  { quality: 98, smartSubsample: true, effort: 4 },
  { quality: 94, smartSubsample: true, effort: 4 },
]
// Decibels. Applies to the whole tile and to its rim alone: two tiles that
// both stay this close to the source cannot show a line where they meet.
const floor = 45
const rim = 2 * gutter

function psnr(error, count) {
  return error ? 10 * Math.log10((255 ** 2 * count) / error) : Infinity
}

export function fidelity(source, decoded, { width, height, channels }) {
  let error = 0,
    rimError = 0,
    rimCount = 0
  for (let y = 0, i = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const outer = x < rim || y < rim || x >= width - rim || y >= height - rim
      for (let k = 0; k < channels; k++, i++) {
        const d = (source[i] - decoded[i]) ** 2
        error += d
        if (outer) {
          rimError += d
          rimCount++
        }
      }
    }
  return Math.min(psnr(error, source.length), psnr(rimError, rimCount))
}

function cut({ data, ...raw }) {
  const { width, height } = raw
  const tiles = []
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size) {
      const left = Math.max(0, x - gutter),
        top = Math.max(0, y - gutter)
      tiles.push({
        source: sharp(data, { raw }).extract({
          left,
          top,
          width: Math.min(width, x + size + gutter) - left,
          height: Math.min(height, y + size + gutter) - top,
        }),
        image: null,
      })
    }
  return tiles
}

// Reopen the actual delivery bytes. Keep the better, earlier image when this
// step falls below the floor or saves nothing.
async function encode({ source, image }, step) {
  const { data, info } = await source
    .clone()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const next = await source.clone().webp(step).toBuffer()
  if (image && next.length >= image.length) return { source, image }
  const decoder = sharp(next)
  if (info.channels === 4) decoder.ensureAlpha()
  const quality = fidelity(data, await decoder.raw().toBuffer(), info)
  if (quality >= (step.lossless ? Infinity : floor))
    return { source, image: next }
  if (!image) throw Error('원본과 타일 색상이 다릅니다.')
  return { source, image }
}

// A shared two-pixel gutter prevents bilinear filtering from sampling the
// preview at joins.
export async function addPlate(base, raster, frame, limit = maxBytes) {
  const { data, ...raw } = raster
  const preview = await sharp(data, { raw })
    .resize({
      width: previewEdge,
      height: previewEdge,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .extend({
      top: padding,
      bottom: padding,
      left: padding,
      right: padding,
      extendWith: 'copy',
    })
    .webp({ quality: 90 })
    .toBuffer()
  const plate = {
    ...frame,
    width: raw.width,
    height: raw.height,
    size,
    gutter,
    preview: preview.toString('base64'),
    padding,
  }
  let tiles = cut(raster)
  for (const step of steps) {
    tiles = await Promise.all(tiles.map((tile) => encode(tile, step)))
    const result = withRoomLayers(base, tiles, plate)
    if (result.length <= limit) return result
  }
  throw Error(
    '배경을 허용하는 가장 낮은 품질로 줄여도 발행본이 16 MiB를 넘습니다.',
  )
}

// Rows overlap where the worker rendered past a cut. Join only the kept ones.
async function readRaster(dir, { width, height, bands }) {
  const parts = []
  let channels
  for (const [index, { rendered, kept }] of bands.entries()) {
    const { data, info } = await sharp(path.join(dir, `plate-${index}.png`))
      .raw()
      .toBuffer({ resolveWithObject: true })
    if (info.width !== width || info.height !== rendered[1] - rendered[0])
      throw Error('배경 렌더의 크기가 계획과 다릅니다.')
    channels = info.channels
    const row = width * channels
    parts.push(
      data.subarray(
        (kept[0] - rendered[0]) * row,
        (kept[1] - rendered[0]) * row,
      ),
    )
  }
  return { data: Buffer.concat(parts), width, height, channels }
}

export async function readPlan(dir) {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, 'plate.json')))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

// Only an orthographic publication leaves a plan beside its meshes.
export async function addRenderedPlate(base, dir) {
  const plan = await readPlan(dir)
  if (!plan) return base
  const { bands, width, height, ...frame } = plan
  return addPlate(base, await readRaster(dir, plan), frame)
}
