import test from 'node:test'
import assert from 'node:assert/strict'
import { Document } from '@gltf-transform/core'
import { modelFacts } from '../shared/character-library.mjs'
import { characterSheet } from '../shared/character-sheet.mjs'

function model(nodes) {
  const doc = new Document()
  const scene = doc.createScene()
  const skin = doc.createSkin().addJoint(doc.createNode('Hips'))
  const other = doc.createSkin().addJoint(doc.createNode('Elsewhere'))
  for (const [name, options = {}] of nodes) {
    const node = doc.createNode(name).setExtras(options.extras ?? {})
    if (options.skin !== null)
      node.setSkin(options.skin === 'other' ? other : skin)
    scene.addChild(node)
  }
  return doc
}

test('모델의 축소 단계를 이름과 사용자 속성에서 읽는다', () => {
  const facts = modelFacts(
    model([
      ['Body'],
      ['Wear.Cape'],
      ['LOD1.Body'],
      ['LOD2.Body'],
      ['LOD1.Wear.Cape'],
      ['Body.far', { extras: { lod: 2, lodOf: 'Wear.Cape' } }],
    ]),
  )
  assert.deepEqual(facts.lods, [
    { level: 1, of: 'Body', node: 'LOD1.Body' },
    { level: 2, of: 'Body', node: 'LOD2.Body' },
    { level: 1, of: 'Wear.Cape', node: 'LOD1.Wear.Cape' },
    { level: 2, of: 'Wear.Cape', node: 'Body.far' },
  ])
  assert.deepEqual(facts.lodOrphans, [])
  // A reduced level of a wearable is not a wearable of its own.
  assert.deepEqual(
    facts.wearables.map((w) => w.nodes),
    [['Wear.Cape']],
  )
})

test('원본이 없거나 골격이 다른 축소 단계는 쓰지 않고 따로 알린다', () => {
  const facts = modelFacts(
    model([
      ['Body'],
      ['LOD1.Tail'],
      ['LOD1.Body', { skin: 'other' }],
      ['LOD3.Body'],
      ['LOD2.LOD1.Body'],
    ]),
  )
  assert.deepEqual(facts.lods, [])
  assert.deepEqual(facts.lodOrphans, [
    'LOD1.Tail',
    'LOD1.Body',
    'LOD2.LOD1.Body',
  ])
})

test('합친 축소 단계 하나가 여러 노드를 대신한다', async () => {
  const merged = (covers) => ['LOD1.Body', { extras: { lodCovers: covers } }]
  const parts = [['Body'], ['Ear.L', { skin: null }], ['Eye.L', { skin: null }]]
  const lod = {
    level: 1,
    of: 'Body',
    node: 'LOD1.Body',
    covers: ['Ear.L', 'Eye.L'],
  }
  assert.deepEqual(modelFacts(model([...parts, merged('Ear.L, Eye.L')])).lods, [
    lod,
  ])
  assert.deepEqual(
    modelFacts(model([...parts, merged(['Ear.L', 'Eye.L'])])).lods,
    [lod],
  )
  // A covered node that the model does not have makes the level unusable.
  const missing = modelFacts(model([...parts, merged('Ear.L, Tail')]))
  assert.deepEqual(missing.lods, [])
  assert.deepEqual(missing.lodOrphans, ['LOD1.Body'])

  // A covered part draws nothing from that level on.
  const { levelNode } = await import('../web/characters/model-parts.js')
  const covered = new Map([[1, null]])
  assert.equal(levelNode('ear', covered, 0), 'ear')
  assert.equal(levelNode('ear', covered, 1), null)
  assert.equal(levelNode('ear', covered, 2), null)
})

test('축소 단계가 없는 모델은 그대로 읽히고 공개 목록은 단계를 함께 싣는다', () => {
  assert.deepEqual(modelFacts(model([['Body']])).lods, [])
  const lods = [{ level: 1, of: 'Body', node: 'LOD1.Body' }]
  const layout = {
    characters: [
      { id: 'a', model: 'm' },
      { id: 'b', model: 'old' },
    ],
  }
  const sheet = characterSheet(layout, {
    fallback: 'm',
    motions: [],
    models: [
      { id: 'm', file: 'f1', wearables: [], lods },
      // An entry recorded before reduced levels existed.
      { id: 'old', file: 'f0', wearables: [] },
    ],
  })
  assert.deepEqual(sheet.models.m.lods, lods)
  assert.deepEqual(sheet.models.old.lods, [])
})

test('오차가 화면에서 0.3px을 넘지 않는 가장 거친 단계를 고르고 경계의 10% 안에서는 유지한다', async () => {
  const { levelFor, screenPolicy } = await import('../web/characters/policy.js')
  const { detailLevels } = await import('../shared/character-levels.mjs')
  // Pixels per metre at which a level's error is exactly 0.3px.
  const [fine, coarse] = detailLevels.map(({ error }) => 0.3 / error)
  assert.equal(levelFor(coarse * 0.99), 2)
  assert.equal(levelFor(coarse * 1.01), 1)
  assert.equal(levelFor(fine * 1.01), 0)
  // Zooming out: coarser only once 10% past a boundary.
  assert.equal(levelFor(fine * 0.95, 0), 0)
  assert.equal(levelFor(fine * 0.89, 0), 1)
  assert.equal(levelFor(coarse * 0.95, 1), 1)
  assert.equal(levelFor(coarse * 0.89, 1), 2)
  // Zooming back in: the same on the other side.
  assert.equal(levelFor(coarse * 1.05, 2), 2)
  assert.equal(levelFor(coarse * 1.11, 2), 1)
  assert.equal(levelFor(fine * 1.05, 1), 1)
  assert.equal(levelFor(fine * 1.11, 1), 0)
  // A jump across both boundaries lands on the right level at once.
  assert.equal(levelFor(fine * 2, 2), 0)
  assert.equal(levelFor(1, 0), 2)

  // Every scene has the one rule: a character's own size counts, how many
  // there are and which one is worked on do not.
  const world = { onScreen: () => true, pixelsPerMetre: () => fine }
  for (const options of [undefined, { stream: true }]) {
    const policy = screenPolicy(world, options)
    assert.equal(policy.level(1), 1)
    assert.equal(policy.level(1.2), 0)
    assert.equal(policy.level(0.2), 2)
  }
})

test('부위마다 그 단계의 메시를, 없으면 더 자세한 단계나 원본을 그린다', async () => {
  const { levelNode } = await import('../web/characters/model-parts.js')
  const both = new Map([
    [1, 'lod1'],
    [2, 'lod2'],
  ])
  assert.equal(levelNode('body', both, 0), 'body')
  assert.equal(levelNode('body', both, 1), 'lod1')
  assert.equal(levelNode('body', both, 2), 'lod2')
  assert.equal(levelNode('cape', new Map([[1, 'cape1']]), 2), 'cape1')
  assert.equal(levelNode('eye', new Map([[2, 'eye2']]), 1), 'eye')
  assert.equal(levelNode('flower', new Map(), 2), 'flower')
})

test('입은 옷만 보이고 가린 살은 빠지며, 축소 단계는 원본을 따른다', async () => {
  const { visibility } = await import('../web/characters/model-parts.js')
  const shows = visibility({
    wearables: [{ id: 'cape', nodes: ['Wear.Cape'], coveredSkin: ['Arm'] }],
    lods: [
      { level: 1, of: 'Body', node: 'LOD1.Body', covers: ['Eye'] },
      { level: 1, of: 'Wear.Cape', node: 'LOD1.Wear.Cape' },
    ],
  })
  const names = ['Body', 'LOD1.Body', 'Eye', 'Arm', 'Wear.Cape', 'LOD1.Wear.Cape']
  const drawn = (wear, level) =>
    names.filter((name) => shows({ name, path: [name] }, wear, level))
  assert.deepEqual(drawn([], 0), ['Body', 'Eye', 'Arm'])
  assert.deepEqual(drawn([], 1), ['LOD1.Body', 'Arm'])
  assert.deepEqual(drawn(['cape'], 0), ['Body', 'Eye', 'Wear.Cape'])
  assert.deepEqual(drawn(['cape'], 2), ['LOD1.Body', 'LOD1.Wear.Cape'])
  // What hangs under a wearable goes with it.
  const buckle = { name: 'Buckle', path: ['Buckle', 'Wear.Cape'] }
  assert.equal(shows(buckle, [], 0), false)
  assert.equal(shows(buckle, ['cape'], 0), true)
})

test('기본 네발 기린은 재질 하나짜리 축소 단계 둘을 가진다', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
  const doc = await new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .read('assets-source/characters/riragi-clay/riragi-giraffe.glb')
  const facts = modelFacts(doc)
  const named = (name) =>
    doc
      .getRoot()
      .listNodes()
      .find((node) => node.getName() === name)
  const triangles = (node) =>
    node
      .getMesh()
      .listPrimitives()
      .reduce((sum, p) => sum + p.getIndices().getCount() / 3, 0)
  assert.deepEqual(facts.lodOrphans, [])
  assert.deepEqual(
    facts.lods.map((lod) => [lod.level, lod.of]),
    [
      [1, 'Giraffe.Body'],
      [2, 'Giraffe.Body'],
    ],
  )
  // The levels do not change how tall the model measures.
  assert.equal(facts.measured, 4.13)
  const limits = { 1: 10000, 2: 2000 }
  for (const lod of facts.lods) {
    const node = named(lod.node)
    const whole = [lod.of, ...lod.covers].map(named)
    // Every body part is covered; only the wearables keep their own mesh.
    assert.equal(whole.length, 19)
    assert.ok(
      whole.every((part) => part && !part.getName().startsWith('Wear.')),
    )
    assert.equal(node.getMesh().listPrimitives().length, 1)
    assert.ok(triangles(node) <= limits[lod.level], lod.node)
    assert.ok(
      node.getMesh().listPrimitives()[0].getMaterial().getBaseColorTexture(),
    )
    assert.equal(node.getSkin(), named(lod.of).getSkin())
  }
})
