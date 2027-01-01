import assert from 'node:assert/strict'
import test from 'node:test'
import { archive } from './zip-fixture.mjs'
import { validateWebPackage } from '../shared/web-package.mjs'
import { inspectWebZip } from '../web/studio/web-zip.js'
import { webPackageFixture } from './web-package-fixture.mjs'

function entries() {
  const { metadata, bytes } = webPackageFixture()
  return [
    ...Object.entries(metadata).map(([key, value]) => ({
      path: key + '.json',
      data: Buffer.from(JSON.stringify(value)),
    })),
    ...['Standard', 'Meshopt'].flatMap((variant) =>
      Object.keys(metadata.manifest[variant]).map((name) => ({
        path: variant + '/' + name,
        data: bytes,
      })),
    ),
    { path: 'RirajiWeb.mjs', data: Buffer.from('throw Error()') },
  ]
}

test('웹 ZIP에서 목록 세 개와 웹 합본만 전송하고 진행률을 알린다', async () => {
  for (const method of [0, 8]) {
    const files = entries()
    if (method === 0)
      for (const entry of files) entry.path = 'web/' + entry.path
    const updates = []
    const { metadata, model } = await inspectWebZip(archive(files, method), {
      onProgress: (n) => updates.push(n),
    })
    assert.deepEqual(Object.keys(metadata).sort(), [
      'cameras',
      'items',
      'manifest',
    ])
    assert.equal(model.type, 'model/gltf-binary')
    assert.deepEqual(
      Buffer.from(await model.arrayBuffer()),
      files.find((e) => e.path.endsWith('Meshopt/Riraji_v42.glb')).data,
    )
    assert.equal(updates[0], 0)
    assert.equal(updates.at(-1), 100)
    assert.ok(
      updates.length > 2 && updates.every((n, i) => !i || n > updates[i - 1]),
    )
  }
})

test('경로와 중복, 암호, 링크, ZIP 및 압축 해제 용량을 제한한다', async () => {
  for (const path of [
    '../bad',
    '../manifest.json',
    './extra',
    '/absolute',
    'c:\\folder',
    'sub//extra',
    '%2e%2e/file',
    'ITEMS.json',
  ]) {
    await assert.rejects(
      inspectWebZip(archive([...entries(), { path, data: Buffer.alloc(1) }])),
      /파일 이름/,
    )
  }
  for (const forbidden of [
    { flags: 1 },
    { mode: 0xa0000000 },
    { size: 113 * 1024 * 1024 },
  ]) {
    const files = entries()
    Object.assign(files[0], forbidden)
    await assert.rejects(inspectWebZip(archive(files)), { status: 400 })
  }
  const huge = entries()
  for (const file of huge.slice(3, 6)) file.size = 111 * 1024 * 1024
  await assert.rejects(inspectWebZip(archive(huge)), /용량/)
  await assert.rejects(inspectWebZip({ size: 161 * 1024 * 1024 }), /160/)
})

test('손상된 목록·모델, 파일 누락, 가짜 크기 및 잘린 ZIP을 거부한다', async () => {
  for (const change of [
    (files) => files.splice(0, 1),
    (files) => files.splice(3, 1),
    (files) => files.splice(6, 1),
    (files) => (files[1].data = Buffer.from('{')),
    (files) => (files[1].size = 1),
    (files) => (files[3].crc = 0),
    (files) => (files[6].crc = 0),
  ]) {
    const files = entries()
    change(files)
    await assert.rejects(inspectWebZip(archive(files)), { status: 400 })
  }
  const file = archive(entries())
  await assert.rejects(inspectWebZip(file.slice(0, -1)), /손상/)
  const tampered = new Blob([file.slice(0, 30), 'X', file.slice(31)])
  await assert.rejects(inspectWebZip(tampered), /손상/)
})

test('검사 도중 취소하면 모델을 반환하지 않는다', async () => {
  const controller = new AbortController()
  const onProgress = (n) => {
    if (n > 0) controller.abort()
  }
  await assert.rejects(
    inspectWebZip(archive(entries()), {
      signal: controller.signal,
      onProgress,
    }),
    { name: 'AbortError' },
  )
})

test('서버 측 검사는 전달된 바이트만 사용하고 방과 카메라를 대조한다', () => {
  const { metadata, bytes } = webPackageFixture(['shop', 'release'])
  const model = validateWebPackage(metadata, bytes)
  assert.deepEqual(
    model.rooms.map((r) => [r.id, r.name, r.center]),
    [
      ['shop', '편집샵', [6, 0, -6]],
      ['release', '출시 파티', [18, 0, -6]],
    ],
  )
  assert.equal(Object.keys(model.cameras).length, 3)
  assert.equal(Object.keys(model.items).length, 2)
  for (const change of [
    (data) => delete data.cameras['00_World'],
    (data) => delete data.cameras['02_Release'],
    (data) => (data.cameras['00_World'].aspect = Number.MIN_VALUE),
    (data) => (data.cameras['00_World'].shiftX = 30),
    (data) => (data.cameras['01_Shop'].up = [0, -0.8, -0.6]),
    (data) => data.manifest.Meshopt['Riraji_v42.glb'].bytes++,
    (data) => (data.items['shop-table'].room = 'release'),
    (data) => (data.items['shop-table'].move = [0, Infinity]),
    (data) => delete data.items['release-table'],
    (data) => (data.items['release-table'].uri = 'https://invalid.test'),
    (data) => (data.items.extra = 'x'.repeat(512 * 1024)),
  ]) {
    const copy = structuredClone(metadata)
    change(copy)
    assert.throws(() => validateWebPackage(copy, bytes), { status: 400 })
  }
  assert.throws(() => validateWebPackage(metadata, bytes.subarray(1)), {
    status: 400,
  })
})

test('서버에서 외부 참조·확장·점유량·좌표·순환 및 손상된 메시를 다시 확인한다', () => {
  for (const edit of [
    (doc) => (doc.buffers[0].uri = 'https://invalid.test/a'),
    (doc) => doc.images.push({ uri: 'data:image/svg+xml,example' }),
    (doc) => (doc.materials[0].extras = { roomId: 'forged' }),
    (doc) => (doc.nodes[0].extras.roomLight = 'forged'),
    (doc) => doc.extensionsRequired.push('unsupported'),
    (doc) => (doc.materials[0].extensions = { EXT_meshopt_compression: {} }),
    (doc) =>
      (doc.buffers[1].extensions.EXT_meshopt_compression.uri =
        'https://invalid.test'),
    (doc) =>
      (doc.bufferViews[1].extensions.EXT_meshopt_compression.byteOffset = 0),
    (doc) => (doc.nodes[0].matrix[0] = 0),
    (doc) => (doc.nodes[0].matrix[15] = 0),
    (doc) => (doc.nodes[0].extras.cellSize = 'secret'),
    (doc) => (doc.nodes[0].extras.boundsXY = [1, 0, 0, 0]),
    (doc) => (doc.nodes[0].children = [doc.nodes.push({ children: [1] }) - 1]),
    (doc) => (doc.buffers[1].byteLength = 256 * 1024 * 1024),
    (doc) =>
      (doc.bufferViews[0].extensions.EXT_meshopt_compression.byteOffset = 1e8),
    (doc) => (doc.accessors[0].count = 1e8),
    (doc) => (doc.nodes[0].children = [0]),
    (doc) => (doc.nodes[0].matrix[3] = null),
    (doc) => (doc.nodes[1].extras.itemId = 'missing'),
    (doc) => (doc.nodes[0].extras.roomId = 'unknown'),
    (doc) => doc.scenes[0].nodes.push(0),
    (doc) => (doc.meshes[0].primitives[0].attributes.POSITION = -1),
    (_doc, bin) => bin.fill(0),
  ]) {
    const { metadata, bytes } = webPackageFixture(['shop'], edit)
    assert.throws(() => validateWebPackage(metadata, bytes), { status: 400 })
  }
})

test('포함된 정적 이미지만 허용하고 과대 해상도, 추가 프레임과 중복 텍스처를 거부한다', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
    'base64',
  )
  const check = (edit) => {
    const { metadata, bytes } = webPackageFixture(['shop'], edit, png)
    validateWebPackage(metadata, bytes)
  }
  check()
  for (const edit of [
    (doc, bin) =>
      bin.writeUInt32BE(0x7fffffff, doc.bufferViews.at(-1).byteOffset + 16),
    (doc, bin) => bin.write('acTL', doc.bufferViews.at(-1).byteOffset + 37),
    (doc) => doc.textures.push({ source: 0, sampler: 0 }),
    (doc) => (doc.images[0].mimeType = 'image/svg+xml'),
    (doc) => (doc.images[0].uri = 'https://invalid.test/texture'),
  ])
    assert.throws(() => check(edit), { status: 400 })
})

test('최상위 Blender 원본 하나면 ZIP 이름과 무관하게 원래 바이트를 전송한다', async () => {
  for (const method of [0, 8]) {
    const bytes = archive(
      [{ path: '원본.blend', data: Buffer.from('source') }],
      method,
    )
    const file = new File([bytes], 'any-name.zip', { type: 'application/zip' })
    const { source, model } = await inspectWebZip(file)
    assert.equal(model, undefined)
    assert.equal(source.type, 'application/octet-stream')
    assert.deepEqual(await source.arrayBuffer(), await bytes.arrayBuffer())
  }
})

test('여러 원본·혼합 ZIP, 숨은 파일, 압축 해제 한도 초과는 전송하지 않는다', async () => {
  const source = { path: 'source.blend', data: Buffer.from('sample') }
  for (const invalid of [
    [source, { ...source, path: 'another.blend' }],
    [source, ...entries()],
    [{ ...source, path: 'wrapper/source.blend' }],
    [{ ...source, path: '.hidden.blend' }],
    [{ ...source, size: 513 * 1024 ** 2 }],
    [{ ...source, flags: 1 }],
  ])
    await assert.rejects(inspectWebZip(archive(invalid)), { status: 400 })
})
