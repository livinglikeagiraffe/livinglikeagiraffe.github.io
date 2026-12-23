import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector.js'

// Apply the shortest rotation from the current beam to the picked target.
// This retains a rectangular panel's roll when a producer adjusts its aim.
export function aimShape(light, target) {
  const toward = Vector3.FromArray(target).subtract(
    Vector3.FromArray(light.position),
  )
  if (toward.lengthSquared() < 0.000001) return null
  const old = Quaternion.FromArray(light.shape.rotation).normalize()
  const forward = new Vector3(0, 0, -1).applyRotationQuaternion(old)
  const delta = Quaternion.Identity()
  Quaternion.FromUnitVectorsToRef(forward, toward.normalize(), delta)
  return { ...light.shape, rotation: delta.multiply(old).normalize().asArray() }
}
