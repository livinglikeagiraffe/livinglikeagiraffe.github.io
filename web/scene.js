import { studioRoomFocus } from './studio-room-focus.js'
import { sceneResolution } from './scene-resolution.js'
import { clayMotion } from './clay-motion.js'
import { resolvedSources } from '../shared/source-lights.mjs'
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression'
import decoderURL from '../node_modules/meshoptimizer/meshopt_decoder.cjs?url'
MeshoptCompression.Configuration.decoder.url = decoderURL
import { Engine } from '@babylonjs/core/Engines/engine'
import { Scene } from '@babylonjs/core/scene'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { Vector3, Quaternion, Matrix } from '@babylonjs/core/Maths/math.vector'
import { addStudioFloor, floorBackground } from './studio-floor.js'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { HemisphericLight } from '@babylonjs/core/Lights/hemisphericLight'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader'
// scene.pick and createPickingRay silently miss without the Ray side effect.
import '@babylonjs/core/Culling/ray'
import '@babylonjs/loaders/glTF/2.0'
import '@babylonjs/loaders/glTF/glTFFileLoader'
import { detailTexture } from './detail-texture.js'
import { installSurfaceLight } from './surface-light.js'
import {
  Navigation,
  explorationPose,
  bindExploration,
  roomPan,
  easeCamera,
  readerHeight,
} from './exploration.js'
import { IconButton, Pin, navigationCursor } from './ds/index.js'

const v = (arr) => Vector3.FromArray(arr)
export function openVisitorScene(view, state, actions) {
  return openScene(view, state, 'visitor', actions)
}
export function openEditorScene(view, state, actions) {
  return openScene(view, state, 'editor', actions)
}
export function openLayoutPreview(view, state, actions) {
  return openScene(view, state, 'layout', actions)
}

async function openScene(
  view,
  state,
  mode,
  {
    onRoom,
    tour = false,
    closeUp = false,
    onSpot,
    onSpotDown,
    onLight,
    onLightDown,
    onReady,
    // Visitor taps on a registered owner (a character); true when handled.
    onPick,
  } = {},
) {
  const editing = mode === 'editor'
  const studioCamera = editing
  const explore = !editing && tour
  const draft = editing || mode === 'layout'
  if (state.render !== (draft ? 'editor' : 'visitor'))
    throw Error('이 화면에 맞는 월드 모델을 다시 불러오세요.')
  const engine = new Engine(
    view.canvas,
    true,
    { stencil: true, preserveDrawingBuffer: false },
    false,
  )
  const scene = new Scene(engine)
  scene.useRightHandedSystem = true
  scene.clearColor = floorBackground
  const center = Vector3.Zero()
  // The world file may carry its author's camera direction (glTF axes,
  // pointing from the scene toward the camera). Older worlds keep the default.
  const [vx, vy, vz] = state.view?.direction ?? []
  const authored = vy > 0.2 && vy < 0.98
  const alpha = authored ? Math.atan2(vz, vx) : Math.PI / 4,
    beta = authored ? Math.acos(vy / Math.hypot(vx, vy, vz)) : Math.PI / 2 - 0.62
  const elevation = Math.PI / 2 - beta
  const camera = new ArcRotateCamera(
    '관람',
    alpha,
    beta,
    150,
    center.clone(),
    scene,
  )
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA
  if (studioCamera) {
    camera.lowerBetaLimit = null
    camera.upperBetaLimit = null
    camera.allowUpsideDown = true
  } else if (explore) {
    camera.lowerAlphaLimit = camera.upperAlphaLimit = null
    camera.lowerBetaLimit = camera.upperBetaLimit = null
  } else {
    camera.lowerAlphaLimit = camera.upperAlphaLimit = alpha
    camera.lowerBetaLimit = camera.upperBetaLimit = beta
  }
  if (!explore) camera.lowerRadiusLimit = camera.upperRadiusLimit = 150
  // The studio keeps the left button for selecting, moving and panning.
  if (studioCamera) {
    camera.inputs.removeByType('ArcRotateCameraMouseWheelInput')
    camera.panningSensibility = 0
    camera.attachControl(view.canvas, true, true, -1)
    camera.inputs.attached.pointers.buttons = [2]
    camera.movement.input.addEntry({
      source: 'pointer',
      button: 2,
      interaction: 'rotate',
    })
  }
  if (!draft) {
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
  let imported
  try {
    imported = await ImportMeshAsync(state.asset, scene, {
      pluginExtension: '.glb',
      pluginOptions: { gltf: { createInstances: !draft } },
    })
  } catch (e) {
    scene.dispose()
    engine.dispose()
    throw e
  }
  if (!draft && imported.meshes.some(m=>m.material?.metadata?.gltf?.extras?.riragiBeam)) {
    const {installBeams}=await import('./beam.js')
    installBeams(scene,imported.meshes)
  }
  const motion = clayMotion(scene, camera)
  motion.set(state.layout.defaults?.clayMotion)
  for (const mesh of imported.meshes) motion.include(mesh)
  const nodes = [...imported.meshes, ...imported.transformNodes]
  const extras = (n) => n?.metadata?.gltf?.extras || {}
  const rooms = new Map(
    nodes.filter((n) => extras(n).roomId).map((n) => [extras(n).roomId, n]),
  )
  const detail = !draft && detailTexture(scene,rooms,state.layerURL,() => {
    roomAppearance++
    wake()
  })
  if (!draft) installSurfaceLight(imported.meshes, detail?.state)
  // Floor footprints are measured once, before any furniture is added.
  const roomBounds = new Map(
    [...rooms].map(([id, n]) => {
      const { min, max } = n.getHierarchyBoundingVectors(true)
      return [id, { min, max }]
    }),
  )
  // A room's anchor may sit at a grid corner; pins and framing use its middle.
  function roomCenter(id) {
    const bounds = roomBounds.get(id)
    return bounds ? bounds.min.add(bounds.max).scale(0.5) : null
  }
  const roomFocus = editing ? studioRoomFocus(rooms) : null
  const showsRoomNode = (node) => !roomFocus || roomFocus.shows(node)
  if (roomFocus) {
    const all = scene.getActiveMeshCandidates.bind(scene)
    scene.getActiveMeshCandidates = () => roomFocus.candidates(all())
    scene.onNewMeshAddedObservable.add(roomFocus.invalidate)
    scene.onMeshRemovedObservable.add(roomFocus.invalidate)
  }
  // Frame the imported rooms before the studio floor expands the scene bounds.
  const bounds = scene.getWorldExtends()
  center.copyFrom(bounds.min.add(bounds.max).scale(0.5))
  camera.setTarget(center.clone())
  const worldSize = bounds.max.subtract(bounds.min)
  // Visitors pan until the edge of the world reaches the middle of the
  // screen: the floor point the camera looks at stays inside the world.
  camera.getViewMatrix(true)
  const sight = center.subtract(camera.position).normalize()
  const onFloor = (point) =>
    point.add(sight.scale((bounds.min.y - point.y) / sight.y))
  const panMin = Vector3.Minimize(bounds.min, onFloor(center)),
    panMax = Vector3.Maximize(bounds.max, onFloor(center))
  function keepInWorld() {
    if (studioCamera) return
    const at = onFloor(camera.target)
    camera.target.x += Math.min(panMax.x, Math.max(panMin.x, at.x)) - at.x
    camera.target.z += Math.min(panMax.z, Math.max(panMin.z, at.z)) - at.z
  }
  const overviewWidth = 1.18 * Math.hypot(worldSize.x, worldSize.z)
  const overviewHeight =
    overviewWidth * Math.sin(elevation) + worldSize.y * Math.cos(elevation)
  try {
    const floor = await addStudioFloor(scene, rooms, state)
    if (studioCamera && floor)
      scene.onBeforeRenderObservable.add(() => {
        floor.isVisible = camera.position.y >= floor.position.y
      })
  } catch (error) {
    scene.dispose()
    engine.dispose()
    throw error
  }
  const originals = new Map(
    nodes.filter((n) => extras(n).itemId).map((n) => [extras(n).itemId, n]),
  )
  let illumination
  if (draft) {
    try {
      const { studioIllumination } = await import('./studio-illumination.js')
      illumination = studioIllumination(
        scene,
        rooms,
        imported.meshes,
        state.sourceLights ?? [],
      )
    } catch (error) {
      scene.dispose()
      engine.dispose()
      throw error
    }
  }
  const templates = new Map()
  if (draft) {
    for (const node of originals.values()) {
      const kind = extras(node).kind
      if (templates.has(kind)) continue
      const copy = node.clone('기준 ' + kind, node.parent)
      copy.setEnabled(false)
      templates.set(kind, copy)
    }
  }
  let layout = state.layout,
    focus = null,
    zoom = 1,
    marks = []
  const guide = editing
    ? (await import('./light-guide.js')).lightGuide(scene, rooms)
    : null
  let sourceRows = []
  function updateIllumination(next) {
    sourceRows = resolvedSources(state.sourceLights ?? [], next.sourceLights)
    illumination.update(
      instances,
      next.lights ?? [],
      sourceRows,
      !!next.sourceLights?.length,
    )
  }
  const activeLight = () =>
    (layout.lights ?? []).find((l) => l.id === selectedLight) ||
    sourceRows.find((l) => l.id === selectedLight)
  let characterRoomsChanged = false
  if (illumination)
    scene.onBeforeRenderObservable.add(() => {
      if (!characterRoomsChanged) return
      characterRoomsChanged = false
      illumination.refreshMembership()
      updateIllumination(layout)
    })
  let selectedLight
  const pickOwners = new Map()
  const styledExtra = new WeakSet()
  let box,
    chosenSpot = null
  const styled = new Map(),
    materials = new WeakMap(),
    instances = new Map(originals)
  let roomAppearance = 0
  function applyItems(next) {
    roomAppearance++
    illumination.invalidateShadows()
    for (const [id, n] of instances)
      if (!next.items.some((i) => i.id === id)) {
        n.dispose()
        instances.delete(id)
      }
    for (const i of next.items) {
      let n = instances.get(i.id)
      if (!n) {
        n = templates.get(i.kind)?.clone(i.label, rooms.get(i.room))
        if (!n) continue
        n.setEnabled(true)
        instances.set(i.id, n)
        for (const mesh of [n, ...n.getChildMeshes()])
          if (mesh.getTotalVertices) motion.include(mesh)
      }
      n.parent = rooms.get(i.room)
      n.position.copyFromFloats(...i.position)
      n.scaling.copyFromFloats(...i.scale)
      n.rotationQuaternion = Quaternion.FromArray(i.rotation)
      for (const mesh of [n, ...n.getChildMeshes()].filter(
        (mesh) => mesh.material,
      )) {
        if (!materials.has(mesh)) materials.set(mesh, mesh.material)
        const base = materials.get(mesh)
        if (!base) continue
        const key = [base.uniqueId, i.color, i.finish].join('/')
        if (!styled.has(key)) {
          const mat = base.clone(key)
          if (i.color !== 'original' && mat.albedoColor)
            mat.albedoColor = Color3.FromHexString(i.color).toLinearSpace()
          if (i.finish !== 'original')
            mat.roughness = i.finish === 'matte' ? 0.88 : 0.22
          illumination.style(mat)
          styled.set(key, mat)
        }
        mesh.material = styled.get(key)
        mesh.receiveShadows = true
      }
    }
    roomFocus?.invalidate()
    updateIllumination(next)
  }
  // Anchors are independent of baked triangles and survive material batching.
  function spotWorld(s) {
    // While editing, follow the live node so a dragged item carries its pins.
    const live = editing && instances.get(s.anchor)
    if (live)
      return Vector3.TransformCoordinates(
        v(s.position),
        live.computeWorldMatrix(true),
      )
    const item = layout.items.find((i) => i.id === s.anchor)
    const room = rooms.get(item?.room || s.anchor)
    if (!room) return null
    let p = v(s.position)
    if (item)
      p = Vector3.TransformCoordinates(
        p,
        Matrix.Compose(
          v(item.scale),
          Quaternion.FromArray(item.rotation),
          v(item.position),
        ),
      )
    return Vector3.TransformCoordinates(p, room.computeWorldMatrix(true))
  }
  function markers() {
    view.overlay.replaceChildren()
    marks = []
    function add(label, pos, action, tone, down, selected = false) {
      const node = Pin({
        label,
        tone,
        selected,
        onClick: action,
        onPointerDown: down,
      })
      view.overlay.append(node)
      marks.push({
        node,
        pos,
        width: node.offsetWidth,
        height: node.offsetHeight,
      })
    }
    // Light pins appear only while a light is chosen in the outline; then every
    // lamp shows so the author can switch between them. Choosing furniture, a
    // spot, a character or the world hides them all.
    if (editing && activeLight()) {
      for (const lamp of [...(layout.lights ?? []), ...sourceRows]) {
        if (roomFocus && !roomFocus.allows(lamp.room)) continue
        const id = lamp.id,
          label = '조명 · ' + lamp.label
        const selected = id === selectedLight
        const node = IconButton({
          label,
          icon: 'light',
          size: 'sm',
          variant: selected ? 'primary' : 'secondary',
          className: 'studio-light-pin',
          pressed: selected,
          onClick: () => onLight?.(id),
        })
        node.addEventListener('pointerdown', (e) => onLightDown?.(id, e))
        view.overlay.append(node)
        marks.push({
          node,
          light: id,
          width: node.offsetWidth,
          height: node.offsetHeight,
          pos: () => {
            const current = id === selectedLight ? activeLight() : lamp
            if (!current) return null
            const room = rooms.get(current.room)
            return room
              ? Vector3.TransformCoordinates(
                  v(current.position),
                  room.getWorldMatrix(),
                )
              : v(current.position)
          },
        })
      }
    }
    if (tour || (!focus && !editing)) {
      for (const r of (tour && focus ? [...state.rooms].sort((a,b)=>Number(b.id===focus)-Number(a.id===focus)):state.rooms)) {
        const n = rooms.get(r.id)
        if (n)
          add(
            r.label,
            () => roomCenter(r.id),
            () => selectRoom(r.id),
            'place', undefined, tour && r.id===focus,
          )
      }
    }
    if (editing || focus)
      for (const s of layout.spots) {
        const anchorRoom = layout.items.find((i) => i.id === s.anchor)?.room ?? s.anchor
        if (roomFocus && !roomFocus.allows(anchorRoom)) continue
        if (
          !editing &&
          s.anchor !== focus &&
          !layout.items.some((i) => i.id === s.anchor && i.room === focus)
        )
          continue
        add(
          s.label,
          () => spotWorld(s),
          () => onSpot?.(s),
          'event',
          editing ? (event) => onSpotDown?.(s, event) : undefined,
          s.id === chosenSpot,
        )
      }
  }
  let readerInset = 0,
    photoInset = 0,
    photoWeight = 0,
    rightInset = 0,
    bottomInset = 0,
    flight = 0,
    insetFlight = 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let control
  const rig = [...rooms.values()]
    .map((n) => extras(n).exploration)
    .find(
      (r) =>
        Array.isArray(r) &&
        r.length === 7 &&
        r.every(Number.isFinite) &&
        r.slice(3).every((n) => n > 0),
    )
  const origin = rig ? v(rig.slice(0, 3)) : center.clone()
  const panSpan = rig?.[3] ?? Math.max(worldSize.x, worldSize.z, 1)
  const radius = rig?.[4] ?? 150
  const baseWidth =
    explore && rig ? rig[5] : tour ? overviewWidth * 0.87 : overviewWidth
  const baseHeight = explore && rig ? rig[6] : overviewHeight
  const destinations = new Map()
  let panLimit = 0.22,
    zoomLimit = 1
  if (tour)
    for (const id of rooms.keys()) {
      const delta = roomCenter(id).subtract(origin)
      const pan = roomPan(alpha, panSpan, delta.x, delta.z)
      panLimit = Math.max(panLimit, ...pan.map((v) => Math.abs(v) + 0.06))
      const factor =
        state.layout.roomTours?.find((r) => r.room === id)?.zoom ?? 1
      zoomLimit = Math.max(
        zoomLimit,
        (Math.max(baseWidth / 34, baseHeight / 28) * factor - 1) / 1.2,
      )
      const { min, max } = roomBounds.get(id)
      destinations.set(id, {
        pan,
        lift: delta.y,
        factor,
        size: max.subtract(min),
      })
    }
  const nav = new Navigation(panLimit, zoomLimit)
  function pose() {
    const p = explorationPose(alpha, elevation, panSpan, nav)
    camera.alpha = p.alpha
    camera.beta = p.beta
    camera.radius = radius * p.distance
    camera.target.copyFromFloats(
      origin.x + p.dx,
      origin.y + nav.lift,
      origin.z + p.dz,
    )
    zoom = p.zoom
  }
  function resize(skipEngine = false) {
    if (skipEngine !== true) engine.resize()
    const aspect =
      view.canvas.clientWidth / Math.max(1, view.canvas.clientHeight)
    const width = !tour && focus ? 45 : baseWidth
    const height = !tour && focus ? 33 : baseHeight
    // Reserve the desktop card's footprint only at the wide end of the
    // zoom range. Phones already reserve the deck through bottomInset.
    const overviewInset =
      closeUp && cardBounds && view.canvas.clientWidth > 760
        ? Math.min(0.4, 1 - cardBounds.top / Math.max(1, view.canvas.clientHeight)) *
          easeCamera(Math.max(0, 2 - zoom))
        : 0
    const visibleWidth = 1 - rightInset,
      visibleHeight = 1 - Math.max(bottomInset, overviewInset)
    const room = (rightInset > 0 || photoWeight > 0) && destinations.get(focus)
    const normalHeight =
      Math.max(
        width / (aspect * (room ? 1 : visibleWidth)),
        height / (room ? 1 : visibleHeight),
      ) / zoom
    let scale = 1 / normalHeight
    if (room) {
      // Blend projected scales so that a change of panel position never
      // zooms out to the whole world in the middle of the transition.
      function fit(w, h, factor = room.factor) {
        const framed = readerHeight(
          room.size,
          camera.alpha,
          camera.beta,
          (aspect * w) / h,
          factor,
        )
        return Number.isFinite(framed) && framed > 0
          ? h / framed
          : 1 / normalHeight
      }
      const articleWeight = readerInset
        ? Math.min(1, rightInset / readerInset)
        : 0
      scale =
        (1 - photoWeight - articleWeight) / normalHeight +
        // Leave space at the sheet edge and cap custom room zoom in the preview.
        photoWeight * fit(1, (1 - photoInset) * 0.94, Math.min(room.factor, 1)) +
        articleWeight * fit(1 - readerInset, 1)
    }
    const half = 0.5 / scale
    camera.orthoTop = half * visibleHeight
    camera.orthoBottom = camera.orthoTop - 2 * half
    camera.orthoLeft = -half * aspect * visibleWidth
    camera.orthoRight = camera.orthoLeft + 2 * half * aspect
  }
  // The panel arrives first. Let the camera settle a little later.
  const readerMs = 400
  function tween(update, ms, ease = easeCamera) {
    const start = performance.now()
    let frame = 0
    function step(time) {
      const t =
        reduce.matches || !ms
          ? 1
          : Math.min(1, Math.max(0, (time - start) / ms))
      update(ease(t))
      resize(true)
      wake()
      if (t < 1) frame = requestAnimationFrame(step)
    }
    step(start)
    return () => cancelAnimationFrame(frame)
  }
  function setViewportInsets(right, bottom, instant = false, preview = false) {
    if (!tour) return
    if (insetFlight) insetFlight()
    // Retain the full panel width throughout the closing animation.
    if (right) readerInset = right
    if (preview) photoInset = bottom
    const weight = photoWeight
    const x = rightInset,
      y = bottomInset
    if (instant) {
      rightInset = right
      bottomInset = bottom
      photoWeight = Number(preview)
      resize()
      wake()
      return
    }
    insetFlight = tween((t) => {
      rightInset = x + (right - x) * t
      bottomInset = y + (bottom - y) * t
      photoWeight = weight + (Number(preview) - weight) * t
    }, readerMs)
  }
  function cancelFlight() {
    if (flight) flight()
    flight = null
  }
  function selectRoom(id, { reading = false, instant = false } = {}) {
    cancelFlight()
    focus = id
    detail?.select(id)
    if (tour) {
      control?.stop()
      const [x, y] = nav.pan
      const level = nav.zoom,
        lift = nav.lift
      const destination = destinations.get(id)
      const [toX, toY] = destination?.pan ?? [0, 0]
      const aspect =
        view.canvas.clientWidth / Math.max(1, view.canvas.clientHeight)
      let fit =
        Math.max(baseWidth / aspect, baseHeight) / Math.max(34 / aspect, 28)
      if (closeUp && destination) {
        // Match the projected room at the final yaw and pitch, including
        // the space taken by the mobile deck. Preserve Studio zoom overrides.
        const poseAtRoom = explorationPose(alpha, elevation, panSpan, {
          pan: destination.pan, limit: nav.limit, zoom: 1,
        })
        const available = 1 - bottomInset
        const framed = readerHeight(
          destination.size, poseAtRoom.alpha, poseAtRoom.beta,
          aspect / available, 1.12,
        )
        if (Number.isFinite(framed) && framed > 0)
          fit = Math.max(baseWidth / aspect, baseHeight / available) * available / framed
      }
      const toZoom = destination
        ? Math.max(0.1, (fit * destination.factor - 1) / 1.2)
        : 0
      nav.frameRoom(toZoom)
      const quick = closeUp && destination && !reading && view.canvas.clientWidth <= 760
      flight = tween(
        (t) => {
          nav.pan = [x + (toX - x) * t, y + (toY - y) * t]
          nav.target = [...nav.pan]
          nav.zoom = nav.targetZoom = level + (toZoom - level) * t
          nav.lift = nav.targetLift =
            lift + ((destination?.lift ?? 0) - lift) * t
          pose()
        },
        instant ? 0 : quick ? 260 : closeUp && !destination ? 300 : reading ? readerMs : 540,
        quick ? (t) => 1 - (1 - t) ** 3 : easeCamera,
      )
    } else {
      const target = roomCenter(id) || center.clone()
      zoom = 1
      camera.setTarget(target)
      keepInWorld()
      resize()
      wake()
    }
    markers()
    onRoom?.(id)
  }
  function look(target, nextZoom = zoom) {
    wake()
    camera.setTarget(target.clone())
    keepInWorld()
    zoom = Math.min(10, Math.max(0.5, nextZoom))
    resize()
  }
  function magnify(factor, point) {
    cancelFlight()
    if(control)return control.zoomBy(factor>1?.1:-.1)
    const next = Math.min(10, Math.max(0.5, zoom * factor))
    if (point && next !== zoom) {
      // Keep the point under the pointer stationary as the orthographic window shrinks.
      const rect = view.canvas.getBoundingClientRect()
      const x =
        camera.orthoLeft + (point.x-rect.left)/rect.width*(camera.orthoRight-camera.orthoLeft)
      const y = camera.orthoTop - (point.y-rect.top)/rect.height*(camera.orthoTop-camera.orthoBottom)
      const offset = Vector3.TransformNormal(
        new Vector3(x, y, 0),
        camera.getViewMatrix().clone().invert(),
      )
      camera.target.addInPlace(offset.scale(1 - zoom / next))
      keepInWorld()
    }
    zoom = next
    resize()
    wake()
  }
  /** Moves the view by a pointer's travel in CSS pixels. */
  function pan(dx, dy) {
    // A pixel is the same length everywhere in an orthographic view, so the
    // floor under the pointer follows it exactly.
    const unit = (camera.orthoTop-camera.orthoBottom) / Math.max(1, view.canvas.clientHeight)
    camera.target.addInPlace(
      Vector3.TransformNormal(
        new Vector3(-dx * unit, dy * unit, 0),
        camera.getViewMatrix().clone().invert(),
      ),
    )
    keepInWorld()
    wake()
  }
  const gestures = new AbortController()
  if(!explore) view.canvas.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const unit =
        event.deltaMode === 1
          ? 16
          : event.deltaMode === 2
            ? view.canvas.clientHeight
            : 1
      magnify(
        Math.exp(-Math.max(-500, Math.min(500, event.deltaY * unit)) * 0.002),
        { x: event.clientX, y: event.clientY },
      )
    },
    { passive: false, signal: gestures.signal },
  )
  let pinchDistance = 0,
    multiTouch = false
  function span(touches) {
    return Math.hypot(
      touches[0].clientX - touches[1].clientX,
      touches[0].clientY - touches[1].clientY,
    )
  }
  if(!explore) for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    view.canvas.addEventListener(
      type,
      (event) => {
        const t = event.touches
        if (t.length !== 2) {
          pinchDistance = 0
          return
        }
        multiTouch = true
        const distance = span(t)
        if (type === 'touchmove' && pinchDistance > 0 && distance > 0) {
          event.preventDefault()
          magnify(distance / pinchDistance, {
            x: (t[0].clientX + t[1].clientX) / 2,
            y: (t[0].clientY + t[1].clientY) / 2,
          })
        }
        pinchDistance = distance
      },
      { passive: false, signal: gestures.signal },
    )
  }
  const deck = explore && view.host.querySelector('.tour-deck')
  let cardBounds
  // Pin metrics change when crossing the desktop breakpoint.
  const obs = new ResizeObserver(() => {
    if (deck)
      cardBounds = {
        left: deck.offsetLeft,
        top: deck.offsetTop,
        right: deck.offsetLeft + deck.offsetWidth,
      }
    if (tour)
      for (const m of marks) {
        const hidden = m.node.hidden
        m.node.hidden = false
        m.width = m.node.offsetWidth
        m.height = m.node.offsetHeight
        m.node.hidden = hidden
      }
    resize()
    wake()
  })
  obs.observe(view.host)
  if (deck) obs.observe(deck)
  const previous = { x: 0, y: 0 }
  // The primary pointer's last place while it may pan; null otherwise.
  let drag = null
  if (!studioCamera && !explore) {
    view.canvas.onpointerdown = (e) => {
      // A second finger makes the gesture a pinch until every finger lifts.
      multiTouch = !e.isPrimary
      drag = null
      if (!e.isPrimary) return
      previous.x = e.clientX
      previous.y = e.clientY
      if (e.button !== 0) return
      drag = { x: e.clientX, y: e.clientY, moved: false }
      view.canvas.setPointerCapture(e.pointerId)
    }
    view.canvas.onpointermove = (e) => {
      if (!drag || !e.isPrimary || multiTouch) return
      // Under the tap threshold nothing moves, so a press never shifts the view.
      if (
        !drag.moved &&
        Math.hypot(e.clientX - previous.x, e.clientY - previous.y) <= 6
      )
        return
      cancelFlight()
      drag.moved = true
      pan(e.clientX - drag.x, e.clientY - drag.y)
      drag.x = e.clientX
      drag.y = e.clientY
    }
    view.canvas.onpointercancel = () => {
      drag = null
    }
  }
  function pickAtPointer(event) {
      const rect = view.canvas.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      const mesh = scene.pick(x, y)?.pickedMesh
      for (let n = mesh; n; n = n.parent)
        if (pickOwners.has(n)) {
          if (onPick?.(pickOwners.get(n))) return
          break
        }
      for (let n = mesh; n; n = n.parent) {
        const id = extras(n).roomId
        if (id && (!focus || (explore && id !== focus))) {
          selectRoom(id)
          return
        }
      }
      if (focus) {
        const ray = scene.createPickingRay(
          x,
          y,
          Matrix.Identity(),
          camera,
        )
        // Test in anchor-local coordinates so the box rotates and scales with its owner.
        let nearest
        for (const s of layout.spots) {
          const item = layout.items.find((i) => i.id === s.anchor)
          if ((item?.room || s.anchor) !== focus) continue
          const room = rooms.get(focus).getWorldMatrix()
          const matrix = item
            ? Matrix.Compose(
                v(item.scale),
                Quaternion.FromArray(item.rotation),
                v(item.position),
              ).multiply(room)
            : room
          const local = ray.constructor.Transform(ray, matrix.clone().invert())
          const half = v(s.size).scale(0.5),
            point = v(s.position)
          if (
            local.intersectsBoxMinMax(point.subtract(half), point.add(half))
          ) {
            const distance = Vector3.Distance(ray.origin, spotWorld(s))
            if (!nearest || distance < nearest.distance)
              nearest = { s, distance }
          }
        }
        if (nearest) onSpot?.(nearest.s)
      }
    }
  if(explore){
    pose()
    navigationCursor(view.canvas,gestures.signal)
    control = bindExploration(view.canvas, gestures.signal, nav, {
      overlay: view.overlay,
      dragScale: () => {
        // Use the live orthographic span. A portrait phone fits the world
        // across its width, so dividing by screen height alone under-pans.
        const unit =
          (camera.orthoTop - camera.orthoBottom) /
          (Math.max(1, view.canvas.clientHeight) * panSpan)
        return [unit, unit / Math.max(0.35, Math.cos(camera.beta))]
      },
      pose: (moving) => {
        pose()
        resize(true)
        // Leave the last card in reach without keeping the old room active.
        // Do not rebuild the marker layer while a pointer is captured.
        if (focus && !moving && !nav.dragging && !flight) {
          const room = destinations.get(focus)
          const away =
            room &&
            Math.hypot(nav.pan[0] - room.pan[0], nav.pan[1] - room.pan[1]) *
              panSpan >
              Math.min(room.size.x, room.size.z) / 2
          if (!nav.roomZoom || (away && !nav.returnFrom)) {
            focus = null
            markers()
            onRoom?.(null, { keepCard: true })
          }
        }
        wake()
      },
      interrupt: cancelFlight,
      reset: () => {
        control.stop()
        cancelFlight()
        focus = null
        nav.reset()
        pose()
        resize(true)
        markers()
        wake()
        onRoom?.(null)
      },
      tap: pickAtPointer,
    })
  } else if(!studioCamera){
    view.canvas.onpointerup=e=>{
      if(e.isPrimary)drag=null
      if(!multiTouch&&Math.hypot(e.clientX-previous.x,e.clientY-previous.y)<=6)pickAtPointer(e)
    }
  }
  if (draft) applyItems(layout)
  markers()
  resize()
  view.loading.hidden = true
  let drawUntil = performance.now() + 1200,
    ready = false
  const wake = () => {
    drawUntil = performance.now() + 1250
  }
  for (const event of ['pointerdown', 'pointermove', 'wheel', 'touchend'])
    view.host.addEventListener(event, wake, { passive: true })
  engine.onContextRestoredObservable.add(() => {
    detail?.reset()
    roomAppearance++
    illumination?.invalidateShadows()
    wake()
  })
  scene.executeWhenReady(() => {
    ready = true
    wake()
    scene.onAfterRenderObservable.addOnce(() => onReady?.())
    performance.mark('riragi-world-ready')
  })
  // Anything playing an animation (a giraffe's motion) registers here and
  // keeps the scene drawing; otherwise it sleeps until the next interaction.
  const drawers = new Set()
  const animating = () => {
    for (const fn of drawers) if (fn()) return true
    return false
  }
  // Glass (KHR_materials_transmission) refracts a texture of the opaque
  // scene, which Babylon draws again for every frame: each mesh twice.
  // Meshes registered with hideFromGlass() stay out of that texture, and
  // the visitor scene, whose rooms never change, draws it again only when
  // the view or the clay motion changed.
  // The full-resolution main view stays antialiased. Only live glass
  // needs this second pass. Avoid its 4x multisample target on phones.
  if (detail && matchMedia('(pointer: coarse)').matches)
    scene._transmissionHelper?.updateOptions({samples: 1, renderSize: 768})
  const refraction = scene._transmissionHelper?.getOpaqueTarget() ?? null
  const unrefracted = new Set()
  let refracted = null,
    refractedFrom = -1,
    motionFrames = 0
  if (refraction) {
    refraction.getCustomRenderList = (pass, list, length) => {
      if (!unrefracted.size && !roomFocus?.room) return null
      if (!refracted || refractedFrom !== length) {
        refracted = list.slice(0, length).filter((m) => !unrefracted.has(m) && showsRoomNode(m))
        refractedFrom = length
      }
      return refracted
    }
    refraction.refreshRate = refraction.constructor.REFRESHRATE_RENDER_ONCE
    let drawn = ''
    scene.onBeforeRenderObservable.add(() => {
      const shot = [
        ...camera.target.asArray(),
        camera.alpha,
        camera.beta,
        camera.radius,
        roomAppearance,
        camera.orthoTop,
        camera.orthoRight,
        engine.getRenderWidth(),
        engine.getRenderHeight(),
        scene.meshes.length,
        motionFrames,
      ].join()
      if (ready && shot === drawn) return
      refracted = null
      drawn = shot
      refraction.resetRefreshCounter()
    })
  }
  const resolution = sceneResolution(
    (scale) => engine.setHardwareScalingLevel(scale),
    window.devicePixelRatio,
  )
  resolution.start()
  let stageRenderer = null
  engine.runRenderLoop(() => {
    if (view.host.inert || document.hidden) return resolution.pause()
    if (resolution.density(window.devicePixelRatio)) wake()
    const motionFrame = motion.advance(performance.now())
    if (motionFrame) {
      motionFrames++
      illumination?.invalidateShadows()
    }
    const idle =
      ready &&
      !motionFrame &&
      !animating() &&
      performance.now() > drawUntil &&
      !camera.inertialAlphaOffset &&
      !camera.inertialBetaOffset
    if (idle && !resolution.settle()) return
    if (stageRenderer) return stageRenderer()
    if (ready && !idle) resolution.frame(performance.now())
    if (detail && ready) {
      let selected = focus
      if (!focus && nav.zoom > .65 && !nav.dragging && !nav.returnFrom) {
        // Free pinch/pan may centre a room without selecting its card.
        let nearest = Infinity
        for (const [id, dest] of destinations) {
          const d = Math.hypot(nav.pan[0]-dest.pan[0],nav.pan[1]-dest.pan[1])*panSpan
          if (d < nearest && d < Math.max(dest.size.x,dest.size.z) * .55) {
            nearest = d
            selected = id
          }
        }
      }
      detail.select(selected)
      detail.tick(performance.now(), [nav.zoom,...nav.pan,nav.lift].join(),nav.dragging)
    }
    scene.render()
    const width = view.canvas.clientWidth,
      height = view.canvas.clientHeight
    const port = camera.viewport.toGlobal(width, height)
    const project = (pos) =>
      Vector3.Project(
        pos,
        Matrix.IdentityReadOnly,
        scene.getTransformMatrix(),
        port,
      )
    const activePin =
      selectedLight && marks.find((m) => m.light === selectedLight)
    const anchor = activePin?.pos()
    const handle = anchor && project(anchor)
    const placed = []
    for (const m of marks) {
      const pos = m.pos()
      if (!pos) {
        m.node.hidden = true
        continue
      }
      const p = project(pos)
      if (handle && m !== activePin) {
        // A nearby HTML pin would swallow the tip of a 3D arrow or rotation
        // ring. Give the selected tool its screen space until deselection.
        const dx = Math.max(0, Math.abs(p.x - handle.x) - m.width / 2)
        const middle = m.light ? p.y : p.y - m.height / 2
        const dy = Math.max(0, Math.abs(middle - handle.y) - m.height / 2)
        if (Math.hypot(dx, dy) < 78) {
          m.node.hidden = true
          continue
        }
      }
      if (
        (m.light || tour) &&
        (p.x < 0 ||
          p.x > width ||
          p.y < 0 ||
          p.y > height ||
          p.z < 0 ||
          p.z > 1)
      ) {
        m.node.hidden = true
        continue
      }
      m.node.hidden = false
      const edge = m.width / 2 + (explore ? 8 : 0)
      const x = Math.max(edge, Math.min(width - edge, p.x))
      let y = p.y
      if (tour && m.node.classList.contains('ui-pin--place')) {
        // Separate adjacent labels by the smallest displacement. Never
        // cascade a row of pins downwards across neighbouring rooms.
        const belowHeader = width <= 760 && (x < 128 || x > width - 110)
        y = Math.max(y, belowHeader ? 96 : m.height / 2 + 8)
        const overCard = cardBounds && x + m.width / 2 > cardBounds.left &&
          x - m.width / 2 < cardBounds.right
        const ceiling = overCard ? cardBounds.top - m.height / 2 - 10 : height - m.height/2
        y = Math.min(y, ceiling)
        const spacing=m.height+5
        const overlap=cy=>placed.some(b=>Math.abs(x-b.x)<(m.width+b.width)/2+2&&Math.abs(cy-b.y)<spacing)
        if(overlap(y)){
          for(let d=1;d<=spacing*3;d++){
            if(!overlap(y-d)&&y-d>m.height/2){y-=d;break}
            if(!overlap(y+d)&&y+d<ceiling){y+=d;break}
          }
        }
        placed.push({x,y,width:m.width})
      } else if (focus || tour) {
        for (const bounds of placed) {
          if (
            Math.abs(x - bounds.x) < (m.width + bounds.width) / 2 + 6 &&
            Math.abs(y - bounds.y) < m.height + 12
          )
            y = bounds.y + m.height + 12
        }
        placed.push({ x, y, width: m.width })
      }
      m.node.style.left = x + 'px'
      m.node.style.top = y + 'px'
    }
  })
  const viewer = {
    selectRoom, setViewportInsets,
    zoom: magnify,
    // What placed characters need, in the visitor scene too.
    wake,
    scene,
    rooms,
    // Other things in the scene (characters) register their nodes here as
    // node → selection so a click on them selects or opens them.
    owners: pickOwners,
    includeCharacterMesh:
      illumination && ((mesh) => illumination.includeCharacter(mesh)),
    characterRoomChanged:
      illumination &&
      (() => {
        characterRoomsChanged = true
        roomFocus?.invalidate()
      }),
    includeClayGiraffe: motion.includeGiraffe,
    // Clay motion over a whole mesh; marked vertices still keep their shape.
    includeClay: (mesh) => motion.include(mesh),
    /** Lights a material added by the studio like the room's furniture. */
    // Each material is styled once; meshes of a model often share one.
    styleMaterial(material) {
      if (!material?.albedoColor || material.unlit || styledExtra.has(material))
        return
      styledExtra.add(material)
      illumination?.style(material)
    },
    /** Approximate standing coverage for the visitor's orthographic view. */
    characterProjection() {
      const matrix = camera.getViewMatrix()
      const w = Math.max(.001,(camera.orthoRight-camera.orthoLeft)/2)
      const h = Math.max(.001,(camera.orthoTop-camera.orthoBottom)/2)
      const ppm = engine.getRenderHeight(true) / (2 * h)
      return (position, height) => {
        const at = Vector3.TransformCoordinates(position, matrix)
        at.x-=camera.orthoLeft+w
        const y = at.y + height * matrix.m[5] / 2-camera.orthoBottom-h
        return {
          pixels: height * ppm,
          centre: Math.hypot(at.x / w, y / h),
          visible: Math.abs(at.x) <= w + height * .22 &&
            Math.abs(y) <= h + height * .6,
        }
      }
    },
    /** Detail follows the pixels actually rendered, including adaptive resolution. */
    pixelsPerMetre: () =>
      engine.getRenderHeight(true) / Math.max(1e-6, camera.orthoTop-camera.orthoBottom),
    /**
     * Keeps `mesh` out of what glass refracts: for things that move every
     * frame (characters), which would redraw that texture all the time.
     */
    hideFromGlass(mesh) {
      if (!refraction) return
      unrefracted.add(mesh)
      refracted = null
      mesh.onDisposeObservable.addOnce(() => {
        unrefracted.delete(mesh)
        refracted = null
      })
    },
    /**
     * True when world point `point`, or anything within `margin` metres of
     * it, is on screen. Both cameras are orthographic, so the screen is a
     * rectangle in view space.
     */
    onScreen(point, margin = 0, roomNode) {
      if (!showsRoomNode(roomNode)) return false
      const at = Vector3.TransformCoordinates(point, camera.getViewMatrix())
      return (
        at.x>=camera.orthoLeft-margin && at.x<=camera.orthoRight+margin &&
        at.y>=camera.orthoBottom-margin && at.y<=camera.orthoTop+margin
      )
    },
    /**
     * `fn()` returns true while something animates and needs frames. The
     * scene draws while any registered `fn` does; the result unregisters it.
     */
    keepDrawing(fn) {
      drawers.add(fn)
      wake()
      return () => drawers.delete(fn)
    },
    dispose() {
      cancelFlight()
      if(insetFlight)insetFlight()
      detail?.dispose()
      gestures.abort()
      obs.disconnect()
      scene.dispose()
      engine.dispose()
    },
  }
  if (!studioCamera && mode !== 'layout') return viewer
  const cameraView = {
    pose: () => ({
      target: camera.target.asArray(),
      alpha: camera.alpha,
      beta: camera.beta,
      zoom,
      focus,
    }),
    restorePose(pose) {
      camera.setTarget(v(pose.target))
      camera.alpha = pose.alpha
      camera.beta = pose.beta
      camera.inertialAlphaOffset = camera.inertialBetaOffset = 0
      zoom = pose.zoom
      focus = pose.focus
      resize()
      markers()
      wake()
    },
  }

  // Furniture kinds measured once from their templates, in their own axes.
  const itemBoxes = new Map()
  const inItem = (n) => {
    for (; n; n = n.parent) if (extras(n).itemId) return true
    return false
  }
  return {
    ...viewer,
    ...cameraView,
    showEditorStage(draw) {
      stageRenderer = draw
      resolution.focus(true)
      wake()
      return () => {
        if (stageRenderer === draw) {
          stageRenderer = null
          resolution.focus(false)
          wake()
        }
      }
    },
    get focusedRoom() {
      return roomFocus?.room ?? null
    },
    setRoomFocus(id) {
      if (!roomFocus?.set(id)) return false
      roomAppearance++
      refracted = null
      illumination?.focusRoom(id != null ? showsRoomNode : null)
      if (id != null) {
        selectRoom(id)
        look(roomCenter(id), 2.2)
      } else {
        markers()
        wake()
      }
      return true
    },
    camera,
    roomBounds,
    roomCenter,
    /**
     * Room `id`'s own shape as the world file has it: its floor, walls and
     * fixed props, without the furniture that moves, the characters or the
     * editing guides.
     */
    roomShape(id) {
      const room = rooms.get(id)
      if (!room) return []
      return imported.meshes.filter(
        (m) =>
          !m.isDisposed() &&
          m.isEnabled() &&
          m.getTotalVertices() > 0 &&
          m.isDescendantOf(room) &&
          !inItem(m),
      )
    },
    /**
     * The box, { min, max } as [x, y, z], a kind of furniture fills in its
     * own coordinates (before a layout item moves, turns or sizes it), or
     * null for a kind the world does not have.
     */
    itemBox(kind) {
      if (itemBoxes.has(kind)) return itemBoxes.get(kind)
      const template = templates.get(kind)
      let box = null
      if (template) {
        const into = template.computeWorldMatrix(true).clone().invert()
        const min = new Vector3(Infinity, Infinity, Infinity)
        const max = min.scale(-1)
        for (const mesh of [template, ...template.getChildMeshes(false)]) {
          if (!mesh.getTotalVertices?.()) continue
          const to = mesh.computeWorldMatrix(true).multiply(into)
          for (const corner of mesh.getBoundingInfo().boundingBox.vectors) {
            const p = Vector3.TransformCoordinates(corner, to)
            min.minimizeInPlace(p)
            max.maximizeInPlace(p)
          }
        }
        if (min.x <= max.x) box = { min: min.asArray(), max: max.asArray() }
      }
      itemBoxes.set(kind, box)
      return box
    },
    overview: () => look(center, 1),
    instances,
    get claySurfaceFrame() {
      return motion.surfaceFrame
    },
    setClayMotion(settings) {
      motion.set(settings)
      wake()
    },
    look,
    get zoomLevel() {
      return zoom
    },
    // Furniture wins over the room that contains it.
    pick(x, y) {
      const mesh = scene.pick(
        x,
        y,
        (mesh) => showsRoomNode(mesh) && mesh.isPickable && mesh.isEnabled() && mesh.isVisible,
      )?.pickedMesh
      const owners = new Map([...instances].map(([id, n]) => [n, id]))
      for (let n = mesh; n; n = n.parent) {
        if (pickOwners.has(n)) return pickOwners.get(n)
        if (owners.has(n)) return { type: 'item', id: owners.get(n) }
        if (extras(n).roomId) return { type: 'room', id: extras(n).roomId }
      }
      return null
    },
    roomPoint(x, y, id) {
      const room = rooms.get(id)
      const hit = scene.pick(
        x,
        y,
        (mesh) =>
          showsRoomNode(mesh) &&
          mesh.isPickable &&
          mesh.isEnabled() &&
          mesh.isVisible &&
          // A character never stands on itself or on another character.
          !pickOwners.has(mesh) &&
          (room
            ? mesh.isDescendantOf(room)
            : [...rooms.values()].some((r) => mesh.isDescendantOf(r))),
      )
      if (!hit?.pickedPoint) return null
      if (!room) return hit.pickedPoint.asArray()
      return Vector3.TransformCoordinates(
        hit.pickedPoint,
        room.getWorldMatrix().clone().invert(),
      ).asArray()
    },
    /**
     * Where the pointer's ray meets the floor plane of the room under it, as
     * `{ room, point }` in that room's own coordinates, or null when the ray
     * misses every room. Walls and props in front of the floor are ignored,
     * so a character is placed where the operator sees the floor.
     */
    floorPoint(x, y, prefer) {
      const ray = scene.createPickingRay(x, y, Matrix.Identity(), camera)
      if (Math.abs(ray.direction.y) < 1e-6) return null
      const at = (height) =>
        ray.origin.add(
          ray.direction.scale((height - ray.origin.y) / ray.direction.y),
        )
      const inside = (p, id) => {
        const { min, max } = roomBounds.get(id)
        return p.x >= min.x && p.x <= max.x && p.z >= min.z && p.z <= max.z
      }
      const ids = [...rooms.keys()]
      const order = prefer
        ? [prefer, ...ids.filter((id) => id !== prefer)]
        : ids
      for (const id of order) {
        if (roomFocus && !roomFocus.allows(id)) continue
        const room = rooms.get(id)
        const matrix = room.computeWorldMatrix(true)
        const p = at(matrix.getTranslation().y)
        if (!inside(p, id)) continue
        return {
          room: id,
          point: Vector3.TransformCoordinates(
            p,
            matrix.clone().invert(),
          ).asArray(),
        }
      }
      return null
    },
    chooseLight(id) {
      if (selectedLight === id) return
      selectedLight = id
      guide?.(activeLight())
      markers()
      wake()
    },
    chooseSpot(id) {
      if (chosenSpot === id) return
      chosenSpot = id
      markers()
    },
    showBox(s) {
      wake()
      if (!box) {
        box = MeshBuilder.CreateBox('클릭 범위', { size: 1 }, scene)
        box.isPickable = false
        const mat = new StandardMaterial('클릭 영역', scene)
        mat.emissiveColor = new Color3(0.5, 0.9, 0.18)
        mat.alpha = 0.28
        box.material = mat
      }
      box.setEnabled(!!s)
      if (s) {
        box.parent = instances.get(s.anchor) || rooms.get(s.anchor)
        box.position = v(s.position)
        box.scaling = v(s.size)
      }
    },
    itemMoved(changedRoom) {
      roomAppearance++
      illumination.invalidateShadows()
      wake()
      if (changedRoom) {
        updateIllumination(layout)
      }
    },
    updateLights(next) {
      roomAppearance++
      layout = next
      updateIllumination(next)
      guide(activeLight())
      wake()
    },
    update(next) {
      wake()
      layout = next
      motion.set(next.defaults?.clayMotion)
      applyItems(next)
      guide?.(activeLight())
      markers()
    },
  }
}
