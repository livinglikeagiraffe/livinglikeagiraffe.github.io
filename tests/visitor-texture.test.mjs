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

test('관람용 압축은 작은 UV 차이와 조명 텍스처의 깊이를 보존한다', async (t) => {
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
  const image = await sharp({
    create: { width: 32, height: 16, channels: 3, background: '#906040' },
  })
    .png()
    .toBuffer()
  const depth = Buffer.from(
    Array.from({ length: 512 }, (_, i) => 4 + (i % 248)),
  )
  await fs.writeFile(path.join(dir, 'surface.depth'), depth)
  const texture = doc.createTexture().setMimeType('image/png').setImage(image)
  const material = doc
    .createMaterial()
    .setExtras({
      riragiBaked: true,
      riragiProjection: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    })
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
  const alpha = await sharp(result.listTextures()[0].getImage())
    .extractChannel('alpha')
    .raw()
    .toBuffer()
  assert.deepEqual(alpha, depth)
})
