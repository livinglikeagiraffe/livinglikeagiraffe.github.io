import test from 'node:test'
import assert from 'node:assert/strict'
import '@babylonjs/core/Culling/ray.js'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine.js'
import { Scene } from '@babylonjs/core/scene.js'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera.js'
import { Ray } from '@babylonjs/core/Culling/ray.js'
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js'
import { pickOnly, occluders } from '../web/plate-proxies.js'

function world() {
  const engine = new NullEngine()
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  new FreeCamera('관람', new Vector3(0, 0, 50), scene).setTarget(Vector3.Zero())
  const rooms = new Map()
  const meshes = []
  for (const [id, x] of [
    ['a', 0],
    ['b', 1000],
  ]) {
    const room = new TransformNode(id, scene)
    room.position.x = x
    room.rotation.y = 0.7
    rooms.set(id, room)
    for (let i = 0; i < 3; i++) {
      const mesh = MeshBuilder.CreateBox(id + i, { size: 2 }, scene)
      mesh.parent = room
      mesh.position.set(i * 3, i, -i)
      // A mirrored part turns its triangles inside out.
      mesh.scaling.set(i === 1 ? -1.5 : 1, 1, 2)
      meshes.push(mesh)
    }
  }
  const mask = new StandardMaterial('가림', scene)
  return { engine, scene, rooms, meshes, mask }
}

test('방마다 한 번 그리는 가림 형상이 원래 메시와 같은 삼각형을 갖는다', () => {
  const { engine, scene, rooms, meshes, mask } = world()
  const merged = occluders(scene, rooms, meshes, mask)
  assert.equal(merged.length, rooms.size)
  const corners = (mesh) => {
    const at = mesh.getVerticesData('position')
    const matrix = mesh.computeWorldMatrix(true)
    return Array.from(mesh.getIndices(), (i) =>
      Vector3.TransformCoordinates(Vector3.FromArray(at, i * 3), matrix),
    )
  }
  const before = meshes.flatMap(corners)
  const after = merged.flatMap(corners)
  assert.equal(after.length, before.length)
  for (const [i, p] of before.entries())
    assert.ok(Vector3.Distance(p, after[i]) < 1e-3)
  engine.dispose()
})

test('원래 메시는 클릭만 받고 프레임에서는 화면 안 가림이 캐릭터보다 먼저 그려진다', () => {
  const { engine, scene, rooms, meshes, mask } = world()
  pickOnly(scene, meshes)
  scene.render()
  assert.equal(scene.getActiveMeshes().length, 0)
  occluders(scene, rooms, meshes, mask)
  const character = MeshBuilder.CreateBox('캐릭터', { size: 1 }, scene)
  character.material = new StandardMaterial('캐릭터', scene)
  const drawn = []
  for (const mesh of scene.meshes)
    mesh.onBeforeRenderObservable?.add(() => drawn.push(mesh.name))
  scene.render()
  // The other room is out of view.
  assert.deepEqual(drawn, ['배경 가림 · a', '캐릭터'])
  character.dispose()
  drawn.length = 0
  scene.render()
  assert.deepEqual(drawn, ['배경 가림 · a'])
  const down = new Ray(new Vector3(1000, 50, 0), new Vector3(0, -1, 0), 100)
  assert.equal(scene.pickWithRay(down).pickedMesh.name, 'b0')
  engine.dispose()
})
