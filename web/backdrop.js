import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { mountPlate } from './plate.js'
import { pickOnly, occluders } from './plate-proxies.js'
import { addStudioFloor } from './studio-floor.js'
import { detailTexture } from './detail-texture.js'
import { installSurfaceLight } from './surface-light.js'

const extras = (node) => node.metadata?.gltf?.extras ?? {}

// Owns how the world behind the characters is drawn, what hides a character
// and what a click hits. The world file decides the kind once, here:
//
// - plate: a rendered picture under a transparent canvas (ADR 0010)
// - baked: older publications, meshes with their light in textures (ADR 0009)
// - draft: the studio's meshes under live light
//
// Each kind answers the same calls:
//
// linger             ms the canvas keeps drawing after its last change
// frame(authored)    the { span, right, up } the overview fills
// snap(half, height) half the view height, moved to a sharper size nearby
// select(room)       the room in focus, or null
// advance(now, pan, dragging)  runs before a frame is drawn
// resolution(level)  the canvas's hardware scaling level
// draw()             draws the canvas
// place(view)        follows the camera; called only when the view changed
// reset()            the WebGL context came back empty
// dispose()
export async function openBackdrop(world) {
  if (world.draft) return meshBackdrop(world)
  const plate = [...world.rooms.values()]
    .map((node) => extras(node).plate)
    .find(Boolean)
  return plate ? plateBackdrop(world, plate) : bakedBackdrop(world)
}

/**
 * The visitor's light on glass and characters. It must exist before the world
 * file is read: a material keeps room for the lights it loads with, and the
 * file's own lamps would take that room.
 */
export function visitorLights(scene) {
  const fill = new HemisphericLight('환경', new Vector3(0, 1, 0), scene)
  fill.intensity = 0.85
  const sun = new DirectionalLight(
    '관람 조명',
    new Vector3(-0.5, -1, -0.4),
    scene,
  )
  sun.intensity = 0.65
  sun.position = new Vector3(60, 70, 12)
}

// The meshes are the picture: they draw, hide and take clicks themselves.
// A draft needs nothing more; its live light belongs to the editor.
async function meshBackdrop({ scene, state, rooms, meshes, motion }) {
  if (meshes.some((mesh) => mesh.material && extras(mesh.material).riragiBeam))
    (await import('./beam.js')).installBeams(scene, meshes)
  for (const mesh of meshes) motion.include(mesh)
  await addStudioFloor(scene, rooms, state)
  return {
    linger: 1250,
    frame: (authored) => authored,
    snap: (half) => half,
    select() {},
    advance() {},
    resolution: (level) => scene.getEngine().setHardwareScalingLevel(level),
    draw: () => scene.render(),
    place() {},
    reset() {},
    dispose() {},
  }
}

async function bakedBackdrop(world) {
  const { scene, state, rooms, meshes, changed } = world
  const live = await meshBackdrop(world)
  const detail = detailTexture(scene, rooms, state.layerURL, changed)
  installSurfaceLight(meshes, detail?.state)
  if (!detail) return live
  // The full-resolution main view stays antialiased. Only live glass
  // needs this second pass. Avoid its 4x multisample target on phones.
  if (matchMedia('(pointer: coarse)').matches)
    scene._transmissionHelper?.updateOptions({ samples: 1, renderSize: 768 })
  return {
    ...live,
    select: detail.select,
    advance: detail.tick,
    reset: detail.reset,
    dispose: detail.dispose,
  }
}

function plateBackdrop({ scene, canvas, state, rooms, meshes }, plate) {
  const picture = mountPlate(canvas, plate, state.layerURL)
  scene.clearColor = new Color4(0, 0, 0, 0)
  scene.skipPointerMovePicking = true
  const mask = new StandardMaterial('배경 가림', scene)
  mask.disableLighting = true
  mask.disableColorWrite = true
  mask.backFaceCulling = false
  // The scene waits for every mesh's material, drawn or not. The loader's
  // default is a PBR shader no pixel would use.
  for (const mesh of meshes) if (!mesh.sourceMesh) mesh.material = mask
  pickOnly(scene, meshes)
  const layer = state.layout.characters?.length
    ? characterLayer(scene, rooms, meshes, mask)
    : pickingLayer(scene, canvas)
  const eye = Vector3.FromArray(plate.eye)
  const touch = matchMedia('(any-pointer: coarse)')
  return {
    ...layer,
    linger: 0,
    frame: () => ({
      span: plate.span,
      right: Vector3.FromArray(plate.right),
      up: Vector3.FromArray(plate.up),
    }),
    // Snap near-native displays to one physical pixel per source pixel.
    snap(half, height) {
      const native =
        (height * plate.span[1] * window.devicePixelRatio) / (2 * plate.height)
      return Math.abs(native / half - 1) < 0.08 ? native : half
    },
    select() {},
    advance() {},
    place({ project, width, height, metre, target, overview }) {
      const at = project(eye)
      picture.draw(
        at.x,
        at.y,
        (metre * plate.span[0]) / plate.width,
        (metre * plate.span[1]) / plate.height,
        width,
        height,
        target,
        width <= 760 || touch.matches ? overview : null,
      )
    },
    reset() {},
    dispose() {
      layer.dispose()
      picture.dispose()
    },
  }
}

// Characters draw over the picture, behind the shapes that hide them.
function characterLayer(scene, rooms, meshes, mask) {
  occluders(scene, rooms, meshes, mask)
  return {
    resolution: (level) => scene.getEngine().setHardwareScalingLevel(level),
    draw: () => scene.render(),
    dispose() {},
  }
}

// Without characters the canvas shows nothing. It stays at CSS size and only
// keeps the camera matrices that pins and picking read.
function pickingLayer(scene, canvas) {
  canvas.style.opacity = '0'
  return {
    resolution() {},
    draw: () => scene.updateTransformMatrix(true),
    dispose: () => canvas.style.removeProperty('opacity'),
  }
}
