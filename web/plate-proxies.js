import { Vector3 } from '@babylonjs/core/Maths/math.vector.js'
import { Mesh } from '@babylonjs/core/Meshes/mesh.js'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData.js'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js'

// A plate already holds the picture of the world. Its model file only says
// where a click lands and what stands in front of a character.

/** Leaves `meshes` to picking: no frame visits, places or draws them. */
export function pickOnly(scene, meshes) {
  const proxies = new Set(meshes)
  for (const mesh of proxies) mesh.freezeWorldMatrix()
  let drawn = null
  let counted = 0
  // Babylon announces an added mesh a task later, after a frame may have
  // been drawn without it; the count is already right.
  scene.onMeshRemovedObservable.add(() => {
    drawn = null
  })
  scene.getActiveMeshCandidates = () => {
    if (!drawn || counted !== scene.meshes.length) {
      const data = scene.meshes.filter((mesh) => !proxies.has(mesh))
      drawn = { data, length: data.length }
      counted = scene.meshes.length
    }
    return drawn
  }
}

function merged(name, scene, meshes) {
  let vertices = 0,
    corners = 0
  for (const mesh of meshes) {
    vertices += mesh.getTotalVertices()
    corners += mesh.getTotalIndices()
  }
  const positions = new Float32Array(vertices * 3)
  const indices = new Uint32Array(corners)
  const point = new Vector3()
  let vertex = 0,
    corner = 0
  for (const mesh of meshes) {
    const from = mesh.getVerticesData(VertexBuffer.PositionKind)
    const world = mesh.computeWorldMatrix(true)
    for (const index of mesh.getIndices()) indices[corner++] = vertex + index
    for (let i = 0; i < from.length; i += 3) {
      Vector3.TransformCoordinatesFromFloatsToRef(
        from[i],
        from[i + 1],
        from[i + 2],
        world,
        point,
      )
      point.toArray(positions, vertex++ * 3)
    }
  }
  const data = new VertexData()
  data.positions = positions
  data.indices = indices
  const mesh = new Mesh(name, scene)
  data.applyToMesh(mesh)
  return mesh
}

/**
 * Draws the shape of `meshes` as one mesh per room, so a room off screen
 * costs nothing. Opaque meshes draw in the order their materials were made:
 * `mask` must be older than any character's, so hidden pixels are rejected
 * before they are shaded.
 */
export function occluders(scene, rooms, meshes, mask) {
  const ids = new Map([...rooms].map(([id, node]) => [node, id]))
  const groups = new Map()
  for (const mesh of meshes) {
    if (!mesh.getTotalVertices()) continue
    let room = mesh
    while (room && !ids.has(room)) room = room.parent
    const id = ids.get(room)
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(mesh)
  }
  return [...groups].map(([id, parts]) => {
    const mesh = merged('배경 가림 · ' + (id ?? '방 밖'), scene, parts)
    mesh.material = mask
    mesh.isPickable = false
    mesh.freezeWorldMatrix()
    return mesh
  })
}
