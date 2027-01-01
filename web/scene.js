import { studioRoomFocus } from './studio-room-focus.js'
import { sceneResolution } from './scene-resolution.js'
import { clayMotion } from './clay-motion.js'
import { resolvedSources } from '../shared/source-lights.mjs'
import { selectedColor } from './studio-marks.js'
import { MeshoptCompression } from '@babylonjs/core/Meshes/Compression/meshoptCompression'
import decoderURL from '../node_modules/meshoptimizer/meshopt_decoder.cjs?url'
MeshoptCompression.Configuration.decoder.url = decoderURL
import { Engine } from '@babylonjs/core/Engines/engine'
import { Scene } from '@babylonjs/core/scene'
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera'
import { Camera } from '@babylonjs/core/Cameras/camera'
import { Vector3, Quaternion, Matrix } from '@babylonjs/core/Maths/math.vector'
import { floorBackground } from './studio-floor.js'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader'
// scene.pick and createPickingRay silently miss without the Ray side effect.
import '@babylonjs/core/Culling/ray'
import '@babylonjs/loaders/glTF/2.0'
import '@babylonjs/loaders/glTF/glTFFileLoader'
import { openBackdrop, visitorLights } from './backdrop.js'
import {
  Navigation,
  bindExploration,
  easeCamera,
  galleryFrame,
  listFrame,
  roomFrameHeight,
  roomTravelMs,
  roomProjection,
  readingHeight,
  visitorMobileQuery,
  overviewFrame,
  pointPan,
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
    onOverview,
    firstRoom,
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
  // Studio also opens a tour, but keeps its own full-map preview.
  const phone = explore && closeUp ? matchMedia(visitorMobileQuery) : null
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
  if (!draft) visitorLights(scene)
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
  // A wake asks for one more frame and places the picture and pins again; an
  // animation only keeps frames coming (keepDrawing).
  let dirty = true,
    drawUntil = 0
  const wake = () => {
    dirty = true
    drawUntil = performance.now() + backdrop.linger
  }
  const motion = clayMotion(scene, camera)
  motion.set(state.layout.defaults?.clayMotion)

  const nodes = [...imported.meshes, ...imported.transformNodes]
  const extras = (n) => n?.metadata?.gltf?.extras || {}
  const rooms = new Map(
    nodes.filter((n) => extras(n).roomId).map((n) => [extras(n).roomId, n]),
  )
  const originals = new Map(
    nodes.filter((n) => extras(n).itemId).map((n) => [extras(n).itemId, n]),
  )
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
  // Frame the imported rooms before the backdrop expands the scene bounds.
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
  // Counts what the glass's picture of the room must be redrawn for.
  let roomAppearance = 0
  let backdrop
  try {
    if (state.webModel) {
      if (rooms.size !== state.rooms.length || state.rooms.some((r) => !rooms.has(r.id)))
        throw Error('새 모델에서 방을 찾지 못했습니다.')
      scene.skipPointerMovePicking = true
      const { placeWebItems } = await import('./web-placements.js')
      placeWebItems(rooms, originals, state.view.placements)
    }
    const createBackdrop = state.webModel && !state.baked
      ? (await import('./visitor-model.js')).visitorModel
      : openBackdrop
    backdrop = await createBackdrop({
      roomBounds,
      scene,
      canvas: view.canvas,
      state,
      draft,
      rooms,
      meshes: imported.meshes,
      motion,
      changed() {
        roomAppearance++
        wake()
      },
    })
  } catch (error) {
    scene.dispose()
    engine.dispose()
    throw error
  }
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
  const liveItem = (s) => (editing || state.webModel) && instances.get(s.anchor)
  // Anchors are independent of baked triangles and survive material batching.
  function spotWorld(s) {
    // A web model also retains its furniture nodes and their authored pivots.
    const live = liveItem(s)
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
    wake()
    // Room switches without interactive spots can keep the same pin DOM,
    // hit areas and measured sizes. The focused label gets collision priority.
    if (tour && marks.length && !layout.spots.length) {
      for (const m of marks)
        m.node.classList.toggle('ui-pin--selected', m.room === focus)
      marks.sort((a, b) => Number(b.room === focus) - Number(a.room === focus))
      return
    }
    view.overlay.replaceChildren()
    marks = []
    // Measured here, shown by the first frame that places it.
    function mark(node, about) {
      view.overlay.append(node)
      marks.push({
        node,
        width: node.offsetWidth,
        height: node.offsetHeight,
        ...about,
      })
      node.hidden = true
    }
    function add(label, pos, action, tone, down, selected = false, room) {
      const node = Pin({
        label,
        tone,
        selected,
        onClick: action,
        onPointerDown: down,
      })
      mark(node, { pos, room })
    }
    // Light pins appear only while a light is chosen; then every lamp of its
    // room shows so the author can switch between them. Choosing furniture, a
    // spot, a character or the world hides them all.
    if (editing && activeLight()) {
      const lit = activeLight().room ?? null
      for (const lamp of [...(layout.lights ?? []), ...sourceRows]) {
        if ((lamp.room ?? null) !== lit) continue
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
        mark(node, {
          light: id,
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
            () => selectRoom(r.id, { fromMap: true }),
            'place', undefined, tour && r.id===focus, r.id,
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
  let highlighted = null
  function highlightRoom(id) {
    if (!explore || highlighted === id) return
    highlighted = id
    // Pin positions follow the camera, even while hidden. A hover therefore
    // changes only the HTML label without redrawing the entire model.
    if (!overview)
      for (const { room, node } of marks)
        if (room) node.hidden = room !== id || !node.style.left
  }
  let wide = explore ? 1 : 0
  let overview = null,
    mapAmount = 0
  let listInset = 0,
    rightInset = 0,
    bottomInset = 0,
    flight = 0,
    insetFlight = 0
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let control
  const rig = state.webModel ? state.view.exploration : [...rooms.values()]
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
  const { span, right, up } = backdrop.frame({
    span: [rig?.[5] ?? overviewWidth, rig?.[6] ?? overviewHeight],
    right: new Vector3(Math.sin(alpha), 0, -Math.cos(alpha)),
    up: new Vector3(
      -Math.cos(alpha) * Math.cos(beta),
      Math.sin(beta),
      -Math.sin(alpha) * Math.cos(beta),
    ),
  })
  const normal = Vector3.Cross(right, up).normalize()
  if (tour) {
    camera.setTarget(origin.clone())
    camera.upVector = up.clone()
    camera.setPosition(origin.add(normal.scale(rig?.[4] ?? 150)))
    camera.rebuildAnglesAndRadius()
  }
  const destinations = new Map()
  const sizes = []
  if (tour) for (const [id,{min,max}] of roomBounds) {
    const delta = roomCenter(id).subtract(origin)
    const size = max.subtract(min)
    sizes.push(Math.max(size.x,size.z))
    const pan = [right,up].map(axis => Vector3.Dot(axis,delta)/panSpan)
    destinations.set(id, { pan, size, projection: roomProjection(size, right, up) })
  }
  // Keep one browsing scale and fit only the open reader.
  sizes.sort((a,b)=>a-b)
  const roomSize = sizes[Math.floor(sizes.length/2)] || panSpan
  const nav = new Navigation(Math.max(...span)/(2*panSpan))
  const startRoom = destinations.has(firstRoom)
    ? firstRoom
    : destinations.keys().next().value
  // Start on the room before the engine can paint even one wide frame.
  if (phone?.matches && startRoom) {
    focus = startRoom
    wide = 0
    nav.reset(destinations.get(startRoom).pan)
    backdrop.select(startRoom)
  }
  function pose() {
    camera.target.copyFrom(origin)
      .addInPlace(right.scale(nav.pan[0]*panSpan))
      .addInPlace(up.scale(nav.pan[1]*panSpan))
  }
  let roomHalf, viewTop, readerFit = 0, projected = null, flightHalf = null
  function browsingHalf(w, h) {
    return backdrop.snap(roomFrameHeight(w, h, roomSize, span, phone?.matches) / 2, h)
  }
  function fittedHalf(w, h, half, projection, compact) {
    if (!readerFit || !projection) return half
    const fit = readingHeight(w, h, projection, -rightInset, bottomInset)
    // Never reveal the complete model in the mobile tour.
    const limit = compact ? 0.86 * Math.min(span[0] / (w / h), span[1]) : Infinity
    const target = Math.min(limit, Math.max(2 * half, fit))
    return half * (target / (2 * half)) ** readerFit
  }
  function resize(skipEngine = false) {
    if (skipEngine !== true) engine.resize()
    const w = Math.max(1,view.canvas.clientWidth), h = Math.max(1,view.canvas.clientHeight)
    const aspect = w/h
    const compact = phone?.matches ?? (w <= 760)
    // A left panel supplies a negative inset: move the optical centre right.
    const visibleWidth = 1 - rightInset, visibleHeight = 1 - bottomInset
    const width = focus ? 45 : overviewWidth
    const height = focus ? 33 : overviewHeight
    // A room keeps a tenth of the view as margin around it. Snap last, so
    // that the size on screen is the one that lands on whole pixels.
    let half = flightHalf ?? (tour
      ? browsingHalf(w, h)
      : backdrop.snap(Math.max(width / aspect, height) / (2 * zoom), h))
    if (flightHalf === null && tour)
      half = fittedHalf(w, h, half, projected, compact)
    let top = visibleHeight
    if (flightHalf === null && explore && !compact && wide > 0) {
      const home = galleryFrame(w, h, span, rightInset)
      half *= (home.half / half) ** wide
    }
    roomHalf = half
    if (mapAmount) {
      const landscape = w > h && h <= 540 && closeUp
      const header = occupied
        .filter((r) => r.top < h / 2)
        .reduce((y, r) => Math.max(y, r.bottom), 0)
      // Overview hides the deck, including on phones where it still has a box.
      const bottom = Math.min(
        h,
        ...occupied.filter((r) => r.top >= h / 2).map((r) => r.top),
      )
      const full = landscape
        ? overviewFrame(w, h, span, 0, h)
        : overviewFrame(
            w,
            h,
            span,
            w > h ? 0 : header + 8,
            (w > h ? h : bottom) - 8,
          )
      // Interpolate magnification proportionally rather than changing the angle.
      half *= (full.half / half) ** mapAmount
      top += (2 * full.center - top) * mapAmount
    }
    viewTop = top
    camera.orthoTop = half * top
    camera.orthoBottom = camera.orthoTop - 2 * half
    camera.orthoLeft = -half * aspect * visibleWidth
    camera.orthoRight = camera.orthoLeft + 2 * half * aspect
  }
  // The panel arrives first. Let the camera settle a little later.
  const readerMs = 300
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
  function setViewportInsets(right, bottom, instant = false, fit = false) {
    if (!tour) return
    if (!fit) listInset = right
    if (insetFlight) insetFlight()
    const startFit = readerFit
    const x = rightInset,
      y = bottomInset
    if (instant) {
      // A resize invalidates the saved screen rectangles.
      if (flightHalf !== null) {
        nav.reset(flyingTo)
        cancelFlight()
        pose()
      }
      readerFit = Number(fit)
      rightInset = right
      bottomInset = bottom
      resize()
      wake()
      return
    }
    insetFlight = tween((t) => {
      readerFit = startFit + (Number(fit) - startFit) * t
      rightInset = x + (right - x) * t
      bottomInset = y + (bottom - y) * t
    }, readerMs)
  }
  let flyingTo = null
  function cancelFlight() {
    flightHalf = null
    flyingTo = null
    if (flight) flight()
    flight = null
  }
  // Card gestures own the timeline, including a reversal or cancellation.
  // Interpolate the two fitted views in screen space, not the room bounds.
  function followRoom(from, to, progress) {
    if (!tour || !phone?.matches || reduce.matches) return
    const a = destinations.get(from), b = destinations.get(to)
    if (!a || !b) return
    cancelFlight()
    const w = view.canvas.clientWidth, h = view.canvas.clientHeight
    if (!w || !h) return
    const base = browsingHalf(w, h)
    const frame = listFrame(
      fittedHalf(w, h, base, a.projection, true),
      fittedHalf(w, h, base, b.projection, true),
      progress,
    )
    projected = progress < 0.5 ? a.projection : b.projection
    if (progress > 0 && progress < 1) flightHalf = frame.half
    nav.pan = b.pan.map((v, i) => v + (a.pan[i] - v) * frame.remaining)
    nav.target = [...nav.pan]
    pose()
    resize(true)
    wake()
  }
  function toggleOverview() {
    if (!tour || closeUp) return
    if (overview) {
      const { id, pan, previousWide } = overview
      selectRoom(id, { point: pan, toWide: previousWide })
      return
    }
    overview = { id: focus, pan: [...nav.pan], previousWide: wide }
    onOverview?.(true)
    selectRoom(null, { map: true })
  }
  function selectRoom(
    id,
    {
      reading = false, instant = false, point, map = false, listReturn, readerInset,
      fromMap = false, toWide = point || map ? wide : Number(!id),
    } = {},
  ) {
    if (closeUp && map) return
    // A bare reset (Home, closing a card) means the configured first room
    // on a phone. A point without an id is an intentional free pan.
    if (phone?.matches && !point && !destinations.has(id)) {
      id = startRoom
      toWide = 0
    }
    cancelFlight()
    const returning = !map && !!overview
    if (returning) {
      overview = null
      onOverview?.(false)
    }
    highlightRoom(null)
    focus = id
    backdrop.select(id)
    if (tour) {
      control?.stop()
      const [x, y] = nav.pan
      const destination = destinations.get(id)
      const targetSize = destination?.projection
      const startSize = projected && readerFit ? projected : targetSize
      const [toX, toY] = point ?? destination?.pan ?? [0, 0]
      const from = mapAmount, previousWide = wide
      const zooming = map || returning || from > 0
      flyingTo = [toX, toY]
      // Fit the final viewport once. Refitting a wide room at every
      // intermediate panel width can zoom past the destination and back.
      if (listReturn) listInset = listReturn.inset
      const browsing = explore && closeUp && !phone?.matches && !point && !map && !reading
      const endInset = readerInset ?? (browsing ? listInset : undefined)
      const toList = endInset != null && !destination && !reading
      const startHalf = (camera.orthoTop - camera.orthoBottom) / 2
      const startInset = rightInset
      let endHalf
      if (endInset != null) {
        if (insetFlight) insetFlight()
        readerFit = Number(reading)
        wide = Number(toList)
        bottomInset = 0
        projected = targetSize
        const w = view.canvas.clientWidth, h = view.canvas.clientHeight
        endHalf = toList
          ? galleryFrame(w, h, span, endInset).half
          : Math.max(
              browsingHalf(w, h),
              reading && targetSize ? readingHeight(w, h, targetSize, -endInset, 0) / 2 : 0,
            )
      }
      const quick = phone?.matches && destination && !reading
      let duration = reading ? readerMs : 540
      if (zooming) duration = 650
      else if (reading && endHalf != null) {
        const distance = Math.hypot(toX - x, toY - y) * panSpan
        duration = roomTravelMs(distance, startHalf, endHalf)
      }
      else if (point) duration = 330
      else if (quick) {
        // Cap the initial sweep on distant rooms while keeping a short
        // adjacent swipe in step with the deck.
        const distance = Math.hypot(toX - x, toY - y) * panSpan
        duration = 260 + Math.min(100, roomTravelMs(distance, startHalf, startHalf) - 300)
      }
      else if (closeUp && !destination) duration = 300
      flight = tween(
        (t) => {
          if (targetSize && endHalf == null)
            projected = targetSize.map((n,i) => startSize[i] + (n-startSize[i])*t)
          mapAmount = from + (Number(map) - from) * t
          if (endHalf != null) {
            const frame = listFrame(startHalf, endHalf, t)
            flightHalf = t === 1 ? null : frame.half
            rightInset = startInset + (endInset - startInset) * t
            nav.pan = [
              toX + (x - toX) * frame.remaining,
              toY + (y - toY) * frame.remaining,
            ]
          } else {
            wide = previousWide + (toWide - previousWide) * t
            nav.pan = [x + (toX - x) * t, y + (toY - y) * t]
          }
          if (t === 1) flyingTo = null
          nav.target = [...nav.pan]
          pose()
        },
        instant ? 0 : listReturn?.duration ?? duration,
        quick && !zooming && !point ? (t) => 1 - (1 - t) ** 2 : easeCamera,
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
    onRoom?.(id, { keepCard: map || (!!point && !id), fromMap })
  }
  function look(target, nextZoom = zoom) {
    wake()
    camera.setTarget(target.clone())
    keepInWorld()
    zoom = Math.min(10, Math.max(0.5, nextZoom))
    resize()
  }
  /** Brings the whole of room `id` into view, however large it is. */
  function lookAtRoom(id) {
    const bounds = roomBounds.get(id)
    if (!bounds) return
    const { min, max } = bounds
    const toView = camera.getViewMatrix(true)
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
    for (const x of [min.x, max.x])
      for (const y of [min.y, max.y])
        for (const z of [min.z, max.z]) {
          const p = Vector3.TransformCoordinates(new Vector3(x, y, z), toView)
          left = Math.min(left, p.x)
          right = Math.max(right, p.x)
          bottom = Math.min(bottom, p.y)
          top = Math.max(top, p.y)
        }
    // The view at zoom 1, with some of the surroundings left around the room.
    const wide = (camera.orthoRight - camera.orthoLeft) * zoom
    const high = (camera.orthoTop - camera.orthoBottom) * zoom
    look(
      roomCenter(id),
      0.88 * Math.min(wide / (right - left), high / (top - bottom)),
    )
  }
  function magnify(factor, point) {
    if (tour) return
    cancelFlight()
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
  function touchSpan(touches) {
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
        const distance = touchSpan(t)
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
  const controls = tour ? [...view.host.querySelectorAll('.tour-overview,.tour-links,.tour-brand')] : []
  let occupied = []
  let cardBounds
  // Pin metrics change when crossing the desktop breakpoint.
  const obs = new ResizeObserver(() => {
    occupied = controls.map(n=>({
      left:n.offsetLeft, top:n.offsetTop, right:n.offsetLeft+n.offsetWidth, bottom:n.offsetTop+n.offsetHeight
    }))
    // Hidden decks have an offsetTop of zero, not an occupied viewport.
    cardBounds = null
    if (deck?.offsetHeight && deck.offsetWidth)
      cardBounds = {
        left: deck.offsetLeft,
        top: deck.offsetTop,
        right: deck.offsetLeft + deck.offsetWidth,
      }
    if (tour) {
      const hidden = marks.filter((m) => m.node.hidden)
      for (const m of hidden) m.node.hidden = false
      for (const m of marks) {
        m.width = m.node.offsetWidth
        m.height = m.node.offsetHeight
      }
      for (const m of hidden) m.node.hidden = true
    }
    resize()
    wake()
  })
  obs.observe(view.host)
  for(const n of controls) obs.observe(n)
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
  function pickedRoom(mesh) {
    for (let n = mesh; n; n = n.parent)
      if (extras(n).roomId) return extras(n).roomId
    return null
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
      const hit = pickedRoom(mesh)
      if (hit && (!focus || (explore && hit !== focus))) {
        selectRoom(hit, { fromMap: true })
        return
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
          const live = liveItem(s)
          const matrix = live ? live.computeWorldMatrix(true) : item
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
        if (nearest && onSpot) {
          onSpot(nearest.s)
          return
        }
      }
      if (explore && hit) {
        selectRoom(hit, { fromMap: true })
        return
      }
      if (explore) {
        const point = pointPan(
          nav.pan,
          nav.limit,
          panSpan,
          camera,
          x / rect.width,
          y / rect.height,
        )
        selectRoom(null, { point, fromMap: true })
      }
    }
  if(explore){
    pose()
    navigationCursor(view.canvas,gestures.signal)
    if (state.webModel) {
      // A stationary mouse uses the same room as a click. Picking all meshes on
      // each pointer move would keep this otherwise static model rendering.
      const { signal } = gestures
      let timer
      const stopHover = () => clearTimeout(timer)
      view.canvas.addEventListener('pointermove', (event) => {
        stopHover()
        if (event.pointerType !== 'mouse' || event.buttons || overview) return
        const { offsetX, offsetY } = event
        timer = setTimeout(() => {
          if (flyingTo || nav.dragging || overview || view.host.inert) return
          highlightRoom(pickedRoom(scene.pick(offsetX, offsetY)?.pickedMesh))
        }, 140)
      }, { signal })
      view.canvas.addEventListener('pointerleave', (event) => {
        stopHover()
        if (!event.relatedTarget?.closest?.('.ui-pin--place')) highlightRoom(null)
      }, { signal })
      view.canvas.addEventListener('pointerdown', () => {
        stopHover()
        highlightRoom(null)
      }, { signal })
      signal.addEventListener('abort', stopHover, { once: true })
    }
    control = bindExploration(view.canvas, gestures.signal, nav, {
      overlay: view.overlay,
      dragScale: () => {
        // Use the live orthographic span. A portrait phone fits the world
        // across its width, so dividing by screen height alone under-pans.
        const unit =
          (camera.orthoTop - camera.orthoBottom) /
          (Math.max(1, view.canvas.clientHeight) * panSpan)
        return [unit, unit]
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
          if (away) {
            focus = null
            markers()
            onRoom?.(null, { keepCard: true })
          }
        }
        wake()
      },
      canPan: () => !overview && mapAmount === 0,
      interrupt: () => {
        if (!overview && !mapAmount) cancelFlight()
      },
      reset: () => {
        if (overview) toggleOverview()
        else selectRoom(null, { instant: true })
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
  let ready = false
  // Web models wake on a changed pose or pin; hovering the sidebar is free.
  if (!state.webModel || !explore)
    for (const event of ['pointerdown', 'pointermove', 'wheel', 'touchend'])
      view.host.addEventListener(event, wake, { passive: true, signal: gestures.signal })
  engine.onContextRestoredObservable.add(() => {
    backdrop.reset()
    roomAppearance++
    illumination?.invalidateShadows()
    wake()
  })
  scene.executeWhenReady(() => {
    ready = true
    wake()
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
    backdrop.resolution,
    window.devicePixelRatio,
  )
  resolution.start()
  let stageRenderer = null,
    announced = false,
    placedView = null
  engine.runRenderLoop(() => {
    if (view.host.inert || document.hidden) return resolution.pause()
    if (resolution.density(window.devicePixelRatio)) wake()
    const motionFrame = motion.advance(performance.now())
    if (motionFrame) {
      motionFrames++
      illumination?.invalidateShadows()
    }
    const still = !dirty && performance.now() > drawUntil
    const idle =
      ready &&
      still &&
      !motionFrame &&
      !animating() &&
      !camera.inertialAlphaOffset &&
      !camera.inertialBetaOffset
    if (idle && !resolution.settle()) return
    if (stageRenderer) return stageRenderer()
    if (ready && !idle) resolution.frame(performance.now())
    dirty = false
    if (ready) {
      backdrop.select(focus)
      backdrop.advance(performance.now(), nav.pan.join(), nav.dragging)
    }
    backdrop.draw()
    if (ready && !announced) {
      announced = true
      onReady?.()
    }
    // Frames that only animate characters leave the picture and pins alone.
    const seen = scene.getTransformMatrix().updateFlag
    if (still && seen === placedView) return
    placedView = seen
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
    const metre = height / (camera.orthoTop - camera.orthoBottom)
    backdrop.place({
      project,
      width,
      height,
      metre,
      target: flyingTo?.map((n, i) => (n - nav.pan[i]) * panSpan * metre),
      overview:
        overview || mapAmount
          ? {
              opening: !!overview,
              departing: overview && mapAmount < 0.4,
              ratio: (2 * roomHalf * metre) / height,
              top: viewTop,
              endTop: 1 - bottomInset,
            }
          : null,
    })
    const activePin =
      selectedLight && marks.find((m) => m.light === selectedLight)
    const anchor = activePin?.pos()
    const handle = anchor && project(anchor)
    const placed = []
    for (const m of marks) {
      const pos = m.pos()
      if (!pos) {
        m.node.hidden = true
        m.node.style.left = ''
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
        m.node.style.left = ''
        continue
      }
      m.node.hidden = !!(explore && m.room && !overview && m.room !== highlighted)
      const edge = m.width / 2 + (explore ? 8 : 0)
      const x = Math.max(edge, Math.min(width - edge, p.x))
      let y = p.y
      if (tour && m.node.classList.contains('ui-pin--place')) {
        // Separate adjacent labels by the smallest displacement. Never
        // cascade a row of pins downwards across neighbouring rooms.
        const headerBottom = occupied.reduce((edge, r) => r.top < height/2 ? Math.max(edge,r.bottom) : edge,0)
        const compact = phone?.matches ?? (width <= 760)
        const underHeader = compact && !(overview && width > height)
        y = Math.max(y, (underHeader ? headerBottom : 0) + m.height / 2 + 8)
        const overCard = !overview && cardBounds && x + m.width / 2 > cardBounds.left &&
          x - m.width / 2 < cardBounds.right
        const ceiling = overCard ? cardBounds.top - m.height / 2 - 10 : height - m.height/2
        y = Math.min(y, ceiling)
        for (const rect of occupied) {
          const gap = m.height/2 + 8
          if(x+m.width/2>rect.left && x-m.width/2<rect.right &&
             y>rect.top-gap && y<rect.bottom+gap)
            y = rect.top < height/2 ? rect.bottom+gap : rect.top-gap
        }
        const spacing=m.height+5
        const overlap=cy=>placed.some(b=>Math.abs(x-b.x)<(m.width+b.width)/2+2&&Math.abs(cy-b.y)<spacing)
        if(overlap(y)){
          for(let d=1;d<=spacing*3;d++){
            if(!overlap(y-d)&&y-d>m.height/2){y-=d;break}
            if(!overlap(y+d)&&y+d<ceiling){y+=d;break}
          }
        }
        if (!m.node.hidden) placed.push({ x, y, width: m.width })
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
    selectRoom, followRoom, setViewportInsets, toggleOverview, highlightRoom,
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
      backdrop.dispose()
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
        lookAtRoom(id)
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
    lookAtRoom,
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
    /** The middle of the floor of room `id`, in the room's own coordinates. */
    floorMiddle(id) {
      const middle = roomCenter(id)
      if (!middle) return null
      const matrix = rooms.get(id).computeWorldMatrix(true)
      middle.y = matrix.getTranslation().y
      return Vector3.TransformCoordinates(
        middle,
        matrix.clone().invert(),
      ).asArray()
    },
    /**
     * Where the pointer's ray meets the floor plane of the room under it, as
     * `{ room, point }` in that room's own coordinates, or null when the ray
     * misses every room. Walls and props in front of the floor are ignored,
     * so a character is placed where the operator sees the floor. `level(id)`
     * is how high a room's floor lies above its origin.
     */
    floorPoint(x, y, prefer, level = () => 0) {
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
        const p = at(
          Vector3.TransformCoordinates(new Vector3(0, level(id), 0), matrix).y,
        )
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
        mat.emissiveColor = selectedColor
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
