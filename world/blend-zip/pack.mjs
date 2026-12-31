import { readFileSync, writeFileSync, lstatSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateBytes } from 'gltf-validator'
import sharp from 'sharp'
import { addPlate, fidelity } from '../layers.mjs'
import {
  bakedChecksum,
  bakedLimit,
  checkBakedScene,
  inspectBakedPackage,
} from '../../shared/baked-package.mjs'
import { pickProxy } from './pick.mjs'

// Compare decoded delivery tiles to the original rendered pixels. Include
// both sides of each overlap in the PSNR test, count core pixels only once.
async function verifyPixels(model, { data, width, height, channels }) {
  const end = 20 + model.readUInt32LE(12)
  const doc = JSON.parse(model.toString('utf8', 20, end))
  const { size, gutter, preview } = doc.nodes[0].extras.plate
  const { tiles } = doc.asset.extras
  const columns = Math.ceil(width / size)
  await sharp(Buffer.from(preview, 'base64')).raw().toBuffer()
  let worst = Infinity,
    changed = 0,
    maximum = 0,
    pixels = 0
  for (const [i, { offset, length }] of tiles.entries()) {
    const x = (i % columns) * size,
      y = Math.floor(i / columns) * size
    const left = Math.max(0, x - gutter),
      top = Math.max(0, y - gutter)
    const start = end + 8 + offset
    const decoder = sharp(model.subarray(start, start + length))
    const { data: output, info } = await (
      channels === 4 ? decoder.ensureAlpha() : decoder.removeAlpha()
    )
      .raw()
      .toBuffer({ resolveWithObject: true })
    const source = await sharp(data, { raw: { width, height, channels } })
      .extract({ left, top, width: info.width, height: info.height })
      .raw()
      .toBuffer()
    if (output.length !== source.length)
      throw Error('배경과 타일의 채널 수가 다릅니다.')
    worst = Math.min(worst, fidelity(source, output, info))
    for (let j = 0; j < Math.min(height - y, size); j++) {
      let p = ((y + j - top) * info.width + x - left) * channels
      for (let k = 0; k < Math.min(width - x, size); k++) {
        let diff = 0
        for (let c = 0; c < channels; c++, p++)
          diff = Math.max(diff, Math.abs(output[p] - source[p]))
        if (diff) changed++
        maximum = Math.max(maximum, diff)
        pixels++
      }
    }
  }
  if (pixels !== width * height || !(worst >= 45))
    throw Error('배경 타일의 원본 대조에 실패했습니다.')
  return {
    tiles: tiles.length,
    pixels,
    changedPixels: changed,
    maxChannelError: maximum,
    minimumPsnr: worst === Infinity ? 'lossless' : Number(worst.toFixed(3)),
  }
}

export async function packBakedModel(dir) {
  const read = (name, limit) => {
    const file = join(dir, name)
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > limit)
      throw Error(name + ' 형식과 크기를 확인하세요.')
    return readFileSync(file)
  }
  const json = (name) => JSON.parse(read(name, 1024 * 1024))
  const frame = json('frame.json'),
    pick = json('pick.json'),
    items = json('items.json')
  if (
    !Array.isArray(pick.rooms) ||
    (pick.units && pick.units !== 'vertices') ||
    (pick.format && pick.format !== 'float32le')
  )
    throw Error('선택 메시의 단위나 형식이 다릅니다.')
  const rooms = pick.rooms.map(({ id, label, position }) => ({
    id,
    label,
    position,
  }))
  checkBakedScene(rooms, items, frame)
  const input = read('world.png', 128 * 1024 * 1024)
  if (
    input.length < 33 ||
    input.readUInt32BE(0) !== 0x89504e47 ||
    input.readUInt32BE(4) !== 0x0d0a1a0a
  )
    throw Error('배경에 PNG 파일을 사용하세요.')
  const png = sharp(input, {
    limitInputPixels: 24000000,
    failOn: 'warning',
  })
  const { width, height, depth, format, pages } = await png.metadata()
  if (
    format !== 'png' ||
    depth !== 'uchar' ||
    (pages && pages !== 1) ||
    frame.width !== width ||
    frame.height !== height
  )
    throw Error('정사영 화면 크기와 8비트 PNG를 확인하세요.')
  const { base, ...mesh } = pickProxy(
    read('pick.bin', 2000000 * 36),
    pick.rooms,
    items,
    frame,
  )
  const {
    data,
    info: { channels },
  } = await png.raw().toBuffer({ resolveWithObject: true })
  const raster = { data, width, height, channels }
  const model = await addPlate(base, raster, frame, bakedLimit)
  const { start, hex } = bakedChecksum(model)
  model.write(hex, start, 'ascii')
  inspectBakedPackage(model)
  const { issues } = await validateBytes(model, { maxIssues: 10 })
  if (issues.numErrors) throw Error(JSON.stringify(issues.messages))
  const comparison = await verifyPixels(model, raster)
  writeFileSync(join(dir, 'world.glb'), model)
  return {
    width,
    height,
    bytes: model.length,
    rooms: rooms.length,
    items: items.length,
    ...mesh,
    ...comparison,
    gltfErrors: issues.numErrors,
    gltfWarnings: issues.numWarnings,
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (!process.argv[2]) throw Error('변환할 작업 폴더를 지정하세요.')
  console.log(JSON.stringify(await packBakedModel(resolve(process.argv[2]))))
}
