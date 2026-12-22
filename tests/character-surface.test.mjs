import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { Document, NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'
import { buildCharacter } from '../server/build-character.mjs'
import { surface } from '../server/character-distance.mjs'
import { reach } from '../server/character-surface.mjs'
import { detailLevels, lodInfo } from '../shared/character-levels.mjs'

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const build = async (source, wear) =>
  io.readBinary(
    await buildCharacter(source, { kind: 'model', source: 'test', wear }),
  )
const named = (doc) =>
  new Map(
    doc
      .getRoot()
      .listNodes()
      .filter((n) => n.getMesh())
      .map((n) => [n.getName(), n]),
  )
const parts = (nodes) => nodes.flatMap((n) => n.getMesh().listPrimitives())
const count = (nodes) =>
  parts(nodes).reduce((n, p) => n + p.getIndices().getCount() / 3, 0)

// What `nodes` draw, in the units their meshes are written in.
function drawn(nodes) {
  const positions = []
  const indices = []
  for (const part of parts(nodes)) {
    const start = positions.length / 3
    const position = part.getAttribute('POSITION')
    for (let i = 0; i < position.getCount(); i++)
      positions.push(...position.getElement(i, []))
    for (const i of part.getIndices().getArray()) indices.push(start + i)
  }
  return surface(new Float32Array(positions), new Uint32Array(indices))
}
// Whether every corner, middle and edge of each surface is near the other.
const near = (a, b, limit) =>
  [
    [a, b],
    [b, a],
  ].every(([from, to]) => {
    for (let o = 0, t = from.triangles; o < t.length; o += 9)
      for (const [u, v, w] of [
        [1, 0, 0],
        [0.5, 0.5, 0],
        [0.2, 0.4, 0.4],
      ]) {
        const [x, y, z] = [0, 1, 2].map(
          (c) => u * t[o + c] + v * t[o + 3 + c] + w * t[o + 6 + c],
        )
        if (to.nearest(x, y, z, limit) > limit) return false
      }
    return true
  })
// Edges with a face on one side only, by place.
function openEdges(nodes) {
  const { positions, indices } = drawn(nodes)
  const at = (i) => positions.slice(3 * i, 3 * i + 3).join()
  const faces = new Map()
  for (let i = 0; i < indices.length; i++) {
    const ends = [at(indices[i]), at(indices[i % 3 === 2 ? i - 2 : i + 1])]
    const edge = ends.sort().join('|')
    faces.set(edge, (faces.get(edge) ?? 0) + 1)
  }
  return [...faces].filter(([, n]) => n === 1).map(([edge]) => edge)
}
// Rounding what the file stores moves a place by at most this much.
const rounding = 0.0002

test('거리 측정이 삼각형의 면·변·꼭짓점까지의 거리를 잰다', () => {
  const { nearest } = surface(
    new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    new Uint32Array([0, 1, 2]),
  )
  assert.equal(nearest(0.2, 0.2, 0.5), 0.5)
  assert.equal(nearest(0.5, -2, 0), 2)
  assert.equal(nearest(4, 0, 4), 5)
  assert.ok(Math.abs(nearest(1, 1, 0) - Math.SQRT1_2) < 1e-6)
  assert.equal(nearest(0.2, 0.2, 0.5, 0.4), Infinity)
})

test('정장 입은 두발 기린의 모든 단계가 원본에서 허용 오차 안에 있다', async () => {
  const wear = ['burgundy-tie', 'ivory-shirt', 'navy-blazer', 'navy-slacks']
  const bytes = await fs.readFile(
    'assets-source/characters/riragi-clay/riragi-biped-suit.glb',
  )
  const source = named(await io.readBinary(new Uint8Array(bytes)))
  const [editor, published] = await Promise.all([
    build(bytes, null).then(named),
    build(bytes, wear).then(named),
  ])
  const check = (level, node) => {
    const whole = [
      lodInfo(node)?.of ?? node.getName(),
      ...(node.getExtras().lodCovers ?? []),
    ].map((name) => source.get(name))
    const { error } = detailLevels.find((l) => l.level === level) ?? {
      error: 0,
    }
    const label = node.getName() + ' ' + level
    assert.ok(whole.every(Boolean), label)
    assert.ok(
      near(drawn(whole), drawn([node]), reach * error + rounding),
      label,
    )
    if (level) assert.ok(count([node]) < count(whole), label)
    if (whole.some((n) => parts([n])[0].getAttribute('_CLAY_PROTECT')))
      assert.ok(parts([node]).some((p) => p.getAttribute('_CLAY_PROTECT')))
    // Materials meet without a gap wherever they did before.
    if (!openEdges(whole).length) assert.deepEqual(openEdges([node]), [], label)
  }
  // The editor keeps the authored surface and gets both levels.
  assert.deepEqual(
    [
      ...new Set([...editor.values()].map((n) => lodInfo(n)?.level ?? 0)),
    ].sort(),
    [0, 1, 2],
  )
  for (const node of editor.values()) check(lodInfo(node)?.level ?? 0, node)
  // A publication starts at the first level and has no node for it.
  for (const node of published.values()) {
    assert.notEqual(lodInfo(node)?.level, 1)
    check(lodInfo(node)?.level ?? 1, node)
  }
  assert.ok(!published.has('Wear.plum-shades'))
  for (const id of wear) assert.ok(published.has('Wear.' + id))
})

// A tube around the y axis from `low` to `high`, dense enough to reduce.
function tube(doc, low, high, { rings = 40, around = 48, radius = 0.3 } = {}) {
  const position = []
  const normal = []
  const color = []
  const index = []
  for (let r = 0; r <= rings; r++)
    for (let a = 0; a < around; a++) {
      const angle = (a / around) * 2 * Math.PI
      const y = low + ((high - low) * r) / rings
      position.push(radius * Math.cos(angle), y, radius * Math.sin(angle))
      normal.push(Math.cos(angle), 0, Math.sin(angle))
      // One sharp band of colour half way up.
      color.push(...(r > rings / 2 ? [1, 0, 0] : [0, 0, 1]))
      const b = (a + 1) % around
      if (r < rings) {
        const [p, q] = [r * around, (r + 1) * around]
        index.push(p + a, q + a, p + b, p + b, q + a, q + b)
      }
    }
  const buffer = doc.getRoot().listBuffers()[0] ?? doc.createBuffer()
  const data = (type, values) =>
    doc.createAccessor().setType(type).setArray(values).setBuffer(buffer)
  return doc
    .createPrimitive()
    .setAttribute('POSITION', data('VEC3', new Float32Array(position)))
    .setAttribute('NORMAL', data('VEC3', new Float32Array(normal)))
    .setAttribute('COLOR_0', data('VEC3', new Float32Array(color)))
    .setIndices(data('SCALAR', new Uint32Array(index)))
    .setMaterial(doc.createMaterial('clay'))
}
async function scene(fill) {
  const doc = new Document()
  const root = doc.createScene()
  doc.createBuffer()
  fill(doc, (name, part) => {
    const node = doc
      .createNode(name)
      .setMesh(doc.createMesh(name).addPrimitive(part))
    root.addChild(node)
    return node
  })
  return new NodeIO().writeBinary(doc)
}

test('다른 노드와 맞닿은 경계는 어느 단계에서도 벌어지지 않는다', async () => {
  const nodes = named(
    await build(
      await scene((doc, add) => {
        add('위', tube(doc, 1, 2))
        add('아래', tube(doc, 0, 1))
      }),
      null,
    ),
  )
  const waist = (node) =>
    openEdges([node]).filter((edge) =>
      edge.split('|').every((p) => p.split(',')[1] === '1'),
    )
  assert.equal(waist(nodes.get('위')).length, 48)
  assert.deepEqual(
    waist(nodes.get('위')).sort(),
    waist(nodes.get('아래')).sort(),
  )
  for (const level of [1, 2]) {
    // Both stand in one merged mesh, whose waist is closed.
    const node = nodes.get('LOD' + level + '.위')
    assert.deepEqual(node.getExtras().lodCovers, ['아래'])
    assert.deepEqual(waist(node), [])
  }
  const whole = count([nodes.get('위'), nodes.get('아래')])
  assert.ok(count([nodes.get('LOD2.위')]) < whole / 4)
})

test('오차는 노드의 크기와 관계없이 월드 길이로 재고 색 경계와 핏을 지킨다', async () => {
  const model = (size) =>
    scene((doc, add) => {
      const part = tube(doc, 0, 1 / size, { radius: 0.3 / size })
      const position = part.getAttribute('POSITION')
      const moved = Float32Array.from(position.getArray(), (v, i) =>
        i % 3 === 1 ||
        position.getArray()[3 * Math.floor(i / 3) + 1] * size < 0.7
          ? 0
          : v * 0.2,
      )
      part.addTarget(
        doc
          .createPrimitiveTarget('wide')
          .setAttribute(
            'POSITION',
            doc
              .createAccessor()
              .setType('VEC3')
              .setArray(moved)
              .setBuffer(doc.getRoot().listBuffers()[0]),
          ),
      )
      add('통', part)
        .setScale([size, size, size])
        .getMesh()
        .setExtras({ targetNames: ['wide'] })
    })
  const [metre, centimetre] = await Promise.all(
    [1, 0.01].map(async (size) => named(await build(await model(size), []))),
  )
  const node = metre.get('통')
  assert.equal(count([node]), count([centimetre.get('통')]))
  const [part] = parts([node])
  const [position, color] = ['POSITION', 'COLOR_0'].map((s) =>
    part.getAttribute(s),
  )
  for (let i = 0; i < position.getCount(); i++) {
    const [r] = color.getElement(i, [])
    assert.equal(r > 0.5, position.getElement(i, [])[1] > 0.5)
  }
  const [wide] = part.listTargets()
  assert.deepEqual(node.getMesh().getExtras().targetNames, ['wide'])
  assert.ok(wide.getAttribute('POSITION').getMax([])[0] > 0.055)
  // The widest and narrowest colours keep an edge each, one ring apart.
  const heights = new Set()
  for (let i = 0; i < position.getCount(); i++)
    heights.add(position.getElement(i, [])[1])
  assert.ok(heights.has(0.5))
})
