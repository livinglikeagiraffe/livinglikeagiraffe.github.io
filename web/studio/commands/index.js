import * as ops from '../edit-ops.js'
import { characterCommands } from './characters.js'
import { contentCommands } from './content.js'
import { itemCommands } from './items.js'
import { libraryCommands } from './library.js'
import { lightCommands } from './lights.js'
import { routeCommands } from './routes.js'
import { worldCommands } from './world.js'

// Every way to change the draft. Panels, keyboard and canvas call these and
// nothing else, so each edit is recorded, saved, shown and undone alike.
// Dependencies run one way: library → characters → routes; the rest stand
// alone.

/**
 * `base` provides `draft`, `state`, `modes`, `stage`, `rooms`, `kinds`,
 * `entities`, `select`, `notify`, `fail` and `flush`.
 */
export function createCommands(base, { sourceLights, cloud, onLibrary }) {
  const { draft, state, stage, rooms, entities, notify } = base
  const change = (fn) => draft.change(fn, state.selection)
  const edit = (fn, temporary = false, options) =>
    temporary ? draft.preview(fn, options) : change(fn)
  const roomName = (id) => rooms.find((r) => r.id === id)?.label || id
  const ctx = Object.freeze({
    ...base,
    get layout() {
      return draft.layout
    },
    newId: () => crypto.randomUUID(),
    change,
    edit,
    patch: (list, id, values, temporary) =>
      edit((d) => Object.assign(ops.find(d, list, id), values), temporary),
    roomName,
    movedTo: (room) => notify(roomName(room) + '(으)로 옮겼습니다.', true),
    /** New objects go into the room that contains the selection. */
    targetRoom: () => entities.roomOf(state.selection) || rooms[0].id,
    /**
     * Where something new stands in `room`: what the operator is looking at,
     * or the middle of the room, `height` above its floor. A room's own
     * origin may lie outside it.
     */
    landing(room, height = 0) {
      const [x, , z] = stage.landing(room).map((v) => ops.snap(v))
      return [x, ops.round(stage.floorHeight(room, x, z) + height), z]
    },
    /** How far above the floor of its room something placed stands. */
    lift: ({ room, position: [x, y, z] }) =>
      ops.round(y - stage.floorHeight(room, x, z)),
    /**
     * The floor under the pointer as `{ room, position }`, as far above it as
     * `c` stands, or null. Follows the grid like a drag does.
     */
    floorAt(at, c, e) {
      const hit = c && stage.floorPoint(at, c.room)
      if (!hit) return null
      const align = snapping(state, e) ? ops.snap : ops.round
      const x = align(hit.point[0])
      const z = align(hit.point[2])
      const y = stage.floorHeight(hit.room, x, z) + ctx.lift(c)
      return { room: hit.room, position: [x, ops.round(y), z] }
    },
  })
  const library = libraryCommands(ctx, { cloud, onChange: onLibrary })
  const items = itemCommands(ctx)
  const characters = characterCommands(ctx, library)
  const routes = routeCommands(ctx, library, characters)
  const lights = lightCommands(ctx, sourceLights)
  const content = contentCommands(ctx)
  const world = worldCommands(ctx)
  library.subscribe(routes.replan)

  // What can be done to a selection, whichever way it is asked for: the
  // toolbar over it, a key or its inspector.
  const verbs = {
    item: items.verbs,
    character: characters.verbs,
    light: lights.verbs,
    ...content.verbs,
  }
  const verb = (name) => verbs[state.selection.type]?.(state.selection.id)[name]
  return Object.freeze({
    items,
    characters,
    routes,
    lights,
    content,
    world,
    library,
    roomName,
    targetRoom: ctx.targetRoom,
    can: (name) => !!verb(name),
    /** Does `name` to the selection; nothing when it cannot be done. */
    act: (name, ...args) => verb(name)?.(state.selection.id, ...args),
  })
}

/** Whether a drag fits the grid; ⌘/Ctrl turns that round for a moment. */
export const snapping = (state, e) =>
  state.get('snapping') !== !!(e?.metaKey || e?.ctrlKey)
