import { Color3, Color4 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { PointLight } from '@babylonjs/core/Lights/pointLight'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import '@babylonjs/core/Shaders/shadowMap.vertex'
import '@babylonjs/core/Shaders/shadowMap.fragment'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'

// The ZIP contains the miniatures, without the photographic backdrop or lamps.
// Paint contact shadows at the footprints once, in world space. The transparent
// edges allow the field to continue when a visitor pans beyond a corner.
function field(scene, canvas, bounds) {
  const mint = getComputedStyle(canvas)
    .getPropertyValue('--color-visitor-field')
    .trim()
  scene.clearColor = Color4.FromHexString((mint || '#72c6c9') + 'ff')
  const footprints = [...bounds.values()]
  const min = footprints.reduce(
    (a, b) => Vector3.Minimize(a, b.min),
    footprints[0].min,
  )
  const max = footprints.reduce(
    (a, b) => Vector3.Maximize(a, b.max),
    footprints[0].max,
  )
  const span = Math.max(max.x - min.x, max.z - min.z) * 1.5
  const ground = MeshBuilder.CreateGround(
    '방 아래 그림자',
    { width: span, height: span },
    scene,
  )
  ground.position.copyFrom(min.add(max).scale(0.5))
  ground.position.y = min.y - 0.02
  ground.isPickable = false
  const size = 1024,
    scale = size / span
  const texture = new DynamicTexture('바닥 음영', size, scene, true)
  texture.hasAlpha = true
  const ctx = texture.getContext()
  ctx.fillStyle = 'black'
  ctx.shadowColor = 'rgba(10, 42, 46, .46)'
  // Draw the source rectangles offscreen, leaving only their blurred shadows.
  ctx.shadowOffsetX = 2 * size - 0.5 * scale
  ctx.shadowOffsetY = 0.65 * scale
  ctx.shadowBlur = 1.95 * scale
  for (const { min, max } of footprints)
    ctx.fillRect(
      size / 2 - 2 * size + (min.x - ground.position.x) * scale,
      size / 2 + (min.z - ground.position.z) * scale,
      (max.x - min.x) * scale,
      (max.z - min.z) * scale,
    )
  texture.update(false)
  const mat = new StandardMaterial('바닥 음영', scene)
  mat.disableLighting = true
  mat.emissiveColor = new Color3(0.03, 0.15, 0.18)
  mat.opacityTexture = texture
  mat.backFaceCulling = false
  ground.material = mat
}

// A shared clay material spans many rooms. Keep its textures, vertex colours,
// and any Studio overrides; only the indoor light balance is local.
function bounce(room, center, tint, color, power) {
  const materials = new Map()
  const meshes = room.getChildMeshes()
  for (const mesh of meshes) {
    const base = mesh.material
    if (
      !base?.albedoColor ||
      mesh.sourceMesh ||
      base.emissiveColor?.toLuminance() > 0
    )
      continue
    if (!materials.has(base)) {
      const lit = base.clone(base.name + ' / ' + room.name)
      lit.albedoColor.multiplyInPlace(tint)
      materials.set(base, lit)
    }
    mesh.material = materials.get(base)
  }
  const glow = new PointLight(room.name, center, room.getScene())
  glow.intensity = power
  glow.diffuse = color
  glow.specular = color.scale(0.16)
  glow.includedOnlyMeshes = meshes
}

export function visitorModel({
  scene,
  canvas,
  rooms,
  meshes,
  motion,
  roomBounds,
}) {
  field(scene, canvas, roomBounds)
  const [fill, key] = scene.lights
  scene.imageProcessingConfiguration.contrast = 1.07
  fill.intensity = 0.54
  fill.diffuse = new Color3(0.81, 0.93, 1)
  fill.groundColor = new Color3(0.19, 0.14, 0.12)
  fill.specular = Color3.Black()
  key.intensity = 1.14
  key.diffuse = new Color3(1, 0.91, 0.8)
  key.direction.copyFromFloats(-0.55, -1, 0.3)
  key.position.copyFromFloats(58, 80, -36)
  key.shadowMinZ = 1
  key.shadowMaxZ = 180
  const sauna = rooms.get('sauna'),
    party = rooms.get('release')
  if (sauna)
    bounce(
      sauna,
      sauna.getAbsolutePosition().add(new Vector3(6, 2.6, -5.1)),
      new Color3(0.25, 0.14, 0.12),
      new Color3(1, 0.47, 0.23),
      37,
    )
  if (party)
    bounce(
      party,
      party.getAbsolutePosition().add(new Vector3(6, 3.5, -9)),
      new Color3(0.37, 0.65, 0.74),
      new Color3(0.19, 1, 0.96),
      19,
    )

  // The model is static. One depth pass is shared by all rooms and cameras.
  // Exclude glass and keep mobile filtering costs bounded.
  const shadow = new ShadowGenerator(2048, key)
  shadow.usePercentageCloserFiltering = true
  shadow.filteringQuality = ShadowGenerator.QUALITY_MEDIUM
  shadow.bias = 0.0001
  shadow.normalBias = 0.029
  shadow.darkness = 0.08
  const map = shadow.getShadowMap()
  map.refreshRate = map.constructor.REFRESHRATE_RENDER_ONCE
  for (const mesh of meshes) {
    if (!mesh.material || !mesh.getTotalVertices()) continue
    motion.include(mesh)
    mesh.receiveShadows = true
    if (mesh.material.alpha === 1 && mesh.isEnabled())
      shadow.addShadowCaster(mesh, false)
  }
  return {
    linger: 0,
    frame: (authored) => authored,
    snap: (half) => half,
    select() {},
    advance() {},
    resolution: (level) => scene.getEngine().setHardwareScalingLevel(level),
    draw: () => scene.render(),
    place() {},
    reset: () => map.resetRefreshCounter(),
    dispose: () => shadow.dispose(),
  }
}
