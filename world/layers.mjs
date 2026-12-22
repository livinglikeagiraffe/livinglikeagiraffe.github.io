import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { withRoomLayers } from '../shared/room-layers.mjs'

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

// Only an orthographic publication leaves a plate beside its meshes.
export async function addRenderedPlate(base, dir) {
  let frame
  try {
    frame = JSON.parse(await fs.readFile(path.join(dir, 'plate.json')))
  } catch (error) {
    if (error.code === 'ENOENT') return base
    throw error
  }
  return addPlate(base, path.join(dir, 'plate.png'), frame)
}
