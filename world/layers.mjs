import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { withRoomLayers } from '../shared/room-layers.mjs'

async function encode(dir, id, quality) {
  const folder = path.join(dir, 'detail-' + id)
  let frame
  try {
    frame = JSON.parse(await fs.readFile(path.join(folder, 'frame.json')))
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
  const source = sharp(path.join(folder, 'light.png'))
  const { width, height } = await source.metadata()
  const depth = await fs.readFile(path.join(folder, 'surface.depth'))
  if (
    depth.length !== width * height ||
    frame.length !== 12 ||
    !frame.every(Number.isFinite)
  )
    throw Error('확대 조명 좌표 오류')
  // Independent alpha stores the depth code exactly, including near silhouettes.
  const image = await source
    .joinChannel(depth, { raw: { width, height, channels: 1 } })
    .webp({ quality, effort: 5, smartSubsample: true, alphaQuality: 100 })
    .toBuffer()
  // Reopen the actual delivery bytes. A changed depth byte can expose
  // the surface behind a sign even if the colour comparison looks good.
  const decoded = await sharp(image).raw().toBuffer()
  const rgb = await sharp(path.join(folder, 'light.png'))
    .removeAlpha()
    .raw()
    .toBuffer()
  let error = 0
  for (let i = 0; i < depth.length; i++) {
    if (decoded[i * 4 + 3] !== depth[i])
      throw Error(id + ' 확대 조명 깊이 손실')
    for (let k = 0; k < 3; k++)
      error += (decoded[i * 4 + k] - rgb[i * 3 + k]) ** 2
  }
  const psnr = 10 * Math.log10((255 ** 2 * rgb.length) / error)
  if (psnr < 32) console.warn(id + ' 확대 조명 색상 압축 확인 필요', psnr)
  return { id, image, frame }
}

// Read the final Blender display pixels exactly once. A shared two-pixel
// gutter prevents bilinear filtering from sampling the preview at joins.
export async function addPlate(base, file, frame) {
  const {
    data,
    info: { width, height, channels },
  } = await sharp(file).raw().toBuffer({ resolveWithObject: true })
  const raw = { width, height, channels }
  const preview = await sharp(data, { raw })
    .resize({
      width: 960,
      height: 960,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .extend({
      top: 320,
      bottom: 320,
      left: 320,
      right: 320,
      extendWith: 'copy',
    })
    .webp({ quality: 90 })
    .toBuffer()
  const size = 512,
    gutter = 2,
    layers = []
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size) {
      const left = Math.max(0, x - gutter),
        top = Math.max(0, y - gutter)
      const region = {
        left,
        top,
        width: Math.min(width, x + size + gutter) - left,
        height: Math.min(height, y + size + gutter) - top,
      }
      const source = sharp(data, { raw }).extract(region)
      const image = await source
        .clone()
        .webp({ lossless: true, effort: 4 })
        .toBuffer()
      const decoder = sharp(image)
      if (channels === 4) decoder.ensureAlpha()
      const decoded = await decoder.raw().toBuffer()
      const pixels = await source.raw().toBuffer()
      if (!pixels.equals(decoded)) throw Error('원본과 타일 색상이 다릅니다.')
      layers.push({ image })
    }
  const result = withRoomLayers(base, layers, {
    ...frame,
    width,
    height,
    size,
    gutter,
    preview: preview.toString('base64'),
    padding: 320,
  })
  if (result.length > 16 * 1024 * 1024)
    throw Error('무손실 배경을 포함한 발행본이 16 MiB를 넘었습니다.')
  return result
}

export async function addRoomLayers(base, dir, rooms) {
  let frame
  try {
    frame = JSON.parse(await fs.readFile(path.join(dir, 'plate.json')))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  if (frame) return addPlate(base, path.join(dir, 'plate.png'), frame)

  // Preserve resolution and depth across all rooms. Respect the existing
  // helper upload limit, including future scenes with additional rooms.
  for (const quality of [97, 94, 90, 85]) {
    const layers = []
    for (const id of rooms) {
      const layer = await encode(dir, id, quality)
      if (layer) layers.push(layer)
    }
    if (!layers.length) return base
    const bytes = withRoomLayers(base, layers)
    if (bytes.length <= 16 * 1024 * 1024) return bytes
  }
  throw Error('확대 조명을 포함한 발행본이 16 MiB를 넘었습니다.')
}
