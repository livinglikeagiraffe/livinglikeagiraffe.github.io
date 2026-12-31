import { Quaternion } from '@babylonjs/core/Maths/math.vector.js'
import { Color3 } from '@babylonjs/core/Maths/math.color.js'

// Only changes made in Studio override a matching node in the web delivery.
// Mesh materials are shared across several objects in this file.
export function placeWebItems(rooms, items, changes) {
  const materials = new Map()
  for (const {
    id,
    hidden,
    room,
    position,
    rotation,
    scale,
    color,
    finish,
  } of changes) {
    const node = items.get(id)
    if (!node) throw Error('새 모델에서 배치할 가구를 찾지 못했습니다.')
    if (hidden) {
      node.setEnabled(false)
      continue
    }
    if (room) node.parent = rooms.get(room)
    if (position) node.position.copyFromFloats(...position)
    if (rotation) node.rotationQuaternion = Quaternion.FromArray(rotation)
    if (scale) node.scaling.copyFromFloats(...scale)
    if (!color && !finish) continue
    for (const mesh of [node, ...node.getChildMeshes()]) {
      const base = mesh.material
      if (!base) continue
      const key = [base.uniqueId, color, finish].join('/')
      if (!materials.has(key)) {
        const material = base.clone(key)
        if (color && material.albedoColor)
          material.albedoColor = Color3.FromHexString(color).toLinearSpace()
        if (finish) material.roughness = finish === 'matte' ? 0.88 : 0.22
        materials.set(key, material)
      }
      mesh.material = materials.get(key)
    }
  }
}
