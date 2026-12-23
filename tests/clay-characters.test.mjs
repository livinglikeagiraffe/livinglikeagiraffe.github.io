import { claySurfaceSettings } from '../shared/clay-motion.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { validate } from '../server/layout.mjs'
import { characterLibrary } from '../server/characters.mjs'
import { setClay, setDefault } from '../web/studio/edit-ops.js'
import { entityTypes } from '../web/studio/entities.js'
import {
  clayField,
  clayFor,
  clayPositions,
  clayPresetOf,
  clayPresets,
  CLAY_ORIGINAL,
  surfaceField,
} from '../web/clay-field.js'
import { riggedGiraffe, giraffeMotion } from './giraffe-fixture.mjs'
import { tessellate } from '../web/clay-tessellate.js'

const catalog = {
  rooms: [{ id: 'sauna' }, { id: 'sports' }],
  items: [{ id: 'bench', kind: 'tier-bench' }],
}
const bench = {
  id: 'bench',
  room: 'sauna',
  kind: 'tier-bench',
  label: '나무 벤치',
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  color: 'original',
  finish: 'original',
}
const character = {
  id: 'tall',
  room: 'sports',
  label: '기린 1',
  position: [1, 0, 2],
  yaw: 30,
  scale: 1,
}
const draft = (extra) => ({ items: [bench], spots: [], pages: [], ...extra })

test('꿈틀거림은 강도와 재생 여부를 독립적으로 저장하고 이전 초안도 읽는다', () => {
  assert.equal(validate(draft({}), catalog).defaults?.clayMotion, undefined)
  for (const enabled of [true, false])
    for (const strength of [0, 45, 100]) {
      const motion = { enabled, strength }
      const result = validate(
        draft({ defaults: { clayMotion: motion } }),
        catalog,
      )
      assert.deepEqual(result.defaults.clayMotion, motion)
    }
  for (const strength of [-1, 101])
    assert.throws(() =>
      validate(
        draft({ defaults: { clayMotion: { enabled: true, strength } } }),
        catalog,
      ),
    )
})

test('기존 빗금은 정적 질감으로 열리고 새 움직임은 빗금과 따로 저장된다', () => {
  const legacy = claySurfaceSettings({ enabled: true, strength: 72 })
  assert.deepEqual(legacy, {
    enabled: false,
    strength: 72,
    hatch: 72,
    style: 'surface',
  })
  assert.equal(claySurfaceSettings({ enabled: false, strength: 72 }).hatch, 0)
  for (const style of ['surface', 'screen']) {
    const settings = { ...legacy, style, enabled: true, strength: 32 }
    const saved = validate(
      draft({ defaults: { clayMotion: settings } }),
      catalog,
    )
    assert.deepEqual(claySurfaceSettings(saved.defaults.clayMotion), settings)
  }
})

test('월드·오브젝트·캐릭터 점토 기본값과 개체 덮어쓰기를 저장한다', () => {
  const medium = clayPresets.medium
  const data = validate(
    draft({
      defaults: {
        clay: { world: clayPresets.strong, objects: medium },
        character: { motion: '0123456789abcdef/Walk', speed: 1.2 },
      },
      overrides: {
        clay: {
          bench: CLAY_ORIGINAL,
          tall: clayPresets.strong,
          sauna: clayPresets.light,
        },
      },
      characters: [{ ...character, model: 'riragi', motion: null }],
    }),
    catalog,
  )
  assert.deepEqual(data.defaults.clay.objects, medium)
  assert.equal(data.characters[0].motion, null)
  assert.equal(data.characters[0].model, 'riragi')
  assert.deepEqual(clayFor(data, 'sports', 'world'), clayPresets.strong)
  assert.deepEqual(clayFor(data, 'other', 'objects'), medium)
  assert.deepEqual(clayFor(data, 'other', 'characters'), CLAY_ORIGINAL)
  // An explicit original is also an override. Reset follows the latest default.
  setDefault(data, 'clay', 'world', medium)
  setDefault(data, 'clay', 'objects', clayPresets.strong)
  setDefault(data, 'clay', 'characters', clayPresets.light)
  for (const [type, id, own, inherited] of [
    ['room', 'sauna', clayPresets.light, medium],
    ['item', 'bench', CLAY_ORIGINAL, clayPresets.strong],
    ['character', 'tall', clayPresets.strong, clayPresets.light],
  ]) {
    const { clayScope } = entityTypes[type]
    assert.deepEqual(clayFor(data, id, clayScope), own)
    setClay(data, id, null)
    assert.deepEqual(clayFor(data, id, clayScope), inherited)
  }
  // A draft saved with one value for everything applies it to every kind.
  const old = validate(draft({ defaults: { clay: medium } }), catalog)
  for (const scope of ['world', 'objects', 'characters'])
    assert.deepEqual(clayFor(old, 'x', scope), medium)
  // Drafts saved while characters were called giraffes.
  const named = validate(
    draft({
      defaults: {
        clay: { giraffes: clayPresets.light },
        giraffe: { speed: 2 },
      },
      giraffes: [character],
    }),
    catalog,
  )
  assert.equal(named.characters[0].id, 'tall')
  assert.equal(named.defaults.character.speed, 2)
  assert.deepEqual(clayFor(named, 'tall', 'characters'), clayPresets.light)
  assert.equal('giraffes' in named, false)
  assert.equal(clayPresetOf(medium), 'medium')
  assert.equal(clayPresetOf({ ...medium, width: 51 }), 'custom')
})

test('사라진 개체의 덮어쓰기는 남기지 않고 잘못된 값은 거부한다', () => {
  const data = validate(
    draft({ overrides: { clay: { gone: clayPresets.light } } }),
    catalog,
  )
  assert.equal(data.overrides, undefined)
  for (const bad of [
    { defaults: { clay: { strength: 120, depth: 0, width: 50 } } },
    { characters: [{ ...character, room: 'nowhere' }] },
    { characters: [{ ...character, id: 'bench' }] },
    { characters: [{ ...character, motion: 'walk' }] },
    { characters: [{ ...character, speed: 9 }] },
    { characters: [{ ...character, model: '../library' }] },
  ])
    assert.throws(() => validate(draft(bad), catalog))
})

test('점토 변형은 결정적이고 원본 설정은 모양을 바꾸지 않는다', () => {
  const bounds = { min: [-1, 0, -0.3], max: [1, 0.5, 0.3] }
  const rest = new Float32Array([0.2, 0.5, 0.1, -0.8, 0.1, 0, 0.5, 0, 0.2])
  const a = clayPositions(rest, clayField(bounds, 'bench'), clayPresets.strong)
  const b = clayPositions(rest, clayField(bounds, 'bench'), clayPresets.strong)
  const c = clayPositions(rest, clayField(bounds, 'other'), clayPresets.strong)
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
  assert.notDeepEqual(a, rest)
  // The base stays on the floor.
  assert.equal(a[7], 0)
  assert.deepEqual(
    clayPositions(rest, clayField(bounds, 'bench'), CLAY_ORIGINAL),
    rest,
  )
})

test('방 표면 점토는 바닥을 평평하게 두고 벽은 면을 따라 누른다', () => {
  const field = surfaceField('sauna')
  // Floor vertices (height 0, facing up) and wall vertices (facing +x).
  const floor = new Float32Array([0.3, 0, 0.7, 1.1, 0, -2.4, -3.2, 0, 5.5])
  const up = new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0])
  const wall = new Float32Array([4, 1.2, 0.3, 4, 2.1, -1.7, 4, 0.9, 2.6])
  const side = new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0])
  const strong = clayPresets.strong
  assert.deepEqual(clayPositions(floor, field, strong, up), floor)
  const moved = clayPositions(wall, field, strong, side)
  assert.notDeepEqual(moved, wall)
  for (let i = 0; i < moved.length; i++)
    assert.ok(Math.abs(moved[i] - wall[i]) < 0.2)
  assert.deepEqual(clayPositions(wall, field, CLAY_ORIGINAL, side), wall)
})

test('월드 점토 변경과 원본 복원은 GLB 벽과 그 정점 데이터를 재사용하는 메시의 경계를 갱신한다', async () => {
  const { Document, NodeIO } = await import('@gltf-transform/core')
  const { ImportMeshAsync } =
    await import('@babylonjs/core/Loading/sceneLoader.js')
  await import('@babylonjs/loaders/glTF/index.js')
  const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js')
  const { Scene } = await import('@babylonjs/core/scene.js')
  const { Mesh } = await import('@babylonjs/core/Meshes/mesh.js')
  const { clayLayer, updateStudioClay } =
    await import('../web/studio/clay-layer.js')
  const doc = new Document()
  const buffer = doc.createBuffer()
  const attribute = (type, data) =>
    doc.createAccessor().setType(type).setArray(data).setBuffer(buffer)
  const triangle = doc
    .createPrimitive()
    .setAttribute(
      'POSITION',
      attribute('VEC3', new Float32Array([0, 1, 0, 1, 1, 0, 0, 2, 0])),
    )
    .setIndices(attribute('SCALAR', new Uint16Array([0, 1, 2])))
  const model = doc
    .createNode('wall')
    .setMesh(doc.createMesh().addPrimitive(triangle))
  doc
    .createScene()
    .addChild(
      doc
        .createNode('architecture')
        .setTranslation([12, 2, -18])
        .addChild(model),
    )
  const engine = new NullEngine()
  try {
    const scene = new Scene(engine)
    scene.useRightHandedSystem = true
    await ImportMeshAsync(await new NodeIO().writeBinary(doc), scene, {
      pluginExtension: '.glb',
    })
    const wall = scene.getMeshByName('wall')
    const room = wall.parent
    assert.equal(wall.geometry.useBoundingInfoFromGeometry, true)
    const world = { rooms: new Map([[room.name, room]]), instances: new Map() }
    const layer = clayLayer()
    for (const settings of [
      clayPresets.strong,
      clayPresets.medium,
      CLAY_ORIGINAL,
    ]) {
      updateStudioClay(layer, world, null, {
        defaults: { clay: { world: settings } },
      })
      const positions = wall.getVerticesData('position')
      const box = wall.getBoundingInfo().boundingBox
      const copy = new Mesh('wall at origin', scene)
      wall.geometry.applyToMesh(copy)
      const copyBox = copy.getBoundingInfo().boundingBox
      for (const [index, axis] of ['x', 'y', 'z'].entries()) {
        const values = positions.filter((_, i) => i % 3 === index)
        const min = Math.min(...values),
          max = Math.max(...values)
        assert.equal(box.minimumWorld[axis], room.position[axis] + min)
        assert.equal(box.maximumWorld[axis], room.position[axis] + max)
        assert.equal(copyBox.minimumWorld[axis], min)
        assert.equal(copyBox.maximumWorld[axis], max)
      }
      copy.dispose()
    }
  } finally {
    engine.dispose()
  }
})

test('캐릭터 자료실은 여러 리깅 모델과 맞는 동작만 받는다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-'))
  const library = characterLibrary(dir, { builtin: path.join(dir, 'none.glb') })
  await assert.rejects(
    library.addModel(await giraffeMotion('Walk'), '뼈대 없음'),
    /리깅된 모델이 아닙니다/,
  )
  const first = await library.addModel(await riggedGiraffe(), '기린.glb')
  const model = first.library.models[0]
  assert.equal(model.id, first.id)
  assert.equal(model.joints, 3)
  assert.equal(first.library.fallback, model.id)
  // Actions exported with the model are listed as its first motion file.
  assert.equal(first.library.motions[0].id, model.id)
  assert.equal(first.library.motions[0].clips[0].name, 'Idle')
  // A second skeleton with other joint names is a model of its own.
  const other = await library.addModel(
    await riggedGiraffe({ names: ['A', 'B', 'C'] }),
    '다른 캐릭터',
  )
  assert.equal(other.library.models.length, 2)
  const added = await library.addMotion(await giraffeMotion('Walk'), '걷기')
  const walk = added.motions.find((m) => m.name === '걷기')
  assert.equal(walk.clips[0].name, 'Walk')
  assert.equal(walk.matched[model.id], 1)
  assert.equal(walk.matched[other.id], 0)
  assert.ok(walk.clips[0].duration > 0.9)
  await assert.rejects(
    library.addMotion(
      await giraffeMotion('Wrong', { names: ['X', 'Y', 'Z'] }),
      '다른 뼈대',
    ),
    /관절 이름과 맞는 동작이 없습니다/,
  )
  await assert.rejects(
    library.addMotion(Buffer.from('not a glb')),
    /GLB 파일을 읽을 수 없습니다/,
  )
  assert.ok(fs.existsSync(library.file(walk.id)))
  assert.equal(library.file('../library'), null)
  const removed = await library.removeMotion(walk.id)
  assert.deepEqual(
    removed.motions.map((m) => m.name),
    ['다른 캐릭터', '기린.glb'],
  )
  // Removing a model takes its embedded actions along.
  const left = await library.removeModel(model.id)
  assert.deepEqual(
    left.models.map((m) => m.name),
    ['다른 캐릭터'],
  )
  assert.equal(left.fallback, other.id)
  await assert.rejects(library.removeModel('riragi'), /지울 수 없습니다/)
})

test('모델은 파일을 바꿔도 ID를 지키고 쓰는 중이면 지울 수 없다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-'))
  const layouts = []
  const library = characterLibrary(dir, {
    builtin: path.join(dir, 'none.glb'),
    layouts: () => layouts,
  })
  const added = await library.addModel(await riggedGiraffe(), '기린')
  const { id } = added
  const first = added.library.models[0]
  assert.equal(first.file, id)
  assert.equal(first.measured, 4.5)
  assert.equal(first.height, 4.5)
  // Name and the height a character at 100% shows.
  let view = await library.updateModel(id, { name: '키 큰 기린', height: 2.4 })
  assert.equal(view.models[0].name, '키 큰 기린')
  assert.equal(view.models[0].height, 2.4)
  await assert.rejects(library.updateModel(id, { height: 0 }), /기본 키/)
  await assert.rejects(library.updateModel(id, { name: ' ' }), /이름/)
  // A new file keeps the ID, name and height; the embedded action moves.
  const replaced = await library.replaceModel(
    id,
    await riggedGiraffe({ top: 3, clip: 'Idle' }),
  )
  const model = replaced.library.models[0]
  assert.equal(replaced.id, id)
  assert.notEqual(model.file, id)
  assert.equal(model.name, '키 큰 기린')
  assert.equal(model.height, 2.4)
  assert.equal(model.measured, 3)
  assert.deepEqual(replaced.motion, { from: id, to: model.file })
  assert.deepEqual(
    replaced.library.motions.map((m) => [m.id, m.model]),
    [[model.file, id]],
  )
  assert.ok(library.file(model.file))
  await assert.rejects(
    library.replaceModel('riragi', Buffer.from('')),
    /교체할 수 없습니다/,
  )
  // In use by a draft character or the world default motion: kept.
  layouts.push({ characters: [{ id: 'a', model: id }] })
  await assert.rejects(library.removeModel(id), /1곳에서 쓰는 모델/)
  const walk = await library.addMotion(await giraffeMotion('Walk'), '걷기')
  const walkId = walk.motions.find((m) => m.name === '걷기').id
  layouts[0] = {
    characters: [],
    defaults: { character: { motion: walkId + '/Walk' } },
  }
  await assert.rejects(library.removeMotion(walkId), /쓰는 동작/)
  // Unused: removed from the list, and uploading the file brings it back.
  layouts.length = 0
  view = await library.removeModel(id)
  assert.equal(view.models.length, 0)
  const back = await library.addModel(
    await riggedGiraffe({ top: 3 }),
    '돌아온 기린',
  )
  assert.equal(back.library.models[0].measured, 3)
})

test('교체한 모델의 동작은 같은 클립으로 옮기고 캐릭터마다 시작 시점이 다르다', async () => {
  const { moveMotionFile } = await import('../web/studio/edit-ops.js')
  const { motionPhase } = await import('../web/characters/cast.js')
  const layout = {
    defaults: { character: { motion: 'aaaa/Idle' } },
    characters: [
      { id: 'a', motion: 'aaaa/Idle' },
      { id: 'b', motion: 'aaaa/Gone' },
      { id: 'c', motion: 'bbbb/Idle' },
      { id: 'd', motion: ['bbbb/Idle', 'aaaa/Idle'] },
    ],
  }
  assert.equal(moveMotionFile(layout, 'aaaa', 'cccc', ['Idle']), 3)
  assert.equal(layout.defaults.character.motion, 'cccc/Idle')
  assert.deepEqual(
    layout.characters.map((c) => c.motion),
    ['cccc/Idle', 'aaaa/Gone', 'bbbb/Idle', ['bbbb/Idle', 'cccc/Idle']],
  )
  assert.equal(motionPhase('a'), motionPhase('a'))
  assert.notEqual(motionPhase('a'), motionPhase('b'))
  assert.ok(motionPhase('x') >= 0 && motionPhase('x') < 1)
})

test('모델의 착용물과 점토 보호 정점을 읽고 캐릭터에 착용·동작 목록을 저장한다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-'))
  const library = characterLibrary(dir, { builtin: path.join(dir, 'none.glb') })
  const plain = await library.addModel(await riggedGiraffe(), '맨몸')
  assert.deepEqual(plain.library.models[0].wearables, [])
  assert.equal(plain.library.models[0].protect, false)
  const dressed = await library.addModel(
    await riggedGiraffe({ wear: true, protect: true, top: 3 }),
    '망토 기린',
  )
  const model = dressed.library.models.find((m) => m.id === dressed.id)
  // Its colour is the cloth; of its two shape keys only the fit key shows.
  assert.deepEqual(model.wearables, [
    {
      id: 'cape',
      label: '케이프',
      category: 'outer',
      areas: ['back'],
      excludes: [],
      nodes: ['Wear.Cape'],
      paint: { materials: ['망토 천'], color: '#7caa95' },
      fits: ['hem_length'],
    },
  ])
  assert.equal(model.protect, true)

  const { setWear } = await import('../web/studio/edit-ops.js')
  const input = draft({
    characters: [{ ...character, room: 'sauna', model: dressed.id }],
    defaults: {
      character: {
        motion: [model.id + '/Idle', 'riragi/Look'],
        order: 'random',
      },
    },
  })
  setWear(input, 'tall', 'cape', true)
  setWear(input, 'tall', 'flower', true)
  setWear(input, 'tall', 'flower', false)
  assert.deepEqual(input.characters[0].wear, ['cape'])
  input.characters[0].motion = [model.id + '/Idle']
  const saved = validate(input, catalog)
  assert.deepEqual(saved.characters[0].wear, ['cape'])
  assert.equal(saved.defaults.character.order, 'random')
  assert.equal(saved.defaults.character.motion.length, 2)
  setWear(input, 'tall', 'cape', false)
  assert.equal(input.characters[0].wear, undefined)
  input.characters[0].motion = Array(9).fill('riragi/Look')
  assert.throws(() => validate(input, catalog))
  input.characters[0].motion = []
  assert.throws(() => validate(input, catalog))
})

test('정점 보호 값이 1인 점은 점토로 움직이지 않는다', () => {
  const rest = new Float32Array([0, 1, 0, 0, 3, 0.2, 0.3, 2, 0.1])
  const bounds = { min: [-0.5, 0, -0.5], max: [0.5, 4, 0.5] }
  const field = clayField(bounds, 'x', 'characters', { head: false })
  const free = clayPositions(rest, field, clayPresets.strong)
  const kept = clayPositions(rest, field, clayPresets.strong, null, [1, 0, 0.5])
  assert.deepEqual([...kept.slice(0, 3)], [...rest.slice(0, 3)])
  assert.deepEqual([...kept.slice(3, 6)], [...free.slice(3, 6)])
  for (let k = 6; k < 9; k++)
    assert.ok(Math.abs(kept[k] - (rest[k] + free[k]) / 2) < 1e-6)
})

test('공개본은 처음 조회할 때 쓰는 캐릭터 파일을 고정하고 그 파일만 내준다', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-'))
  const library = characterLibrary(dir, { builtin: path.join(dir, 'none.glb') })
  const { id } = await library.addModel(await riggedGiraffe(), '기린')
  const walk = await library.addMotion(await giraffeMotion('Walk'), '걷기')
  const walkFile = walk.motions.find((m) => m.name === '걷기').id
  const unused = await library.addModel(
    await riggedGiraffe({ names: ['A', 'B', 'C'] }),
    '안 쓰는 모델',
  )
  const layout = {
    characters: [{ ...character, model: id, motion: [walkFile + '/Walk'] }],
  }
  assert.equal(await library.published('snap-0', { characters: [] }), null)
  const fixed = await library.published('snap-1', layout)
  assert.deepEqual(Object.keys(fixed.models), [id])
  assert.equal(fixed.models[id].height, 4.5)
  assert.deepEqual(fixed.files.sort(), [id, walkFile].sort())
  // Library edits wait for the next publication.
  await library.updateModel(id, { height: 2 })
  await library.replaceModel(id, await riggedGiraffe({ top: 3 }))
  const again = await library.published('snap-1', layout)
  assert.equal(again.models[id].height, 4.5)
  assert.equal(again.models[id].file, id)
  const next = await library.published('snap-2', layout)
  assert.equal(next.models[id].height, 2)
  assert.notEqual(next.models[id].file, id)
  assert.equal(library.servesPublished(['snap-1'], id), true)
  assert.equal(library.servesPublished(['snap-1'], unused.id), false)
  assert.equal(library.servesPublished(['../x', null], id), false)
  assert.equal(await library.published('../escape', layout), null)
})

test('캐릭터의 연결 페이지는 지운 페이지를 따라 풀린다', async () => {
  const { deletePage } = await import('../web/studio/edit-ops.js')
  const page = { id: 'p1', title: '행사', summary: '요약', body: '', url: '' }
  const input = draft({
    characters: [{ ...character, room: 'sauna', page: 'p1' }],
  })
  input.pages = [page]
  const saved = validate(structuredClone(input), catalog)
  assert.equal(saved.characters[0].page, 'p1')
  deletePage(input, 'p1')
  assert.equal(input.characters[0].page, undefined)
  // A draft that still points at a removed page loses only the link.
  input.characters[0].page = 'gone'
  assert.equal(validate(input, catalog).characters[0].page, undefined)
})

test('기린이라 부르던 자료실과 하나뿐이던 모델을 그대로 읽는다', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'world-'))
  const legacy = path.join(base, 'giraffes')
  fs.mkdirSync(legacy)
  const model = { id: '0123456789abcdef', name: '옛 기린', joints: ['Root'] }
  fs.writeFileSync(
    path.join(legacy, 'library.json'),
    JSON.stringify({ model, motions: [] }),
  )
  const library = characterLibrary(path.join(base, 'characters'), {
    builtin: path.join(base, 'none.glb'),
  })
  const view = await library.list()
  assert.equal(fs.existsSync(legacy), false)
  assert.deepEqual(
    view.models.map((m) => m.name),
    ['옛 기린'],
  )
  assert.equal(view.fallback, model.id)
})

test('기본 리라지 기린은 자료실의 첫 모델이고 자기 동작을 함께 준다', async (t) => {
  if (
    !fs.existsSync(
      'assets-source/characters/riragi-clay/riragi-giraffe-base.glb',
    )
  )
    return t.skip('기본 기린 원본이 없습니다.')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'characters-'))
  const view = await characterLibrary(dir).list()
  assert.equal(view.models[0].id, 'riragi')
  assert.equal(view.models[0].builtin, true)
  assert.equal(view.fallback, 'riragi')
  assert.equal(view.motions[0].clips[0].name, 'LookAround')
  assert.ok(view.motions[0].matched.riragi > 0)
  const biped = view.models.find((m) => m.id === 'riragi-biped')
  assert.deepEqual(biped.wearables, [])
  const gait = view.motions.find((m) => m.id === biped.id)
  assert.equal(biped.suggestedMotion, gait.id + '/' + gait.clips[0].name)
  assert.ok(gait.clips[0].duration > 1 && gait.matched[biped.id] > 0)
  assert.equal(gait.matched.riragi, 0)
  const { selectCharacterModel } = await import('../web/studio/edit-ops.js')
  const character = {}
  selectCharacterModel({}, character, biped.id, view)
  assert.equal(character.motion, biped.suggestedMotion)
  selectCharacterModel({}, character, 'riragi', view)
  assert.equal(character.motion, null)
  selectCharacterModel({}, character, biped.id, view)
  assert.equal(character.motion, null)
})

test('긴 모서리만 나누고 공유 모서리는 같은 점에서 나눠 틈이 없다', () => {
  // Two triangles sharing the 4m diagonal of a 4×1m wall panel.
  const position = new Float32Array([0, 0, 0, 4, 0, 0, 4, 1, 0, 0, 1, 0])
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])
  const result = tessellate(
    {
      attributes: {
        position: { data: position, stride: 3 },
        uv: { data: uv, stride: 2 },
      },
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      groups: [
        { start: 0, count: 3 },
        { start: 3, count: 3 },
      ],
    },
    { maxEdge: 0.6 },
  )
  const p = result.attributes.position
  const edge = (a, b) =>
    Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1])
  const tris = result.indices
  for (let t = 0; t < tris.length; t += 3)
    for (let e = 0; e < 3; e++)
      assert.ok(edge(tris[t + e], tris[t + ((e + 1) % 3)]) <= 0.6 + 1e-6)
  // Each sub-mesh keeps its own range, and texture coordinates follow.
  assert.equal(result.groups.length, 2)
  assert.equal(result.groups[1].start, result.groups[0].count)
  for (let v = 0; v < result.vertices; v++)
    assert.ok(Math.abs(result.attributes.uv[v * 2] - p[v * 3] / 4) < 1e-6)
  // No two vertices sit at the same place: shared edges split once.
  const seen = new Set()
  for (let v = 0; v < result.vertices; v++) {
    const key = p[v * 3].toFixed(4) + ',' + p[v * 3 + 1].toFixed(4)
    assert.ok(!seen.has(key), 'crack at ' + key)
    seen.add(key)
  }
})

test('같은 방의 캐릭터 둘에 서로 다른 비율과 배치를 저장한다', async () => {
  const { addCharacter, duplicateCharacter } =
    await import('../web/studio/edit-ops.js')
  const input = draft({})
  const first = addCharacter(input, {
    id: 'one',
    room: 'sauna',
    model: 'riragi',
    name: '리라지 점토 기린',
  })
  const second = addCharacter(input, { id: 'two', room: 'sauna' })
  assert.equal(first.label, '리라지 점토 기린 1')
  assert.equal(second.label, '캐릭터 1')
  assert.equal(second.model, undefined)
  first.proportions = {
    neck: 1.4,
    head: 0.8,
    legs: 1.1,
    body: 0.85,
    ears: 1.3,
    muzzle: 0.8,
  }
  assert.notDeepEqual(first.position, second.position)
  const copy = duplicateCharacter(input, 'one', 'three')
  assert.equal(copy.label, '리라지 점토 기린 2')
  assert.equal(copy.model, 'riragi')
  assert.ok(
    [first, second].every(
      (c) =>
        Math.hypot(
          c.position[0] - copy.position[0],
          c.position[2] - copy.position[2],
        ) >= 1.5,
    ),
  )
  input.characters.pop()
  const saved = validate(input, catalog).characters
  assert.deepEqual(saved[0].proportions, first.proportions)
  assert.equal(saved[1].proportions, undefined)
  first.proportions.neck = 1.5
  assert.throws(() => validate(input, catalog))
})

test('클레이 의상 GLB가 제공하는 배색을 자료실과 발행본이 공유한다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wardrobe-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const library = characterLibrary(dir, { builtin: null })
  const bytes = fs.readFileSync(
    new URL(
      '../assets-source/characters/riragi-clay/concept-suit/clay-wardrobe.glb',
      import.meta.url,
    ),
  )
  const { id } = await library.addModel(bytes, '클레이 기린')
  const sheet = await library.sheet({ characters: [{ model: id }] })
  const items = sheet.models[id].wearables
  assert.deepEqual(
    Object.fromEntries(
      items.map((w) => [w.id, w.colorParts.map((p) => p.id).sort()]),
    ),
    {
      'green-track-open': ['main', 'rib', 'stripe', 'tee', 'zip'],
      'green-track-closed': ['main', 'rib', 'stripe', 'zip'],
      'ivory-shirt': ['button', 'main', 'trim'],
      'blue-overshirt': ['cuff', 'main', 'stripe', 'tee'],
      'baseball-cap': ['brim', 'main', 'trim'],
      'rolled-towel': ['main', 'trim'],
      'crew-tee': ['main', 'rib', 'sleeves'],
      'kimjang-apron': ['apron', 'gloves', 'shirt'],
      'navy-suit': ['button', 'lapel', 'main', 'shirt', 'tie'],
      slacks: ['belt', 'main'],
      'green-track-pants': ['main', 'rib', 'stripe'],
    },
  )
  const apron = items.find((w) => w.id === 'kimjang-apron')
  assert.equal(apron.category, 'top')
  assert.deepEqual(new Set(apron.areas), new Set(['torso', 'hands']))
  assert.deepEqual(new Set(apron.coveredSkin), new Set(['피부 · 긴소매 안 겨드랑이', '피부 · 장갑 안 손목', '손발굽.L', '손발굽.R']))
  const track = items.find((w) => w.id === 'green-track-pants')
  assert.deepEqual(track.fits, ['leg_width', 'leg_length'])
  assert.deepEqual(track.coveredSkin, ['피부 · 바지 안 골반과 다리'])
  assert.deepEqual(items.find((w) => w.id === 'slacks').coveredSkin, track.coveredSkin)
  assert.deepEqual(items.find((w) => w.id === 'ivory-shirt').coveredSkin, ['피부 · 긴소매 안 겨드랑이'])
  const blue = items.find((w) => w.id === 'blue-overshirt')
  for (const jacket of ['blue-overshirt', 'green-track-open', 'green-track-closed']) {
    const w = items.find((item) => item.id === jacket)
    assert.deepEqual(w.coveredSkin, ['피부 · 긴소매 안 겨드랑이'])
    assert.deepEqual(w.areas, ['outer', 'torso'])
  }
  await assert.rejects(library.replaceModel(id, await riggedGiraffe(), { wardrobe: true }), /기존 옷/)
  assert.equal(blue.colorParts.find((p) => p.id === 'tee').materials.length, 2)
  const { NodeIO } = await import('@gltf-transform/core')
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const doc = await io.readBinary(bytes)
  const mat = doc
    .getRoot()
    .listMaterials()
    .find((m) => m.getExtras().colorPart === 'cuff')
  mat.setRoughnessFactor(.61)
  const updatedWardrobe = await library.replaceModel(id, await io.writeBinary(doc), { wardrobe: true })
  const currentFile = updatedWardrobe.library.models[0].file
  assert.notEqual(currentFile, sheet.models[id].file)
  assert.equal(updatedWardrobe.motion, null)
  assert.equal(updatedWardrobe.library.motions[0].id, sheet.models[id].file)
  mat.setExtras({ colorPart: '잘못된 키', colorLabel: '소맷단' })
  await assert.rejects(library.replaceModel(id, await io.writeBinary(doc)), {
    status: 422,
  })
  assert.equal((await library.list()).models[0].file, currentFile)
})

test('클레이 기린의 꼬리는 맨몸 스킨에 연결되고 두 Kimodo 클립에서 움직인다', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const url = new URL('../assets-source/characters/riragi-clay/concept-suit/clay-wardrobe.glb', import.meta.url)
  const root = (await new NodeIO().readBinary(fs.readFileSync(url))).getRoot()
  const node = (name) => root.listNodes().find((n) => n.getName() === name)
  const base = node('ClayGiraffe.Tail.01')
  const tip = node('ClayGiraffe.Tail.02')
  assert.equal(base.getParentNode(), node('ClayGiraffe.Hips'))
  assert.equal(tip.getParentNode(), base)
  for (const name of ['꼬리 · 줄기', '꼬리 · 붓']) {
    const part = node(name)
    assert.ok(part.getMesh() && part.getSkin().listJoints().includes(tip))
    assert.ok(!part.getExtras().wearable && !part.getExtras().hiddenByWear)
  }
  for (const name of ['Kimodo · 천천히 걷기', 'Kimodo · 원화 기린의 발굽 인사']) {
    const clip = root.listAnimations().find((a) => a.getName() === name)
    for (const joint of [base, tip]) {
      const channel = clip.listChannels().find((c) =>
        c.getTargetNode() === joint && c.getTargetPath() === 'rotation')
      const samples = channel.getSampler().getOutput()
      const maximum = samples.getMax([])
      assert.ok(samples.getMin([]).some((v, i) => maximum[i] - v > .0001))
    }
  }
})

test('한 업로드로 모델·동작·별도 착용물을 구분하고 기존 동작 주소를 유지한다', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'character-assets-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const library = characterLibrary(dir, { builtin: null })
  const { NodeIO } = await import('@gltf-transform/core')
  const io = new NodeIO()
  const bytes = await riggedGiraffe()
  const first = await library.importFile(bytes, '기린')
  assert.equal(first.kind, 'model')
  const motion = await library.importFile(await giraffeMotion('인사'), '인사')
  assert.equal(motion.kind, 'motion')
  const garment = await io.readBinary(bytes)
  for (const part of garment.getRoot().listNodes().filter((n) => n.getMesh()))
    part.setExtras({ wearable: 'new-shirt', label: '새 셔츠', wearCategory: 'top' })
  const piece = await io.writeBinary(garment)
  const result = await library.importFile(piece, '셔츠', first.id)
  assert.equal(result.kind, 'wearable')
  assert.equal(result.id, first.id)
  assert.deepEqual(result.library.motions, motion.library.motions)
  const model = result.library.models[0]
  assert.equal(model.wearables[0].category, 'top')
  const combined = await io.read(library.file(model.file))
  const original = combined.getRoot().listNodes().find((n) => n.getSkin() && !n.getExtras().wearable)
  const shirt = combined.getRoot().listNodes().find((n) => n.getExtras().wearable)
  assert.equal(shirt.getSkin(), original.getSkin())
  await assert.rejects(library.importFile(piece, '중복'), /이미 등록/)
  const reimported = await library.importFile(fs.readFileSync(library.file(model.file)), '같은 모델')
  assert.deepEqual(reimported.library.motions, result.library.motions)
  const incompatible = await io.readBinary(piece)
  const joint = incompatible.getRoot().listSkins()[0].listJoints()[0]
  joint.setTranslation([3, 0, 0])
  for (const part of incompatible.getRoot().listNodes().filter((n) => n.getMesh()))
    part.setExtras({ wearable: 'other-shirt' })
  await assert.rejects(library.importFile(await io.writeBinary(incompatible), '다른 골격'), /기본 자세/)
  assert.deepEqual(await library.list(), result.library)
  const rigid = await io.readBinary(bytes)
  for (const part of rigid.getRoot().listNodes().filter((n) => n.getMesh()))
    part.setSkin(null).setExtras({ wearable: 'new-hat', attachTo: 'Head' })
  const hat = await library.importFile(await io.writeBinary(rigid), '모자')
  const dressed = await io.read(library.file(hat.library.models[0].file))
  const cap = dressed.getRoot().listNodes().find((n) => n.getExtras().wearable === 'new-hat')
  assert.equal(cap.getParentNode().getName(), 'Head')
})

test('클레이 안경과 헤드셋 단품의 실제 배색과 착용 위치를 보존한다', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions')
  const { modelFacts } = await import('../shared/character-library.mjs')
  const { dressWith, wearSlot } = await import('../shared/wear-slots.mjs')
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  const doc = await io.read('assets-source/characters/riragi-clay/concept-suit/clay-accessories.glb')
  const { wearables } = modelFacts(doc)
  const parts = (id) => wearables.find(w => w.id === id).colorParts.map(p => p.id).sort()
  assert.deepEqual(parts('plum-shades'), ['frame', 'lens'])
  assert.deepEqual(parts('clear-glasses'), ['frame', 'lens'])
  assert.deepEqual(parts('open-glasses'), ['frame'])
  assert.deepEqual(parts('studio-headset'), ['band','pad','shell'])
  assert.deepEqual(parts('neck-headset'), ['band','pad','shell'])
  const neck = wearables.find(w => w.id === 'neck-headset')
  assert.equal(neck.category, 'neck')
  assert.deepEqual(neck.areas, wearSlot('scarf', {wearCategory:'neck'}).areas)
  const all = [...wearables, {id:'baseball-cap', ...wearSlot('baseball-cap')}]
  assert.deepEqual(dressWith(['baseball-cap'], 'plum-shades', all).removed, [])
  assert.deepEqual(dressWith(['plum-shades','studio-headset'], 'neck-headset', all).wear, ['plum-shades','neck-headset'])
  const tie = {id:'burgundy-tie', ...wearSlot('burgundy-tie')}
  for (const areas of [['outer','torso','neck'], wearSlot('navy-suit').areas]) {
    const suit = {id:'navy-suit', category:'outer', areas, excludes:[]}
    const catalog = [...all, suit, tie]
    assert.deepEqual(dressWith([suit.id], neck.id, catalog).removed, [])
    assert.deepEqual(dressWith([neck.id], suit.id, catalog).removed, [])
    assert.deepEqual(dressWith([suit.id, neck.id], tie.id, catalog).removed, [suit.id])
  }
  // Both optical surfaces must sit on one plane, including the outer corners.
  const { vec3 } = await import('gl-matrix')
  const lenses = doc.getRoot().listNodes().filter(n =>
    n.getExtras().wearable === 'plum-shades' &&
    n.getMesh()?.listPrimitives().some(p => p.getMaterial()?.getExtras().colorPart === 'lens'))
  assert.equal(lenses.length, 2)
  const surfaces = lenses.map(n => {
    const positions = n.getMesh().listPrimitives()[0].getAttribute('POSITION')
    return Array.from({ length: positions.getCount() }, (_, i) =>
      vec3.transformMat4([], positions.getElement(i, []), n.getWorldMatrix()))
  })
  const ordered = [...surfaces[0]].sort((a, b) => a[1] - b[1])
  const origin = ordered[0]
  const normal = vec3.cross([], vec3.subtract([], ordered.at(-1), origin),
    vec3.subtract([], surfaces[1][0], origin))
  assert.ok(vec3.length(normal) > .001)
  vec3.normalize(normal, normal)
  for (const point of surfaces.flat())
    assert.ok(Math.abs(vec3.dot(normal, vec3.subtract([], point, origin))) < .0001)
  const clear = doc.getRoot().listMaterials().find(m => m.getExtras().colorPart === 'lens' && m.getBaseColorFactor()[3] < .5)
  assert.equal(clear.getAlphaMode(), 'BLEND')
})

test('점토 분할 예산의 마지막 정점을 대각선을 공유하는 양쪽 면이 함께 쓴다', () => {
  const surface = tessellate(
    {
      attributes: {
        position: { data: [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], stride: 3 },
      },
      indices: [0, 1, 2, 0, 2, 3],
      groups: [
        { start: 0, count: 3 },
        { start: 3, count: 3 },
      ],
    },
    { maxEdge: 0.1, budget: 5 },
  )
  assert.equal(surface.vertices, 5)
  assert.deepEqual(
    surface.groups.map((g) => g.count),
    [6, 6],
  )
  for (const g of surface.groups)
    assert.ok(surface.indices.slice(g.start, g.start + g.count).includes(4))
})

test('클레이 소품 10종은 모자·귀·목 자리를 분리하고 손목밴드를 아래팔에 고정한다', async () => {
  const { NodeIO } = await import('@gltf-transform/core')
  const { modelFacts } = await import('../shared/character-library.mjs')
  const { dressWith, wearSlot } = await import('../shared/wear-slots.mjs')
  const { characterFileKind } = await import('../shared/character-import.mjs')
  const doc = await new NodeIO().read(
    'assets-source/characters/riragi-clay/concept-suit/clay-character-accessory-kit.glb',
  )
  assert.equal(characterFileKind(doc), 'wearable')
  const { wearables } = modelFacts(doc)
  const byId = Object.fromEntries(wearables.map((w) => [w.id, w]))
  assert.equal(wearables.length, 10)
  const cap = byId['backward-baseball-cap']
  assert.deepEqual(cap.colorParts.map((p) => p.id).sort(), ['band', 'brim', 'main'])
  const hat = byId['vintage-beret']
  assert.deepEqual(hat.areas, ['head'])
  const hoop = byId['clay-hoop-earring']
  assert.deepEqual(hoop.areas, ['ears'])
  const chain = byId['chunky-gold-chain']
  assert.equal(chain.category, 'neck')
  const set = byId['sweatband-set']
  assert.deepEqual(set.areas, ['head', 'hands'])
  const suit = { id: 'navy-suit', ...wearSlot('navy-suit') }
  const glasses = { id: 'plum-shades', ...wearSlot('plum-shades') }
  const apron = { id: 'kimjang-apron', ...wearSlot('kimjang-apron', { wearAreas: 'torso,hands' }) }
  const all = [...wearables, suit, glasses, apron]
  const worn = [hat.id, hoop.id, chain.id, suit.id, glasses.id]
  assert.deepEqual(dressWith(worn, cap.id, all).removed, [hat.id])
  assert.deepEqual(dressWith([apron.id, cap.id], set.id, all).removed.sort(), [cap.id, apron.id])
  // The cap and the sculpt share the Head transform; the wearable must
  // not remove the face, horn or ear meshes to fake a fit.
  for (const w of wearables.filter((w) => w.areas.includes('head'))) {
    const meshes = doc.getRoot().listNodes().filter((n) => n.getExtras().wearable === w.id)
    const rigidHead = meshes.filter((n) => n.getMesh().listPrimitives().some((prim) =>
      prim.getAttribute('POSITION').getMin([])[1] > 3,
    ))
    assert.ok(rigidHead.length > 0, w.id)
    for (const node of rigidHead) {
      assert.ok(!node.getExtras().coversSkin, w.id)
      for (const prim of node.getMesh().listPrimitives()) {
        assert.equal(prim.getMaterial().getAlphaMode(), 'OPAQUE', w.id)
        const joints = prim.getAttribute('JOINTS_0').getArray()
        const weights = prim.getAttribute('WEIGHTS_0').getArray()
        for (let i = 0; i < joints.length; i++) {
          if (weights[i] > 0)
            assert.equal(node.getSkin().listJoints()[joints[i]].getName(), 'ClayGiraffe.Head', w.id)
        }
      }
    }
  }
  const cuffs = doc.getRoot().listNodes().filter((n) => n.getExtras().wearable === set.id)
  const grips = []
  for (const node of cuffs) {
    const part = node.getMesh().listPrimitives()[0]
    const range = part.getAttribute('POSITION')
    if (range.getMax([])[1] > 2) continue
    const joints = part.getAttribute('JOINTS_0').getArray()
    const name = node.getSkin().listJoints()[joints[0]].getName()
    assert.match(name, /^ClayGiraffe\.Forearm\.[LR]$/)
    assert.ok(range.getMin([])[1] > 1.12 && range.getMax([])[1] < 1.27)
    grips.push(name)
  }
  assert.deepEqual([...new Set(grips)].sort(), ['ClayGiraffe.Forearm.L', 'ClayGiraffe.Forearm.R'])
})
