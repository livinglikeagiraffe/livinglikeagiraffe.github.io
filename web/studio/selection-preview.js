import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Color4 } from '@babylonjs/core/Maths/math.color'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture'
import { mainPart } from './main-part.js'

// Shared placement-relative camera and fitting. Posing is done by the cast;
// framing only needs the skinned bounds when the model or its shape changes.
function previewFraming(world, canvas) {
  const { scene } = world
  const camera = new ArcRotateCamera(
    '선택 보기',
    Math.PI / 4,
    1.1,
    10,
    Vector3.Zero(),
    scene,
  )
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA
  camera.overrideCloneAlphaBetaRadius = true
  const pivot = new TransformNode('선택 보기 기준', scene)
  camera.parent = pivot
  camera.minZ = 0.01
  let selected,
    selection,
    dirty = false,
    measurePose = false,
    framing = 0
  let meshes = []
  let halfHeight = 1
  let aspect = 0
  function frameCamera() {
    if (!selected || selected.isDisposed()) return []
    selected.computeWorldMatrix(true)
    pivot.position.copyFrom(selected.absolutePosition)
    pivot.rotationQuaternion = selected.absoluteRotationQuaternion
    const ratio = canvas.width / canvas.height
    if (!dirty && ratio === aspect) return meshes
    aspect = ratio
    const toPivot = pivot.computeWorldMatrix(true).clone().invert()
    const min = new Vector3(Infinity, Infinity, Infinity)
    const max = min.scale(-1)
    const corners = []
    meshes = [selected, ...selected.getChildMeshes()].filter(
      (m) =>
        m.isEnabled() &&
        m.isVisible &&
        m.getTotalVertices?.() > 0 &&
        m.material,
    )
    if (!meshes.length) return meshes
    for (const mesh of meshes) {
      mesh.computeWorldMatrix(true)
      if (mesh.skeleton && measurePose) mesh.refreshBoundingInfo(true, true)
      for (const point of mesh.getBoundingInfo().boundingBox.vectorsWorld) {
        const local = Vector3.TransformCoordinates(point, toPivot)
        min.minimizeInPlace(local)
        max.maximizeInPlace(local)
        corners.push(point)
      }
    }
    measurePose = false
    camera.setTarget(min.add(max).scale(0.5))
    camera.radius = Math.max(0.3, Vector3.Distance(min, max) * 1.5)
    const view = camera.getViewMatrix(true)
    let extent = 0.01
    for (const corner of corners) {
      const point = Vector3.TransformCoordinates(corner, view)
      extent = Math.max(extent, Math.abs(point.x) / aspect, Math.abs(point.y))
    }
    framing ||= extent * 1.3
    halfHeight = Math.max(framing, extent * 1.04)
    setFrustum(halfHeight, aspect)
    dirty = false
    return meshes
  }
  function setFrustum(height, ratio) {
    camera.orthoTop = height
    camera.orthoBottom = -height
    camera.orthoRight = height * ratio
    camera.orthoLeft = -camera.orthoRight
  }
  scene.onDisposeObservable.addOnce(() => {
    camera.dispose()
    pivot.dispose()
  })
  function invalidate(pose = true) {
    dirty = true
    measurePose ||= pose
    if (selected) world.wake()
  }
  return {
    camera,
    get dirty() {
      return dirty
    },
    get selected() {
      return selected && !selected.isDisposed()
    },
    update: frameCamera,
    /** Where the subject stands in the picture: centre and radii, 0 to 1. */
    ground(radius) {
      const at = Vector3.TransformCoordinates(
        pivot.position,
        camera.getViewMatrix(),
      )
      const halfWidth = halfHeight * aspect
      return {
        x: 0.5 + at.x / halfWidth / 2,
        y: 0.5 - at.y / halfHeight / 2,
        rx: radius / halfWidth / 2,
        ry: (radius * Math.abs(Math.cos(camera.beta))) / halfHeight / 2,
      }
    },
    fitSurface(scale, ratio) {
      setFrustum(halfHeight * scale, ratio)
    },
    /** Fills the picture with `box`: its middle and half side, 0 to 1, from
     * the bottom left. */
    closeUp({ x, y, half }) {
      const { orthoLeft: left, orthoBottom: bottom } = camera
      const wide = camera.orthoRight - left
      const tall = camera.orthoTop - bottom
      camera.orthoLeft = left + (x - half) * wide
      camera.orthoRight = left + (x + half) * wide
      camera.orthoBottom = bottom + (y - half) * tall
      camera.orthoTop = bottom + (y + half) * tall
    },
    select(node, next) {
      canvas.hidden = !node
      const changed =
        next?.id !== selection?.id || next?.type !== selection?.type
      if (!changed && node === selected) return false
      if (changed) {
        camera.alpha = Math.PI / 4
        camera.beta = 1.1
      }
      selection = next
      selected = node
      framing = 0
      meshes = []
      invalidate()
      return true
    },
    invalidate,
    orbit(yaw, pitch) {
      if (!selected) return
      camera.alpha += yaw
      camera.beta = Math.max(
        0.01,
        Math.min(Math.PI - 0.01, camera.beta + pitch),
      )
      invalidate(false)
    },
  }
}

// Small inspector portrait. This view shares the screen with the world.
export function selectionPreview(world, canvas, playing) {
  const { scene } = world
  const framing = previewFraming(world, canvas)
  const ctx = canvas.getContext('2d')
  const target = new RenderTargetTexture(
    '선택 보기',
    { width: canvas.width, height: canvas.height },
    scene,
  )
  target.activeCamera = framing.camera
  target.clearColor = new Color4(0, 0, 0, 0)
  target.samples = 4
  target.renderParticles = false
  target.renderSprites = false
  let busy = false,
    version = 0,
    lastFrame = 0,
    surfaceFrame = -1
  const observer = scene.onAfterRenderObservable.add(async () => {
    if (busy || !framing.selected) return
    const now = performance.now()
    if (
      !framing.dirty &&
      world.claySurfaceFrame === surfaceFrame &&
      !(playing() && now - lastFrame >= 100)
    )
      return
    const meshes = framing.update()
    if (!meshes.length) return
    target.renderList = meshes
    if (!target.isReadyForRendering()) {
      framing.invalidate(false)
      return
    }
    busy = true
    lastFrame = now
    surfaceFrame = world.claySurfaceFrame
    const request = version
    try {
      target.render()
      const pixels = await target.readPixels()
      if (request === version && pixels) {
        ctx.putImageData(
          new ImageData(
            new Uint8ClampedArray(
              pixels.buffer,
              pixels.byteOffset,
              pixels.byteLength,
            ),
            canvas.width,
            canvas.height,
          ),
          0,
          0,
        )
      }
    } finally {
      busy = false
    }
  })
  scene.onDisposeObservable.addOnce(() => {
    version++
    scene.onAfterRenderObservable.remove(observer)
    target.dispose()
  })
  return {
    select(node, selection) {
      if (!framing.select(node, selection)) return
      version++
      target.renderList = []
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    },
    orbit: framing.orbit,
    invalidate: framing.invalidate,
  }
}

// Still pictures of what stands in the world — furniture, a dressed character,
// a whole room — drawn from the thing itself so its material and light are the
// real ones. One at a time, between frames, so the scene keeps moving.
export function placedThumbnails(world, nodeOf, { width, height }) {
  const { scene } = world
  const canvas = document.createElement('canvas')
  Object.assign(canvas, { width, height })
  const ctx = canvas.getContext('2d')
  const framing = previewFraming(world, canvas)
  const target = new RenderTargetTexture(
    '놓인 것의 그림',
    { width, height },
    scene,
  )
  target.activeCamera = framing.camera
  target.clearColor = new Color4(0, 0, 0, 0)
  target.samples = 4
  target.renderParticles = false
  target.renderSprites = false
  let disposed = false
  scene.onDisposeObservable.addOnce(() => {
    disposed = true
    target.dispose()
  })
  const afterFrame = () =>
    new Promise((resolve) => {
      scene.onAfterRenderObservable.addOnce(resolve)
      world.wake()
    })
  async function draw(selection) {
    await afterFrame()
    const node = nodeOf(selection)
    if (disposed || !node) return null
    framing.select(node, { ...selection, type: 'picture' })
    target.renderList = framing.update()
    try {
      if (!target.renderList.length) return null
      for (let tries = 0; !target.isReadyForRendering(); tries++) {
        if (tries > 90) return null
        await afterFrame()
        if (disposed || node.isDisposed()) return null
      }
      target.render()
      let bytes = await target.readPixels()
      if (disposed || !bytes) return null
      const part = mainPart(bytes, width, height)
      if (part) {
        framing.closeUp(part)
        target.render()
        bytes = await target.readPixels()
        if (disposed || !bytes) return null
      }
      const image = ctx.createImageData(width, height)
      const row = width * 4
      for (let y = 0; y < height; y++) {
        const from = (height - 1 - y) * row
        image.data.set(bytes.subarray(from, from + row), y * row)
      }
      ctx.putImageData(image, 0, 0)
      return canvas.toDataURL('image/png')
    } finally {
      framing.select(null, null)
      if (!disposed) target.renderList = []
    }
  }
  let queue = Promise.resolve()
  /** Resolves to a picture of the placed `selection`, or null. */
  return (selection) =>
    (queue = queue.then(() => draw(selection)).catch(() => null))
}

/** Radius in metres of the shadow under a character. */
const STANDING = 0.6

// Full character editor. Selecting the character owns both its animation
// focus and the exclusive render pass; leaving it releases both together.
// `backdrop` is the colour behind it, as a hex string.
export function characterStage(world, canvas, cast, { backdrop }) {
  const { scene } = world
  const behind = Color4.FromHexString(backdrop + 'ff')
  const framing = previewFraming(world, canvas)
  const ctx = canvas.getContext('2d')
  let release
  // A soft shadow under the feet, so the character stands instead of floats.
  // The picture is opaque, so it is multiplied over the ground.
  function shade() {
    const { x, y, rx, ry } = framing.ground(STANDING)
    ctx.save()
    ctx.globalCompositeOperation = 'multiply'
    ctx.translate(x * canvas.width, y * canvas.height)
    ctx.scale(rx * canvas.width, ry * canvas.height)
    const soft = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
    soft.addColorStop(0, 'rgba(70, 62, 50, .34)')
    soft.addColorStop(0.45, 'rgba(70, 62, 50, .16)')
    soft.addColorStop(1, 'rgba(70, 62, 50, 0)')
    ctx.fillStyle = soft
    ctx.fillRect(-1, -1, 2, 2)
    ctx.restore()
  }
  function draw() {
    const meshes = framing.update()
    if (!meshes.length) return
    const aspect = canvas.width / canvas.height
    const source = scene.getEngine().getRenderingCanvas()
    const w = Math.min(source.width, source.height * aspect)
    const h = w / aspect
    if (!h) return
    framing.fitSurface(source.height / h, source.width / source.height)
    const previousCamera = scene.activeCamera
    const { clearColor } = scene
    const candidates = scene.getActiveMeshCandidates
    const renderTargets = scene.renderTargetsEnabled
    // Disabling render targets skips their refresh, but Babylon can still
    // composite the world camera's cached selection outline into this pass.
    const otherCameraLayers = (scene.effectLayers ?? []).filter(
      (layer) =>
        layer.isEnabled && layer.camera && layer.camera !== framing.camera,
    )
    try {
      for (const layer of otherCameraLayers) layer.isEnabled = false
      scene.activeCamera = framing.camera
      scene.clearColor = behind
      scene.getActiveMeshCandidates = () => ({
        data: meshes,
        length: meshes.length,
      })
      scene.renderTargetsEnabled = false
      scene.render()
      ctx.drawImage(
        source,
        (source.width - w) / 2,
        (source.height - h) / 2,
        w,
        h,
        0,
        0,
        canvas.width,
        canvas.height,
      )
      shade()
    } finally {
      for (const layer of otherCameraLayers) layer.isEnabled = true
      scene.renderTargetsEnabled = renderTargets
      scene.getActiveMeshCandidates = candidates
      scene.activeCamera = previousCamera
      scene.clearColor = clearColor
    }
  }
  scene.onDisposeObservable.addOnce(() => release?.())
  return {
    select(id) {
      const node = id ? cast.root(id) : null
      if (!framing.select(node, id ? { id } : null)) return
      cast.focusPreview(id)
      release?.()
      release = node ? world.showEditorStage(draw) : null
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    },
    orbit: framing.orbit,
    invalidate: framing.invalidate,
  }
}
