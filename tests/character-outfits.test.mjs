import test from 'node:test'
import assert from 'node:assert/strict'
import { NodeIO } from '@gltf-transform/core'
import { modelFacts } from '../shared/character-library.mjs'
import { riggedGiraffe } from './giraffe-fixture.mjs'

// The fixture giraffe, its cape and an engine that draws nothing.
async function stage() {
  const { NullEngine } = await import('@babylonjs/core/Engines/nullEngine.js')
  const { Scene } = await import('@babylonjs/core/scene.js')
  const { LoadAssetContainerAsync } =
    await import('@babylonjs/core/Loading/sceneLoader.js')
  await import('@babylonjs/loaders/glTF/index.js')
  const { characterView } = await import('../web/characters/view.js')
  const bytes = await riggedGiraffe({ wear: true, protect: true })
  const facts = modelFacts(await new NodeIO().readBinary(new Uint8Array(bytes)))
  const info = { id: 'giraffe', file: 'giraffe', height: facts.measured, ...facts }
  const url = 'data:;base64,' + bytes.toString('base64')
  const engine = new NullEngine()
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  const world = {
    scene,
    rooms: new Map(),
    owners: new Map(),
    pixels: 200,
    styleMaterial() {},
    hideFromGlass() {},
    includeClay() {},
    includeClayGiraffe() {},
    wake() {},
    keepDrawing: () => () => {},
    onScreen: () => true,
    pixelsPerMetre: () => world.pixels,
  }
  return {
    scene,
    world,
    info,
    url,
    characterView,
    load: () => LoadAssetContainerAsync(url, scene, { pluginExtension: '.glb' }),
    dispose() {
      scene.dispose()
      engine.dispose()
    },
  }
}

const giraffe = (id, more = {}) => ({
  id,
  label: id,
  room: null,
  model: 'giraffe',
  position: [0, 0, 0],
  yaw: 0,
  scale: 1,
  wear: [],
  motion: null,
  ...more,
})
const inScene = (scene) => ({
  meshes: scene.meshes.length,
  geometries: scene.geometries.length,
  materials: scene.materials.length,
  multiMaterials: scene.multiMaterials.length,
  skeletons: scene.skeletons.length,
  nodes: scene.transformNodes.length,
  textures: scene.textures.length,
})

test('캐릭터 하나는 메시 하나이고, 차림이 같으면 지오메트리와 재질을 함께 쓴다', async () => {
  const s = await stage()
  try {
    const view = s.characterView(s.world, {})
    const container = await s.load()
    const before = inScene(s.scene)
    const [a, b, bare] = [['cape'], ['cape'], []].map((wear, i) => {
      const c = giraffe('g' + i, { wear })
      const body = view.spawn(c, 'giraffe', container, s.info)
      view.dress(body, c, 0, { now: true })
      return body
    })
    assert.equal(s.scene.meshes.length, before.meshes + 3)
    // Leather and cloth differ in colour only: one draw for both.
    assert.equal(a.mesh.subMeshes.length, 1)
    assert.equal(a.mesh.getTotalVertices(), 24)
    assert.equal(bare.mesh.getTotalVertices(), 12)
    assert.equal(a.mesh.geometry, b.mesh.geometry)
    assert.notEqual(a.mesh.geometry, bare.mesh.geometry)
    assert.equal(
      a.mesh.material.subMaterials[0],
      bare.mesh.material.subMaterials[0],
    )
    // Dressed alike, but each stands on its own joints.
    assert.notEqual(a.mesh.skeleton, b.mesh.skeleton)
    assert.notEqual(a.nodes.get('Neck'), b.nodes.get('Neck'))

    for (const body of [a, b, bare]) view.release(body)
    assert.deepEqual(inScene(s.scene), before)
    assert.equal(s.world.owners.size, 0)
  } finally {
    s.dispose()
  }
})

test('차림을 고치면 그 캐릭터만 바뀌고 되돌리면 같은 지오메트리로 돌아온다', async () => {
  const s = await stage()
  try {
    const view = s.characterView(s.world, {})
    const container = await s.load()
    const c = giraffe('edited', { wear: ['cape'] })
    const [edited, other] = [c, giraffe('other', { wear: ['cape'] })].map((c) => {
      const body = view.spawn(c, 'giraffe', container, s.info)
      view.dress(body, c, 0, { now: true })
      return body
    })
    const shared = other.mesh.geometry
    const fit = { cape: { hem_length: 0.5 } }
    for (const look of [{ wear: [] }, { fit }]) {
      view.dress(edited, { ...c, ...look }, 0, { now: true })
      assert.notEqual(edited.mesh.geometry, shared)
      assert.equal(other.mesh.geometry, shared)
      view.dress(edited, c, 0, { now: true })
      assert.equal(edited.mesh.geometry, shared)
    }
    assert.equal(s.scene.geometries.filter((g) => g === shared).length, 1)

    // Pressing one character's clay copies its vertices first.
    const rest = shared.getVerticesData('position').slice()
    edited.mesh.makeGeometryUnique()
    const pressed = edited.mesh.geometry
    assert.notEqual(pressed, shared)
    edited.mesh.setVerticesData('position', rest.map((v) => v + 1), true)
    assert.deepEqual(shared.getVerticesData('position'), rest)
    // The copy goes with the outfit it was made from.
    view.dress(edited, { ...c, wear: [] }, 0, { now: true })
    assert.ok(!s.scene.geometries.includes(pressed))
  } finally {
    s.dispose()
  }
})

test('차림이 바뀌어도 같은 표면의 셰이더를 버리지 않고 이어 쓴다', async () => {
  const s = await stage()
  try {
    const { FreeCamera } = await import('@babylonjs/core/Cameras/freeCamera.js')
    const { Vector3 } = await import('@babylonjs/core/Maths/math.vector.js')
    new FreeCamera('eye', new Vector3(0, 1, 10), s.scene).setTarget(Vector3.Zero())
    const view = s.characterView(s.world, {})
    const c = giraffe('only', { wear: ['cape'] })
    const body = view.spawn(c, 'giraffe', await s.load(), s.info)
    view.dress(body, c, 0, { now: true })
    view.place(body, c, s.info)
    s.scene.render()
    const { effect } = body.mesh.subMeshes[0]
    assert.ok(effect)
    // Fewer vertices, then more again: the ranges follow the geometry.
    for (const wear of [[], ['cape']]) {
      view.dress(body, { ...c, wear }, 0, { now: true })
      const { mesh } = body
      const end = mesh.subMeshes.at(-1)
      assert.equal(end.indexStart + end.indexCount, mesh.getTotalIndices())
      assert.equal(end.verticesStart + end.verticesCount, mesh.getTotalVertices())
      assert.equal(mesh.subMeshes.length, mesh.material.subMaterials.length)
      // Held through the change, not looked up again by the next frame.
      assert.ok(mesh.subMeshes[0].effect === effect)
      s.scene.render()
      assert.ok(mesh.subMeshes[0].effect === effect)
    }
  } finally {
    s.dispose()
  }
})

test('새 차림은 정해진 시간씩 만들고 다 될 때까지 입던 것을 보인다', async () => {
  const s = await stage()
  try {
    const dressed = []
    const view = s.characterView(s.world, { onDressed: (body) => dressed.push(body) })
    const container = await s.load()
    const before = inScene(s.scene)
    const c = giraffe('g', { wear: ['cape'] })
    const body = view.spawn(c, 'giraffe', container, s.info)
    view.dress(body, c, 0)
    assert.equal(body.drawn, false)
    assert.equal(body.mesh.isEnabled(), false)
    let slices = 0
    while (view.working) {
      view.work(0)
      slices++
    }
    assert.ok(slices > 1, '한 번에 만들었습니다')
    assert.equal(body.drawn, true)
    assert.deepEqual(dressed, [body])

    const worn = body.mesh.geometry
    view.dress(body, { ...c, wear: [] }, 0)
    view.work(0)
    assert.equal(body.mesh.geometry, worn)
    // Changing back drops what was being made.
    view.dress(body, c, 0)
    assert.equal(view.working, false)
    assert.equal(body.mesh.geometry, worn)

    // A character that leaves while its outfit is made leaves nothing.
    view.dress(body, { ...c, wear: [] }, 0)
    view.work(0)
    view.release(body)
    assert.equal(view.working, false)
    assert.deepEqual(inScene(s.scene), before)
  } finally {
    s.dispose()
  }
})

test('늦게 온 캐릭터는 자리를 받기 전에 어느 프레임에도 보이지 않는다', async () => {
  const s = await stage()
  try {
    const { characterLayer } = await import('../web/characters/index.js')
    const cast = characterLayer(s.world, { fileUrl: () => s.url, standIn: false })
    cast.setLibrary({ models: [s.info], motions: [], fallback: null })
    const place = [9, 0, 4]
    const layout = { characters: [giraffe('late', { wear: ['cape'], position: place })] }
    cast.update(layout)
    let shown = 0
    // The layer dresses characters before this observer sees the same frame.
    s.scene.onBeforeRenderObservable.add(() => {
      for (const mesh of s.scene.meshes) {
        if (!mesh.isEnabled()) continue
        shown++
        assert.deepEqual(mesh.parent.position.asArray(), place)
      }
    })
    for (let i = 0; i < 200 && shown < 3; i++) {
      s.scene.onBeforeRenderObservable.notifyObservers(s.scene)
      await new Promise((done) => setTimeout(done, 5))
    }
    assert.equal(cast.state(layout, layout.characters[0]), 'ready')
    assert.ok(shown >= 3)
  } finally {
    s.dispose()
  }
})

test('만들 수 없는 차림은 입던 것을 밀어내지 않고 준비됐다고 하지 않는다', async (t) => {
  t.mock.method(console, 'error', () => {})
  const s = await stage()
  try {
    const settled = []
    const view = s.characterView(s.world, { onDressed: (body) => settled.push(body) })
    const container = await s.load()
    const cape = container.meshes.find((m) => /cape/i.test(m.name) && m.getTotalVertices())
    cape.getVerticesData = () => {
      throw Error('읽을 수 없는 정점')
    }
    const c = giraffe('g')
    const body = view.spawn(c, 'giraffe', container, s.info)
    view.dress(body, c, 0, { now: true })
    view.place(body, c, s.info)
    const worn = body.mesh.geometry
    for (const now of [false, true]) {
      view.dress(body, { ...c, wear: ['cape'] }, 0, { now })
      view.work(Infinity)
      assert.equal(view.working, false)
      assert.equal(body.mesh.geometry, worn)
      assert.equal(body.mesh.isEnabled(), true)
    }
    const first = view.spawn(c, 'giraffe', container, s.info)
    view.dress(first, { ...c, wear: ['cape'] }, 0)
    view.work(Infinity)
    assert.equal(first.drawn, false)
    assert.equal(first.failed, true)
    assert.ok(settled.includes(body) || settled.includes(first))
    view.release(first)
    view.release(body)
  } finally {
    s.dispose()
  }
})

test('캐릭터를 지우면 메시·지오메트리·재질·골격이 모두 풀린다', async () => {
  const s = await stage()
  try {
    const { characterLayer } = await import('../web/characters/index.js')
    const empty = inScene(s.scene)
    let loaded = 0
    const cast = characterLayer(s.world, {
      fileUrl: () => s.url,
      standIn: false,
      onLoad: () => loaded++,
    })
    cast.setLibrary({ models: [s.info], motions: [], fallback: null })
    const a = giraffe('a', { wear: ['cape'] })
    const b = giraffe('b')
    const frame = () => s.scene.onBeforeRenderObservable.notifyObservers(s.scene)
    const settle = async (layout) => {
      cast.update(layout)
      for (let i = 0; i < 200; i++) {
        frame()
        await new Promise((done) => setTimeout(done, 5))
        if (layout.characters.every((c) => cast.state(layout, c) === 'ready')) return
      }
      assert.fail('캐릭터가 준비되지 않았습니다')
    }
    await settle({ characters: [a, b] })
    assert.ok(loaded > 0)
    assert.deepEqual(cast.stats().levels, { 0: 2 })
    assert.equal(s.scene.meshes.filter((m) => m.isEnabled()).length, 2)
    const both = inScene(s.scene)

    // One leaves: its joints and what only it wore go with it.
    cast.update({ characters: [b] })
    const one = inScene(s.scene)
    assert.equal(one.meshes, both.meshes - 1)
    assert.equal(one.geometries, both.geometries - 1)
    assert.equal(one.skeletons, both.skeletons - 1)
    assert.equal(one.materials, both.materials)
    assert.ok(one.nodes < both.nodes)

    // The last leaves, and the library lets go of the file.
    cast.update({ characters: [] })
    cast.setLibrary({ models: [], motions: [], fallback: null })
    // The scene keeps the one lookup table all its materials share.
    assert.deepEqual(s.scene.textures, [s.scene.environmentBRDFTexture])
    assert.deepEqual({ ...inScene(s.scene), textures: 0 }, empty)
    assert.equal(s.world.owners.size, 0)
  } finally {
    s.dispose()
  }
})

test('단계가 바뀌어 메시가 교체되면 점토는 새 정점을 다시 누른다', async () => {
  const s = await stage()
  try {
    const { clayLayer, updateStudioClay } =
      await import('../web/studio-clay-layer.js')
    const { clayPresets } = await import('../web/clay-field.js')
    const container = await s.load()
    const view = s.characterView(s.world, {})
    const c = giraffe('clay')
    const body = view.spawn(c, 'giraffe', container, s.info)
    view.dress(body, c, 0, { now: true })
    const rest = body.mesh.getVerticesData('position').slice()
    const layer = clayLayer()
    const world = { scene: s.scene, rooms: new Map(), instances: new Map() }
    const cast = { root: () => body.root, head: () => false, bounds: () => body.model.bounds }
    const press = () => {
      updateStudioClay(layer, world, cast, {
        characters: [c],
        defaults: { clay: { characters: clayPresets.strong } },
      })
      return body.mesh.getVerticesData('position').slice()
    }
    const pressed = press()
    assert.notDeepEqual(pressed, rest)
    // Another look and back again: the same vertices, pressed the same way.
    view.dress(body, { ...c, wear: ['cape'] }, 0, { now: true })
    const caped = press()
    assert.deepEqual(caped.slice(0, pressed.length), pressed)
    view.dress(body, c, 0, { now: true })
    assert.deepEqual(body.mesh.getVerticesData('position'), rest)
    assert.deepEqual(press(), pressed)
  } finally {
    s.dispose()
  }
})
