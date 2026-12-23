// The studio's side of route planning: it reads each room's own shape from
// the scene once and keeps the plans it made, so that every edit can bring
// the routes it touched up to date. The planning itself is
// shared/route-terrain.mjs; the visitor scene never loads this file.
import {
  CELL,
  planCharacter,
  refreshRoutePaths,
  routeBasis,
  surfaceHeights,
  walkMap,
} from '../../shared/route-terrain.mjs'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'

/**
 * Route planning for the editing scene `world`. `model` names the world
 * file the draft is built on and `height(c)` how tall a character stands.
 */
export function routeTerrain(world, { model, height }) {
  const maps = new Map()
  // Plans by their basis: the same inputs plan the same route. Dragging
  // makes many; the oldest are forgotten.
  const plans = new Map()
  const KEEP = 200
  const terrain = Object.freeze({
    world: model,
    walkMap: (room) => {
      if (!maps.has(room)) maps.set(room, sample(world, room))
      return maps.get(room)
    },
    itemBox: (kind) => world.itemBox(kind),
    height,
  })
  function plan(layout, c) {
    const basis = routeBasis(layout, c, {
      world: terrain.world,
      height: terrain.height(c),
    })
    if (plans.has(basis)) return plans.get(basis)
    const planned = planCharacter(layout, c, terrain)
    plans.set(basis, planned)
    if (plans.size > KEEP) plans.delete(plans.keys().next().value)
    return planned
  }
  return Object.freeze({
    /** The height of the floor of `room` over [x, z], in the room's axes. */
    floorAt: (room, x, z) => terrain.walkMap(room)?.floorAt(x, z) ?? 0,
    /**
     * Plans again, in `layout`, every route whose plan was made on other
     * grounds. Returns the ids of the characters whose path changed.
     */
    refresh: (layout) => refreshRoutePaths(layout, terrain, plan),
    /**
     * What the plan of character `id` in `layout` warns about: a list of
     * `{ leg, reason }` and `{ point, reason }` (see planCharacter).
     */
    warnings(layout, id) {
      const c = layout.characters?.find((x) => x.id === id)
      return (c?.route && plan(layout, c)?.warnings) || []
    },
  })
}

// Room `id`'s floor as a walk map in the room's own coordinates, or null.
function sample(world, id) {
  const room = world.rooms.get(id)
  const bounds = world.roomBounds.get(id)
  if (!room || !bounds) return null
  const into = room.computeWorldMatrix(true).clone().invert()
  // The room's footprint, from the world box measured before furniture.
  const corners = [
    [bounds.min.x, bounds.min.z],
    [bounds.max.x, bounds.min.z],
    [bounds.max.x, bounds.max.z],
    [bounds.min.x, bounds.max.z],
  ].map(([x, z]) =>
    Vector3.TransformCoordinates(new Vector3(x, bounds.min.y, z), into),
  )
  const x0 = Math.min(...corners.map((p) => p.x))
  const z0 = Math.min(...corners.map((p) => p.z))
  const columns = Math.ceil((Math.max(...corners.map((p) => p.x)) - x0) / CELL)
  const rows = Math.ceil((Math.max(...corners.map((p) => p.z)) - z0) / CELL)
  if (!(columns > 0 && rows > 0)) return null
  const grid = { origin: [x0, z0], cell: CELL, columns, rows }
  return walkMap({
    ...grid,
    heights: surfaceHeights(triangles(world, id, into), grid),
  })
}

// Every triangle of the room's own shape, 9 numbers each, in room axes.
function triangles(world, id, into) {
  const out = []
  const local = new Vector3()
  const to = new Matrix()
  for (const mesh of world.roomShape(id)) {
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind)
    if (!positions) continue
    const indices = mesh.getIndices()
    mesh.computeWorldMatrix(true).multiplyToRef(into, to)
    const count = indices ? indices.length : positions.length / 3
    for (let k = 0; k < count; k++) {
      const v = indices ? indices[k] : k
      Vector3.TransformCoordinatesFromFloatsToRef(
        positions[v * 3],
        positions[v * 3 + 1],
        positions[v * 3 + 2],
        to,
        local,
      )
      out.push(local.x, local.y, local.z)
    }
  }
  return out
}
