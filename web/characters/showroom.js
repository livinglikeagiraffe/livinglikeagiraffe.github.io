import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera.js'
import { Camera } from '@babylonjs/core/Cameras/camera.js'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight.js'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight.js'
import { RenderTargetTexture } from '@babylonjs/core/Materials/Textures/renderTargetTexture.js'
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color.js'
import { Vector3 } from '@babylonjs/core/Maths/math.vector.js'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js'
import { Scene } from '@babylonjs/core/scene.js'
import { characterAssets } from './assets.js'
import { blendChannels, clipTracks, writePose } from './pose.js'
import { characterView } from './view.js'

// The 자료실's own stage: library models dressed and moving on their own,
// apart from the world. It is a second scene on the world's engine, so
// nothing here reaches the draft, the world's lights or its picking. One
// mannequin stands on the stage; another is posed for still pictures.

// Three-quarter view from the front.
const FRONT = { alpha: Math.PI / 2 - 0.5, beta: 1.36 }
// Still pictures of a pose, in pixels; portrait, because giraffes are.
const PICTURE = { width: 264, height: 330 }
// Moments of a clip compared for its still picture.
const MOMENTS = 16
const PICTURED = 2
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve))

/** A character without a place in the draft. */
function mannequin(assets, view, { layerMask } = {}) {
  let model = null
  let body = null
  let lease = null
  let use = null
  let motion = null
  let clip = null
  let channels = []
  const look = (wear) => ({
    id: 'showroom',
    label: '자료실',
    room: 'showroom',
    position: [0, 0, 0],
    yaw: 0,
    scale: 1,
    wear,
  })
  function stop() {
    use?.release()
    use = clip = motion = null
  }
  function leave() {
    stop()
    channels = []
    if (body) view.release(body)
    lease?.release()
    body = lease = model = null
  }
  return {
    get body() {
      return body
    },
    get info() {
      return assets.info(model)
    },
    /** Length of the motion under way, in seconds; 0 while standing. */
    get duration() {
      return clip?.duration ?? 0
    },
    /** Puts `next` on; false when it cannot be read or was asked to change. */
    async change(next, wear) {
      const info = assets.info(next)
      if (!info) {
        leave()
        return false
      }
      if (model !== next || lease?.file !== info.file) {
        leave()
        model = next
        const wanted = (lease = assets.acquireModel(next, 'immediate'))
        await wanted.ready
        if (lease !== wanted || !wanted.container) return false
        body = view.spawn(look(wear), wanted.file, wanted.container, info)
      }
      if (!body) return false
      view.dress(body, look(wear), 0, { now: true })
      view.place(body, look(wear), info)
      if (layerMask) body.mesh.layerMask = layerMask
      return true
    },
    /** Reads `next` (`file/clip`), or stands with null. */
    async perform(next) {
      if (next === motion) return
      const before = use
      motion = next
      if (!next || !body) {
        stop()
        channels = blendChannels(new Map(), body?.rest ?? new Map(), channels)
        return
      }
      const wanted = (use = assets.motionSet([next]).acquire('immediate'))
      const [source] = await wanted.ready
      before?.release()
      if (use !== wanted || !body) return
      clip = source && clipTracks(body.nodes, source)
      channels = blendChannels(
        clip ? new Map([[next, clip]]) : new Map(),
        body.rest,
        channels,
      )
    },
    pose(time) {
      if (clip)
        writePose({ clips: new Map([[motion, clip]]), channels }, [
          { clip: motion, time, weight: 1, loop: true },
        ])
    },
    /**
     * Holds the moment of the motion farthest from standing: what tells one
     * walk or wave from another in a still picture.
     */
    strike() {
      const nodes = [...body.nodes.values()]
      const joints = (time) => {
        this.pose(time)
        body.root.computeWorldMatrix(true)
        return nodes.map((node) => {
          node.computeWorldMatrix(true)
          return node.getAbsolutePosition().clone()
        })
      }
      if (!clip) return joints(0)
      const [first, ...later] = Array.from({ length: MOMENTS }, (_, i) =>
        joints((clip.duration * i) / MOMENTS),
      )
      let best = { time: 0, far: 0 }
      later.forEach((at, i) => {
        const far = at.reduce(
          (sum, p, k) => sum + Vector3.DistanceSquared(p, first[k]),
          0,
        )
        if (far > best.far)
          best = { time: (clip.duration * (i + 1)) / MOMENTS, far }
      })
      joints(best.time)
    },
    leave,
  }
}

/** `backdrop` is the stage's colour as a hex string. */
export function characterShowroom(world, { fileUrl, backdrop, onReady }) {
  let disposed = false
  const scene = new Scene(world.scene.getEngine(), { virtual: true })
  scene.useRightHandedSystem = true
  scene.animationsEnabled = false
  scene.clearColor = Color4.FromColor3(Color3.FromHexString(backdrop), 1)
  const sky = new HemisphericLight('무대 하늘빛', new Vector3(0, 1, 0.2), scene)
  sky.intensity = 0.95
  sky.groundColor = new Color3(0.62, 0.6, 0.6)
  const light = (name, direction, intensity) =>
    (new DirectionalLight(name, new Vector3(...direction), scene).intensity =
      intensity)
  light('무대 주광', [-0.9, -1.5, -1.1], 1.55)
  light('무대 윤곽광', [1, -0.6, 1], 0.7)
  const eye = (name) => {
    const camera = new ArcRotateCamera(
      name,
      FRONT.alpha,
      FRONT.beta,
      12,
      Vector3.Zero(),
      scene,
    )
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA
    camera.minZ = 0.01
    return camera
  }
  const camera = eye('무대 보기')
  camera.layerMask = 1
  scene.activeCamera = camera
  const room = new TransformNode('무대', scene)
  // What characterView asks of a world, for a place without clay or glass.
  const place = {
    scene,
    rooms: new Map([['showroom', room]]),
    owners: new Map(),
    styleMaterial() {},
    hideFromGlass() {},
    includeClay() {},
    includeClayGiraffe() {},
  }
  const assets = characterAssets(scene, { fileUrl })
  const look = { standIn: false }
  const star = mannequin(
    assets,
    characterView(place, { ...look, shadows: true }),
    { layerMask: 1 },
  )
  const stand = mannequin(assets, characterView(place, look), {
    layerMask: PICTURED,
  })

  // ---- Stage ----
  let shown = null
  let wanted = null
  let release = null
  let began = 0
  let zoom = 1
  const moving = () => !!release && star.duration > 0
  const stopDrawing = world.keepDrawing(moving)
  function frame(view, info, { width, height }, tight = 1) {
    // Raised arms and a leap still fit: poses are compared at one scale.
    const half = (info.height * 0.62) / tight
    const wide = info.height * 0.4
    const aspect = width / height
    const top = Math.max(half, wide / aspect)
    view.setTarget(new Vector3(0, info.height * 0.5, 0))
    view.radius = info.height * 4
    view.orthoTop = top
    view.orthoBottom = -top
    view.orthoRight = top * aspect
    view.orthoLeft = -view.orthoRight
  }
  function draw() {
    const engine = scene.getEngine()
    if (star.body && star.info) {
      star.pose((performance.now() - began) / 1000)
      const { alpha, beta } = camera
      frame(
        camera,
        star.info,
        { width: engine.getRenderWidth(), height: engine.getRenderHeight() },
        zoom,
      )
      camera.alpha = alpha
      camera.beta = beta
    }
    scene.render()
  }

  // ---- Pictures ----
  let surface = null
  let queue = Promise.resolve()
  function createSurface() {
    const view = eye('그림 보기')
    view.layerMask = PICTURED
    const target = new RenderTargetTexture('동작 그림', PICTURE, scene)
    target.activeCamera = view
    target.clearColor = new Color4(0, 0, 0, 0)
    target.samples = 4
    target.renderParticles = target.renderSprites = false
    const canvas = document.createElement('canvas')
    Object.assign(canvas, PICTURE)
    return { view, target, canvas, ctx: canvas.getContext('2d') }
  }
  async function render({ model, motion }) {
    if (disposed) return null
    const s = (surface ??= createSurface())
    if (!(await stand.change(model, []))) return null
    await stand.perform(motion)
    if (disposed || !stand.body) return null
    const { mesh, skeleton } = stand.body
    stand.strike()
    mesh.computeWorldMatrix(true)
    skeleton.prepare(true)
    frame(s.view, stand.info, PICTURE, 1.14)
    s.target.renderList = [mesh]
    for (let tries = 0; !s.target.isReadyForRendering(); tries++) {
      if (tries > 120) return null
      await nextFrame()
      if (disposed) return null
    }
    s.target.render()
    const bytes = await s.target.readPixels()
    if (disposed || !bytes) return null
    const { width, height } = PICTURE
    const image = s.ctx.createImageData(width, height)
    const row = width * 4
    for (let y = 0; y < height; y++) {
      const from = (height - 1 - y) * row
      image.data.set(bytes.subarray(from, from + row), y * row)
    }
    s.ctx.putImageData(image, 0, 0)
    return s.canvas.toDataURL('image/png')
  }

  world.scene.onDisposeObservable.addOnce(() => {
    disposed = true
    stopDrawing?.()
    release?.()
    star.leave()
    stand.leave()
    assets.dispose()
    scene.dispose()
  })

  return Object.freeze({
    setLibrary(library) {
      assets.setLibrary(library)
      shown = null
      if (wanted) this.show(wanted)
    },
    /**
     * Puts `{ model, wear, motion }` on the stage in place of the world, or
     * gives the canvas back with null. Resolves once it can be seen.
     */
    async show(next) {
      wanted = next
      if (!next) {
        release?.()
        release = shown = null
        return
      }
      release ??= world.showEditorStage(draw)
      const key = JSON.stringify([next.model, next.wear, next.motion])
      if (key === shown) return
      shown = key
      const turned = star.info?.id !== next.model
      const ready = await star.change(next.model, next.wear)
      if (disposed || shown !== key || !ready) return
      if (turned) this.face()
      await star.perform(next.motion)
      if (disposed || shown !== key) return
      began = performance.now()
      world.wake()
      onReady?.()
    },
    /** True once what was asked for stands on the stage. */
    get ready() {
      return !!star.body
    },
    orbit(yaw, pitch) {
      camera.alpha += yaw
      camera.beta = Math.max(0.5, Math.min(1.62, camera.beta + pitch))
      world.wake()
    },
    zoom(factor) {
      zoom = Math.max(1, Math.min(4, zoom * factor))
      world.wake()
    },
    face() {
      Object.assign(camera, FRONT)
      zoom = 1
      world.wake()
    },
    /** A still picture of `{ model, motion }`, or null. One at a time. */
    picture: (what) =>
      (queue = queue.then(() => render(what)).catch(() => null)),
  })
}
