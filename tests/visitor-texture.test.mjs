import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import sharp from 'sharp'
import { optimizeVisitor } from '../world/optimize.mjs'

test('관람용 압축은 작은 UV 차이와 조명 텍스처의 크기와 색을 보존한다', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'visitor-chart-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const raw = path.join(dir, 'raw.glb')
  const output = path.join(dir, 'world.glb')
  const doc = new Document()
  const buffer = doc.createBuffer()
  const accessor = (type, values) =>
    doc
      .createAccessor()
      .setType(type)
      .setBuffer(buffer)
      .setArray(new Float32Array(values))
  // A flat texture would be folded into the material colour.
  const pixels = Buffer.from(
    Array.from({ length: 1536 }, (_, i) => 60 + 40 * (i % 3) + (i % 96)),
  )
  const image = await sharp(pixels, {
    raw: { width: 32, height: 16, channels: 3 },
  })
    .png()
    .toBuffer()
  const texture = doc.createTexture().setMimeType('image/png').setImage(image)
  const material = doc
    .createMaterial()
    .setExtras({ riragiBaked: true })
    .setEmissiveTexture(texture)
    .setEmissiveFactor([1, 1, 1])
  const primitive = doc
    .createPrimitive()
    .setMaterial(material)
    .setAttribute('POSITION', accessor('VEC3', [0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setAttribute(
      'TEXCOORD_0',
      accessor('VEC2', [0.25, 0, 0.25006, 0, 0.25, 1]),
    )
  doc
    .createScene()
    .addChild(
      doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive)),
    )
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
  await io.write(raw, doc)
  await optimizeVisitor(raw, output, [])
  const result = (await io.read(output)).getRoot()
  const uv = result
    .listMeshes()[0]
    .listPrimitives()[0]
    .getAttribute('TEXCOORD_0')
  const u = Array.from({ length: 3 }, (_, i) => uv.getElement(i, [])[0])
  assert.ok(Math.abs(Math.max(...u) - Math.min(...u) - 0.00006) < 1 / 65535)
  const { data, info } = await sharp(result.listTextures()[0].getImage())
    .raw()
    .toBuffer({ resolveWithObject: true })
  assert.deepEqual([info.width, info.height, info.channels], [32, 16, 3])
  for (let i = 0; i < data.length; i++)
    assert.ok(Math.abs(data[i] - pixels[i]) <= 4)
})
