import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'

const paper = '#eeeae3'
export const floorBackground = Color4.FromHexString(paper + 'ff')

// The courtyard image includes the cast shadows, so only use it for the authored
// courtyard footprint. Older worlds and rearranged rooms keep live footprints.
const courtyard = {
  supporters: [12, -12], sauna: [0, -12], vintage: [12, 0], sports: [12, -12],
  plaza: [12, -24], rooftop: [0, -24], construction: [24, -24],
}
function matchesCourtyard({ rooms, layout }) {
  return rooms.length === 7 &&
    layout.items.some(i => i.kind === 'supporters-altar' || i.kind === 'rooftop-dj-stage') &&
    rooms.every(({ id, position: p, rotation: q, scale }) => {
      const expected = courtyard[id]
      return Array.isArray(expected) && p[0] === expected[0] && p[2] === expected[1] &&
        p[1] === 0 && scale.every(v => v === 1) &&
        Math.abs(q[id === 'supporters' ? 1 : 3]) > 0.999999
    })
}

export async function addStudioFloor(scene, rooms, state) {
  const olive = matchesCourtyard(state)
  const plate = new Image()
  plate.src = olive ? '/images/courtyard-floor.jpg' : '/images/studio-floor.jpg'
  try {
    await plate.decode()
  } catch {
    return // Keep the warm scene background when the plate cannot be loaded.
  }
  const span = olive ? 256 : 240
  const size = olive ? plate.naturalWidth : 1024
  const scale = size / span
  const floor = MeshBuilder.CreateGround(
    '스튜디오 바닥',
    { width: span, height: span },
    scene,
  )
  if (olive) floor.position.set(12, -0.26, -18)
  else floor.position.set(32, -0.31, -24)
  floor.isPickable = false
  const texture = new DynamicTexture('바닥 조명', size, scene, true)
  const ctx = texture.getContext()
  ctx.drawImage(plate, 0, 0, size, size)
  if (olive) {
    // Keep the plate at its authored 128 m scale even at the pan limits.
    texture.wrapU = texture.wrapV = DynamicTexture.CLAMP_ADDRESSMODE
    texture.uScale = texture.vScale = 2
    texture.uOffset = texture.vOffset = -0.5
  } else {
    const fade = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    )
    fade.addColorStop(0, 'rgba(238,234,227,0.17)')
    fade.addColorStop(0.48, 'rgba(238,234,227,0.35)')
    fade.addColorStop(1, paper)
    ctx.fillStyle = fade
    ctx.fillRect(0, 0, size, size)
    // World-space contact shadows follow each room's footprint, including reimports.
    for (const room of rooms.values()) {
      const { min, max } = room.getHierarchyBoundingVectors(true)
      const w = (max.x - min.x) * scale
      const h = (max.z - min.z) * scale
      if (!(w > 0 && h > 0)) continue
      ctx.save()
      ctx.shadowColor = 'rgba(41,32,21,0.26)'
      ctx.shadowBlur = 2 * scale
      ctx.shadowOffsetX = scale
      ctx.shadowOffsetY = scale
      ctx.fillStyle = 'rgba(57,48,38,0.26)'
      ctx.fillRect(
        size / 2 + (min.x - floor.position.x) * scale,
        size / 2 + (min.z - floor.position.z) * scale,
        w,
        h,
      )
      ctx.restore()
    }
  }
  texture.update(false)
  const mat = new StandardMaterial('스튜디오 배경', scene)
  mat.disableLighting = true
  mat.diffuseColor = Color3.Black()
  mat.specularColor = Color3.Black()
  mat.emissiveTexture = texture
  mat.backFaceCulling = false
  floor.material = mat
  // The studio's camera can go below the floor and look up into the rooms.
  const camera = scene.activeCamera
  scene.onBeforeRenderObservable.add(() => {
    floor.isVisible = camera.position.y >= floor.position.y
  })
}
