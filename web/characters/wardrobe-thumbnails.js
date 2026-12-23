import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js'
import { Camera } from '@babylonjs/core/Cameras/camera.js'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js'
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture.js'
import { Color4 } from '@babylonjs/core/Maths/math.color.js'
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js'
import { Scene } from '@babylonjs/core/scene.js'
import { characterAssets } from './assets.js'

const SIZE = 224
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

// Pictures of a library model: one of its wearables on its own, or without an
// `item` the bare model. One lazy, isolated render surface. Never equip a real character or include
// the wardrobe model in the editor's render, picking, shadows or undo history.
export function wardrobeThumbnails(owner, fileUrl) {
  let surface,
    disposed = false
  let queue = Promise.resolve()
  const cache = new Map()

  function createSurface() {
    const scene = new Scene(owner.getEngine(), { virtual: true })
    scene.useRightHandedSystem = true
    scene.animationsEnabled = false
    const camera = new ArcRotateCamera(
      '옷 썸네일',
      1.23,
      1.24,
      5,
      Vector3.Zero(),
      scene,
    )
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA
    camera.minZ = 0.001
    scene.activeCamera = camera
    new HemisphericLight(
      '옷 기본광',
      new Vector3(0, 1, -0.25),
      scene,
    ).intensity = 1.35
    new DirectionalLight('옷 윤곽광', new Vector3(-1, -2, 1), scene).intensity =
      1.9
    const target = new RenderTargetTexture('옷 썸네일', SIZE, scene)
    target.activeCamera = camera
    target.clearColor = new Color4(0, 0, 0, 0)
    target.samples = 4
    target.renderParticles = false
    target.renderSprites = false
    const assets = characterAssets(scene, { fileUrl })
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = SIZE
    return {
      scene,
      camera,
      target,
      assets,
      canvas,
      ctx: canvas.getContext('2d'),
      slot: null,
      container: null,
    }
  }

  async function render(model, item) {
    if (disposed) return null
    const s = (surface ??= createSurface())
    s.assets.setLibrary({ models: [model], motions: [] })
    const file = s.assets.info(model.id)?.file
    if (file !== s.slot?.file) {
      const next = s.assets.acquireModel(model.id)
      await next?.ready
      if (disposed || !next?.container) {
        next?.release()
        return null
      }
      s.container?.removeAllFromScene()
      s.slot?.release()
      s.slot = next
      s.container = next.container
      s.container.addAllToScene()
    }
    if (!s.container) return null
    // The bare model leaves out what can be put on and its reduced copies.
    const named = new Set(
      item
        ? item.nodes
        : [
            ...(model.wearables ?? []).flatMap((w) => w.nodes),
            ...(model.display?.lods ?? model.lods ?? []).map((lod) => lod.node),
          ],
    )
    const meshes = s.container.meshes.filter((m) => {
      if (!m.getTotalVertices?.() || !m.material) return false
      for (let node = m; node; node = node.parent)
        if (named.has(node.name)) return !!item
      return !item
    })
    if (!meshes.length) return null
    const min = new Vector3(Infinity, Infinity, Infinity)
    const max = min.scale(-1)
    for (const m of meshes) {
      m.computeWorldMatrix(true)
      const box = m.getBoundingInfo().boundingBox
      min.minimizeInPlace(box.minimumWorld)
      max.maximizeInPlace(box.maximumWorld)
    }
    const span = Vector3.Distance(min, max)
    if (!Number.isFinite(span) || span <= 0) return null
    const { camera, target } = s
    camera.setTarget(min.add(max).scale(0.5))
    camera.radius = Math.max(span * 2, 0.1)
    const view = camera.getViewMatrix(true)
    let extent = 0.001
    for (const m of meshes)
      for (const p of m.getBoundingInfo().boundingBox.vectorsWorld) {
        const v = Vector3.TransformCoordinates(p, view)
        extent = Math.max(extent, Math.abs(v.x), Math.abs(v.y))
      }
    const half = extent * 1.15
    camera.orthoLeft = camera.orthoBottom = -half
    camera.orthoRight = camera.orthoTop = half
    target.renderList = meshes
    try {
      // Compiling a material for the first time can take a few frames.
      for (let frame = 0; frame < 90; frame++) {
        await nextFrame()
        if (disposed) return null
        if (!target.isReadyForRendering()) continue
        target.render()
        const bytes = await target.readPixels()
        if (disposed || !bytes) return null
        const image = s.ctx.createImageData(SIZE, SIZE)
        for (let y = 0; y < SIZE; y++) {
          const offset = (SIZE - 1 - y) * SIZE * 4
          image.data.set(
            bytes.subarray(offset, offset + SIZE * 4),
            y * SIZE * 4,
          )
        }
        if (!image.data.some((value, index) => index % 4 === 3 && value))
          return null
        s.ctx.putImageData(image, 0, 0)
        return s.canvas.toDataURL('image/png')
      }
      return null
    } finally {
      if (!disposed) target.renderList = []
    }
  }

  owner.onDisposeObservable.addOnce(() => {
    disposed = true
    if (surface) {
      surface.container?.removeAllFromScene()
      surface.slot?.release()
      surface.assets.dispose()
      surface.scene.dispose()
    }
    cache.clear()
  })

  return (model, item) => {
    if (disposed || !model || (item && !item.nodes?.length))
      return Promise.resolve(null)
    const key = JSON.stringify([model.display?.file ?? model.file, item?.nodes])
    if (!cache.has(key)) {
      const result = queue
        .then(() => render(model, item))
        .catch(() => null)
      queue = result
      cache.set(key, result)
      if (cache.size > 128) cache.delete(cache.keys().next().value)
    }
    return cache.get(key)
  }
}
