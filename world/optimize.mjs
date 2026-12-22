import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { NodeIO } from '@gltf-transform/core'
import {
  ALL_EXTENSIONS,
  KHRMaterialsUnlit,
  EXTTextureWebP,
} from '@gltf-transform/extensions'
import { dedup, prune, meshopt, weld } from '@gltf-transform/functions'
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'
import validator from 'gltf-validator'
import sharp from 'sharp'
import { addRoomLayers } from './layers.mjs'
import { batchRoomCopies } from './instances.mjs'

// All surfaces sharing a baked image already have their final diffuse colour.
// A glTF unlit material displays it without repeating real-time light evaluation.
async function finishBakedMaterials(doc, visitor, input) {
  const extension = doc.createExtension(KHRMaterialsUnlit)
  const textures = new Set()
  let chart
  for (const material of doc.getRoot().listMaterials()) {
    const texture = material.getEmissiveTexture()
    if (!texture || !material.getExtras().riragiBaked) continue
    textures.add(texture)
    if (material.getExtras().riragiProjection) chart = texture
    if (material.getExtras().studioReceiver) {
      textures.add(material.getBaseColorTexture())
      continue
    }
    const finish = material.getExtras().riragiFinish
    if (finish === 'gloss' || finish === 'matte') {
      material
        .setBaseColorFactor([0, 0, 0, 1])
        .setMetallicFactor(0)
        .setRoughnessFactor(finish === 'gloss' ? 0.22 : 0.88)
      continue
    }
    material.setBaseColorTexture(texture).setBaseColorFactor([1, 1, 1, 1])
    material
      .getBaseColorTextureInfo()
      .setTexCoord(material.getEmissiveTextureInfo().getTexCoord())
    material
      .setEmissiveTexture(null)
      .setEmissiveFactor([0, 0, 0])
      .setExtension('KHR_materials_unlit', extension.createUnlit())
  }
  for (const texture of textures) {
    if (visitor) {
      // Encode once from the original PNG. Do not rescale the UV charts.
      const source = sharp(texture.getImage())
      if (texture === chart) {
        const { width, height } = await source.metadata()
        const depth = await fs.readFile(
          path.join(path.dirname(input), 'surface.depth'),
        )
        if (depth.length !== width * height)
          throw Error('베이크 깊이 크기 오류')
        source.joinChannel(depth, { raw: { width, height, channels: 1 } })
      }
      const webp = await source
        .webp({
          quality: texture === chart ? 96 : 91,
          effort: 5,
          smartSubsample: true,
        })
        .toBuffer()
      doc.createExtension(EXTTextureWebP).setRequired(true)
      texture.setMimeType('image/webp').setImage(webp)
      continue
    }
    const jpeg = await sharp(texture.getImage())
      .jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
      .toBuffer()
    texture.setMimeType('image/jpeg').setImage(jpeg)
  }
  if (!textures.size) extension.dispose()
  return textures.size > 0
}
function identities(doc) {
  return doc
    .getRoot()
    .listNodes()
    .flatMap((node) => {
      const { roomId, itemId } = node.getExtras()
      return roomId ? ['room/' + roomId] : itemId ? ['item/' + itemId] : []
    })
    .sort()
}
export function optimizeEditor(input, output, expectedRooms) {
  return optimize(input, output, expectedRooms, false)
}

export function optimizeVisitor(input, output, expectedRooms) {
  return optimize(input, output, expectedRooms, true)
}

async function optimize(input, output, expectedRooms, visitor) {
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    })
  const doc = await io.read(input)
  const before = identities(doc)
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])
  const baked = await finishBakedMaterials(doc, visitor, input)
  await doc.transform(weld(), dedup())
  if (visitor && baked) batchRoomCopies(doc)
  await doc.transform(
    prune({ keepExtras: true, keepLeaves: true }),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
      // At 12 bits the UV rounding error alone reaches half a 4K texel.
      // Preserve thin edges and keep adjacent triangles on the same chart.
      ...(visitor && baked ? { quantizePosition: 16, quantizeTexcoord: 16 } : {}),
    }),
  )
  let bytes = Buffer.from(await io.writeBinary(doc))
  if (visitor && baked) bytes = await addRoomLayers(bytes, path.dirname(input), expectedRooms)
  const reopened = await io.readBinary(bytes)
  const after = identities(reopened)
  if (
    JSON.stringify(before) !== JSON.stringify(after) ||
    !expectedRooms.every((id) => after.includes('room/' + id)) ||
    !reopened.getRoot().listMeshes().length
  )
    throw Error('최적화 결과의 방과 가구 식별자를 확인하세요.')
  const report = await validator.validateBytes(bytes, {
    maxIssues: 100,
  })
  if (report.issues.numErrors)
    throw Error(
      'GLB 검증 실패 · ' +
        report.issues.messages.find((m) => m.severity === 0)?.message,
    )
  const temp = output + '.' + randomUUID()
  try {
    await fs.writeFile(temp, bytes)
    await fs.rename(temp, output)
  } finally {
    await fs.rm(temp, { force: true })
  }
}
