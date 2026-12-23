import {
  characterLayer,
  characterShowroom,
  characterWardrobeThumbnails,
} from '../characters/index.js'
import { openEditorScene } from '../scene.js'
import { attachCanvas } from './canvas.js'
import { clayLayer, updateStudioClay } from './clay-layer.js'
import * as ops from './edit-ops.js'
import { WORLD } from './entities.js'
import { routeGuide } from './route-guide.js'
import { routeTerrain } from './route-terrain.js'
import {
  characterStage,
  placedThumbnails,
  selectionPreview,
} from './selection-preview.js'

// The studio's 3D side. It owns the scene and everything the studio draws into
// it — characters, clay, the route guide, the two small views, the 자료실's own
// stage — and brings them up to date with a layout or a selection. It never
// edits the draft: pointer gestures arrive as commands through `input` (see
// pointer.js).
//
// Every member is safe to use before the scene has opened; it then does
// nothing or answers null.

/**
 * `view` is the viewport from ui.js, `portrait` and `figure` the canvases of
 * the inspector's small view and the 캐릭터 편집 stage. `onChange` runs when
 * the scene itself changed what the panels can say (a model arrived, a route
 * can be timed).
 */
export function createStage({ view, portrait, figure, onChange = () => {} }) {
  const clay = clayLayer()
  let world = null
  let cast = null
  let guide = null
  let terrain = null
  const floorHeight = (room, x, z) =>
    Math.round((terrain?.floorAt(room, x, z) ?? 0) * 100) / 100
  // Off the map, where only the room's main floor is known.
  const mainFloor = (room) => floorHeight(room, Infinity, Infinity)
  let canvas = null
  let small = null
  let large = null
  let characterPictures = null
  let placedPictures = null
  let roomPictures = null
  let showroom = null
  // Gives the canvas back after a page covered it.
  let uncover = null
  // Pictures already drawn, by what they show, so a rebuilt list has them.
  const pictures = new Map()
  let layout = null
  let library = null
  // What the scene should point out: see `follow`.
  let focus = { selection: WORLD, solo: null }
  // A character whose motion is being tried out; it takes the large view.
  let audition = null
  let version = 0
  const changed = () => {
    version++
    onChange()
  }

  const routed = () => {
    const { selection } = focus
    const c =
      selection.type === 'character' &&
      ops.find(layout, 'characters', selection.id)
    return c && c.route ? c : null
  }
  // The selected character's route shows its path and stands at the first
  // point until the operator plays it; the others keep walking.
  function followRoute() {
    const c = routed()
    guide?.show(c, c ? (terrain?.warnings(layout, c.id) ?? []) : [])
    cast?.rehearse(c?.id ?? null, focus.routePlay && !focus.routing)
  }
  function dress(moving = false) {
    followRoute()
    updateStudioClay(clay, world, cast, layout, moving)
    small?.invalidate()
    large?.invalidate()
  }
  const showLarge = () => large?.select(audition ?? focus.solo)

  const picture = (key, draw) => {
    if (!world) return null
    return (
      pictures.get(key) ??
      (() =>
        draw().then((src) => {
          if (src) pictures.set(key, src)
          return src
        }))
    )
  }

  const placed = (selection) => {
    placedPictures ??= placedThumbnails(world, stage.modelRoot, {
      width: 200,
      height: 200,
    })
    return placedPictures(selection)
  }

  const stage = Object.freeze({
    get ready() {
      return !!canvas
    },
    /** Changes when the scene changed what the panels can say. */
    get version() {
      return version
    },
    get world() {
      return world
    },
    get cast() {
      return cast
    },

    /** Opens the scene for `record`; `input` turns gestures into commands. */
    async open(record, input) {
      layout ??= record.layout
      let handlers = null
      const opened = await openEditorScene(view, record, {
        onLight: (id) => input.select({ type: 'light', id }),
        onLightDown: (id, e) => handlers?.grabLight(id, e),
        onSpot: (s) => input.select({ type: 'spot', id: s.id }),
        onSpotDown: (s, e) => handlers?.grabSpot(s, e),
      })
      world = opened
      world.update(layout)
      guide = routeGuide(world)
      cast = characterLayer(world, {
        onRedraw: () => dress(),
        onLoad() {
          dress()
          changed()
          world.wake()
        },
        onRoute: changed,
      })
      // One paper behind every model shown on its own.
      const backdrop = getComputedStyle(document.body)
        .getPropertyValue('--color-backdrop-paper')
        .trim()
      showroom = characterShowroom(world, { backdrop, onReady: changed })
      if (library) {
        cast.setLibrary(library)
        showroom.setLibrary(library)
      }
      terrain = routeTerrain(world, {
        model: record.model,
        height: cast.height,
      })
      cast.update(layout)
      dress()
      small = selectionPreview(
        world,
        portrait,
        () =>
          focus.selection.type === 'character' &&
          cast.playing(focus.selection.id),
      )
      large = characterStage(world, figure, cast, { backdrop })
      canvas = handlers = attachCanvas(world, view, input)
      stage.follow(focus)
      changed()
    },

    /**
     * Shows `next`. `moving` while a slider or drag is under way: rooms are
     * large, so their clay waits for the release. `lights` updates only them.
     */
    show(next, { moving = false, lights = false } = {}) {
      layout = next
      if (!world) return
      if (lights) return world.updateLights(next)
      world.update(next)
      cast.update(next)
      dress(moving)
    },
    useLibrary(next) {
      library = next
      if (!world) return
      cast.setLibrary(next)
      showroom.setLibrary(next)
      cast.update(layout)
      dress()
      world.wake()
    },

    /**
     * Follows the operator: `selection` and its `room`, `solo` (the character
     * alone on the large view, or null), `routing`, `routePlay`, `aiming`
     * (the next click lands on the floor or a surface), `exhibit` (what the
     * 자료실 shows in place of the world, or null) and `covered` (a page hides
     * the canvas, so the world rests).
     */
    follow(next) {
      focus = next
      if (!world) return
      const { selection, solo } = next
      const room = next.room ?? null
      if (world.focusedRoom && world.focusedRoom !== room)
        world.setRoomFocus(room)
      cast.prioritizeSelection(
        selection.type === 'character' ? selection.id : null,
      )
      // The small view rests while the large one shows the character.
      const pictured = !solo && selection.type !== 'room'
      small?.select(pictured ? stage.modelRoot(selection) : null, selection)
      showLarge()
      followRoute()
      canvas?.setSelection(selection)
      view.host.classList.toggle('is-aiming', !!next.aiming)
      world.chooseLight(selection.type === 'light' ? selection.id : null)
      const spot =
        selection.type === 'spot'
          ? ops.find(layout, 'spots', selection.id)
          : null
      world.chooseSpot(spot?.id ?? null)
      world.showBox(spot)
      showroom.show(next.exhibit ?? null)
      if (next.covered) uncover ??= world.showEditorStage(() => {})
      else uncover = void uncover?.()
    },
    orbitPortrait: (yaw, pitch) => small?.orbit(yaw, pitch),
    orbitFigure: (yaw, pitch) => large?.orbit(yaw, pitch),
    refreshPortrait: () => small?.invalidate(),

    // ---- 자료실 ----
    /** Whether the model asked for stands on the 자료실's stage. */
    get exhibiting() {
      return !!showroom?.ready
    },
    turnExhibit: (yaw, pitch) => showroom?.orbit(yaw, pitch),
    zoomExhibit: (factor) => showroom?.zoom(factor),
    faceExhibit: () => showroom?.face(),

    // ---- Camera ----
    frame(selection) {
      if (selection.type === 'world') world?.selectRoom(null)
      // A room's card is about the room.
      else if (selection.type === 'card')
        canvas?.frame({ type: 'room', id: selection.id })
      else canvas?.frame(selection)
    },
    overview() {
      world?.setRoomFocus(null)
      world?.selectRoom(null)
    },
    zoom: (factor) => world?.zoom(factor),
    get isolatedRoom() {
      return world?.focusedRoom ?? null
    },
    /** Draws room `id` alone, or every room with null. */
    isolate: (id) => world?.setRoomFocus(id),

    // ---- Canvas gestures ----
    /** Puts a dragged object back; true when there was one. */
    cancelDrag: () => !!canvas?.cancel(),
    screenAxis: (room, key) => canvas?.screenAxis(room, key) ?? null,
    dragging: (on) => view.host.classList.toggle('is-dragging', on),

    // ---- Questions about places ----
    modelRoot: (selection) =>
      ({
        room: () => world?.rooms.get(selection.id),
        item: () => world?.instances.get(selection.id),
        character: () => cast?.root(selection.id),
      })[selection?.type]?.() ?? null,
    /**
     * The height of the floor of `room` over [x, z]. Rooms do not all have it
     * at 0: a roof's is a storey up.
     */
    floorHeight,
    floorPoint: (at, room) =>
      world?.floorPoint(at.x, at.y, room, mainFloor) ?? null,
    /** The floor of `room` in the middle of the view, else its own middle. */
    landing(room) {
      const { clientWidth, clientHeight } = view.canvas
      const seen = world?.floorPoint(
        clientWidth / 2,
        clientHeight / 2,
        room,
        mainFloor,
      )
      if (seen?.room === room) return seen.point
      return world?.floorMiddle(room) ?? [0, 0, 0]
    },
    surfacePoint: (at, room) => world?.roomPoint(at.x, at.y, room) ?? null,

    // ---- Characters ----
    characterState: (c) => cast?.state(layout, c) ?? 'loading',
    proportions: (id) => cast?.proportionDimensions(id) ?? [],
    /** How a character's route plays (see characterLayer.route), or null. */
    route: (id) => cast?.route(id) ?? null,
    /** What the route of character `id` walks through. */
    routeWarnings: (id) => terrain?.warnings(layout, id) ?? [],
    routePointAt: (at) => (routed() ? (guide?.pointAt(at.x, at.y) ?? -1) : -1),
    /** Whether `route` stays on the floor of `room` from `position`. */
    routeFits: (route, room, position) =>
      !guide || guide.fits(route, room, position),
    planRoutes: (next) => terrain?.refresh(next) ?? [],
    /** Shows a character somewhere else without editing the draft. */
    hold(id, room, position) {
      const root = cast?.root(id)
      if (!root) return
      root.parent = world.rooms.get(room)
      root.position.set(...position)
      guide?.moveTo(room, position)
      world.wake()
    },
    moveGuide: (room, position) => guide?.moveTo(room, position),

    // ---- Pictures ----
    // For AssetGrid: the picture itself once it is drawn, before that a
    // function that draws it. Null until the scene is open.
    wearPicture: (model, item) =>
      picture(model.file + '/' + (item?.id ?? ''), () => {
        characterPictures ??= characterWardrobeThumbnails(world.scene)
        return characterPictures(model, item)
      }),
    /** `motion` as `model` does it, or the model standing without one. */
    motionPicture: (model, motion) =>
      picture('motion/' + model.file + '/' + motion, () =>
        showroom.picture({ model: model.id, motion }),
      ),
    modelPicture: (model) => stage.motionPicture(model, null),
    /** Furniture of `kind`, drawn from the piece `id` or the first of it. */
    furniturePicture: (kind, id) =>
      picture('furniture/' + kind, () => {
        const item = id ?? layout.items.find((i) => i.kind === kind)?.id
        return item ? placed({ type: 'item', id: item }) : Promise.resolve(null)
      }),
    /** A placed character in what it wears; null until its model is there. */
    characterPicture: (c) =>
      stage.characterState(c) === 'ready'
        ? picture(
            'character/' +
              JSON.stringify([c.id, c.model, c.wear, c.colors, c.proportions]),
            () => placed({ type: 'character', id: c.id }),
          )
        : null,
    roomPicture: (id) =>
      picture('room/' + id, () => {
        roomPictures ??= placedThumbnails(world, stage.modelRoot, {
          width: 340,
          height: 272,
        })
        return roomPictures({ type: 'room', id })
      }),

    /**
     * Lends the large view to someone trying out motions on character `id`:
     * `play(layout)` shows a disposable layout, `close()` gives it back.
     */
    audition(id, host) {
      if (!large) return null
      const parent = figure.parentNode
      const sibling = figure.nextSibling
      host.append(figure)
      audition = id
      let open = true
      return Object.freeze({
        play(next) {
          if (!open) return
          stage.show(next, { moving: true })
          showLarge()
        },
        close() {
          if (!open) return
          open = false
          figure.remove()
          if (parent?.isConnected)
            parent.insertBefore(
              figure,
              sibling?.parentNode === parent ? sibling : null,
            )
          audition = null
          showLarge()
        },
      })
    },
  })
  return stage
}
