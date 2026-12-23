// What a route has to know about the room it walks in: where the floor is,
// how high, and what is in the way. The studio samples a room's own shape
// into a walk map once, adds the movable furniture of the layout, and plans
// each route on it. The plan is saved with the route (`route.path`), so the
// visitor scene walks it without knowing the room. Only refreshRoutePaths
// writes a path; edits change the points and the plan follows.
import { characterBody } from './character-body.mjs'
import {
  fingerprint,
  routeLegs,
  routeLimits,
  routeLine,
  routePath,
  routeShape,
  routeTimeline,
} from './character-route.mjs'

/** Planner version: raise it when a change would plan routes differently. */
export const PLANNER = 't1'
/** Side of a walk map cell, in metres. */
export const CELL = 0.2
// Floor heights a route follows within this much (metres).
export const HEIGHT_TOLERANCE = 0.03
// Cells this close in height (metres) count as one floor, and what rises less
// than a podium above it is still floor to stand on.
const FLOOR_BAND = 0.1
const PODIUM = 0.5
// Times a corner that cuts too close is split before it is left as it is.
const CHAMFERS = 3
// A rounded corner may come this much closer than the body's radius.
const CORNER_SLACK = 0.9

const round = (v) => Math.round(v * 100) / 100

/**
 * A walk map over part of a room's floor, in the room's own coordinates:
 * `columns` × `rows` cells of side `cell` from corner `origin` ([x, z]), row
 * by row along x. `heights[i]` is the floor height of a cell, NaN where no
 * floor was found. The map never changes; adding furniture or asking for a
 * body gives a new view of it.
 */
export function walkMap({ origin, cell = CELL, columns, rows, heights }) {
  if (!(columns > 0 && rows > 0) || heights.length !== columns * rows)
    throw Error('walk map size does not match its heights')
  return mapView(
    { origin: [...origin], cell, columns, rows },
    Float64Array.from(heights),
    new Uint8Array(columns * rows),
  )
}

function mapView(grid, heights, items) {
  const { origin, cell, columns, rows } = grid
  let main
  const level = () => (main ??= mainFloor(heights))
  const centre = (i) => [
    origin[0] + ((i % columns) + 0.5) * cell,
    origin[1] + (Math.floor(i / columns) + 0.5) * cell,
  ]
  return Object.freeze({
    origin: Object.freeze([...origin]),
    cell,
    columns,
    rows,
    /** The same floor with every cell under footprints `boxes` blocked. */
    withItems(boxes) {
      const blocked = items.slice()
      for (const corners of boxes) {
        const xs = corners.map((c) => c[0])
        const zs = corners.map((c) => c[1])
        const c0 = Math.max(0, Math.floor((Math.min(...xs) - origin[0]) / cell))
        const c1 = Math.min(
          columns - 1,
          Math.floor((Math.max(...xs) - origin[0]) / cell),
        )
        const r0 = Math.max(0, Math.floor((Math.min(...zs) - origin[1]) / cell))
        const r1 = Math.min(
          rows - 1,
          Math.floor((Math.max(...zs) - origin[1]) / cell),
        )
        for (let r = r0; r <= r1; r++)
          for (let c = c0; c <= c1; c++) {
            const i = r * columns + c
            if (insideFootprint(corners, centre(i))) blocked[i] = 1
          }
      }
      return mapView(grid, heights, blocked)
    },
    /**
     * How `body` ({ radius, step }) standing at `from` ([x, z], and its
     * height when known) can walk this floor: only the floor it can step to
     * from there counts, so the flat top of a wall or a table is never
     * somewhere to go.
     */
    forBody: (body, from) => walker(grid, heights, items, body, from),
    /**
     * The height things stand at over [x, z]: the surface there when it is
     * near the room's own floor, like a podium or a mat, else that floor. The
     * top of a wall or a roof is never it.
     */
    floorAt(x, z) {
      const c = Math.floor((x - origin[0]) / cell)
      const r = Math.floor((z - origin[1]) / cell)
      const here =
        c >= 0 && c < columns && r >= 0 && r < rows
          ? heights[r * columns + c]
          : NaN
      return Math.abs(here - level()) <= PODIUM ? here : level()
    },
  })
}

// The height most of a room's floor lies at, 0 when it has none.
function mainFloor(heights) {
  const cells = new Map()
  for (const h of heights) {
    if (Number.isNaN(h)) continue
    const band = Math.round(h / FLOOR_BAND)
    cells.set(band, [...(cells.get(band) ?? []), h])
  }
  const [most = [0]] = [...cells.values()].sort((a, b) => b.length - a.length)
  return most.sort((a, b) => a - b)[most.length >> 1]
}

/**
 * The floor heights of a walk map grid ({ origin, cell, columns, rows })
 * over a room's own shape: `triangles` holds 9 numbers a triangle, its
 * corners in the room's coordinates. A cell's height is the highest point of
 * any triangle over it, walls and posts included however thin; NaN where
 * nothing covers it.
 */
export function surfaceHeights(triangles, { origin, cell, columns, rows }) {
  const heights = new Float64Array(columns * rows).fill(NaN)
  const [ox, oz] = origin
  for (let t = 0; t + 8 < triangles.length; t += 9) {
    const corners = [0, 3, 6].map((k) => [
      triangles[t + k],
      triangles[t + k + 1],
      triangles[t + k + 2],
    ])
    const xs = corners.map((c) => c[0])
    const zs = corners.map((c) => c[2])
    const c0 = Math.max(0, Math.floor((Math.min(...xs) - ox) / cell))
    const c1 = Math.min(columns - 1, Math.floor((Math.max(...xs) - ox) / cell))
    const r0 = Math.max(0, Math.floor((Math.min(...zs) - oz) / cell))
    const r1 = Math.min(rows - 1, Math.floor((Math.max(...zs) - oz) / cell))
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const x0 = ox + c * cell
        const z0 = oz + r * cell
        const top = clippedTop(corners, x0, x0 + cell, z0, z0 + cell)
        const i = r * columns + c
        if (top !== null && !(top <= heights[i])) heights[i] = top
      }
  }
  return heights
}

// The highest y of triangle `corners` inside the column x0..x1 × z0..z1.
function clippedTop(corners, x0, x1, z0, z1) {
  let poly = corners
  const clip = (axis, limit, keep) => {
    const out = []
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]
      const b = poly[(i + 1) % poly.length]
      const ina = keep(a[axis] - limit)
      const inb = keep(b[axis] - limit)
      if (ina) out.push(a)
      if (ina !== inb) {
        const f = (limit - a[axis]) / (b[axis] - a[axis])
        out.push([
          a[0] + (b[0] - a[0]) * f,
          a[1] + (b[1] - a[1]) * f,
          a[2] + (b[2] - a[2]) * f,
        ])
      }
    }
    poly = out
  }
  clip(0, x0, (d) => d >= 0)
  if (poly.length) clip(0, x1, (d) => d <= 0)
  if (poly.length) clip(2, z0, (d) => d >= 0)
  if (poly.length) clip(2, z1, (d) => d <= 0)
  if (!poly.length) return null
  return Math.max(...poly.map((p) => p[1]))
}

// True when point `p` is inside the convex polygon `corners` (either turn).
export function insideFootprint(corners, p) {
  let sign = 0
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % corners.length]
    const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])
    if (Math.abs(cross) < 1e-12) continue
    if (sign && Math.sign(cross) !== sign) return false
    sign = Math.sign(cross)
  }
  return sign !== 0
}

const NEIGHBOURS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
]

function walker(grid, heights, items, { radius, step }, from) {
  const { origin, cell, columns, rows } = grid
  const count = columns * rows
  // A cell is in the way when it has no floor, holds furniture, or stands
  // higher or lower than a neighbour by more than a step.
  const solid = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    const h = heights[i]
    if (Number.isNaN(h) || items[i]) {
      solid[i] = 1
      continue
    }
    const c = i % columns
    const r = (i - c) / columns
    for (const [dc, dr] of NEIGHBOURS.slice(0, 4)) {
      const nc = c + dc
      const nr = r + dr
      if (nc < 0 || nr < 0 || nc >= columns || nr >= rows) continue
      const n = heights[nr * columns + nc]
      if (!Number.isNaN(n) && Math.abs(n - h) > step) solid[i] = 1
    }
  }
  // Floor that cannot be stepped to from where the body stands is solid too,
  // and remembered as floor apart from it.
  const apart = new Uint8Array(count)
  if (from) {
    let seed = -1
    let best = Infinity
    for (let i = 0; i < count; i++) {
      // The floor it stands on is near its own height, not a wall's top.
      if (
        solid[i] ||
        (from[2] !== undefined && Math.abs(heights[i] - from[2]) > step)
      )
        continue
      const x = origin[0] + ((i % columns) + 0.5) * cell
      const z = origin[1] + (Math.floor(i / columns) + 0.5) * cell
      const dd = (x - from[0]) ** 2 + (z - from[1]) ** 2
      if (dd < best) {
        best = dd
        seed = i
      }
    }
    const reached = new Uint8Array(count)
    const stack = seed < 0 ? [] : [seed]
    if (seed >= 0) reached[seed] = 1
    while (stack.length) {
      const i = stack.pop()
      const c = i % columns
      const r = (i - c) / columns
      for (const [dc, dr] of NEIGHBOURS.slice(0, 4)) {
        const nc = c + dc
        const nr = r + dr
        if (nc < 0 || nr < 0 || nc >= columns || nr >= rows) continue
        const n = nr * columns + nc
        if (reached[n] || solid[n]) continue
        reached[n] = 1
        stack.push(n)
      }
    }
    for (let i = 0; i < count; i++)
      if (!reached[i] && !solid[i]) {
        solid[i] = 1
        apart[i] = 1
      }
  }
  // Distance from each cell's centre to the nearest solid cell's edge.
  const far = Infinity
  const d = new Float32Array(count).fill(far)
  for (let i = 0; i < count; i++) if (solid[i]) d[i] = 0
  const pass = (from, to, by, look) => {
    for (let i = from; i !== to; i += by) {
      if (!d[i]) continue
      const c = i % columns
      const r = (i - c) / columns
      for (const [dc, dr, w] of look) {
        const nc = c + dc
        const nr = r + dr
        if (nc < 0 || nr < 0 || nc >= columns || nr >= rows) continue
        const v = d[nr * columns + nc] + w
        if (v < d[i]) d[i] = v
      }
    }
  }
  // Forward the neighbours already passed are left and above; back, the rest.
  pass(
    0,
    count,
    1,
    [1, 3, 5, 7].map((k) => NEIGHBOURS[k]),
  )
  pass(
    count - 1,
    -1,
    -1,
    [0, 2, 4, 6].map((k) => NEIGHBOURS[k]),
  )
  const room = (i) => (d[i] === far ? far : d[i] * cell - cell / 2)
  const open = (i) => !solid[i] && room(i) >= radius
  const index = (x, z) => {
    const c = Math.floor((x - origin[0]) / cell)
    const r = Math.floor((z - origin[1]) / cell)
    return c < 0 || r < 0 || c >= columns || r >= rows ? -1 : r * columns + c
  }
  const centre = (i) => [
    origin[0] + ((i % columns) + 0.5) * cell,
    origin[1] + (Math.floor(i / columns) + 0.5) * cell,
  ]
  const clear = (x, z, slack = 1) => {
    const i = index(x, z)
    return i >= 0 && !solid[i] && room(i) >= radius * slack
  }
  const segmentClear = (a, b) => {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.ceil(length / (cell / 2)))
    for (let k = 0; k <= steps; k++) {
      const f = k / steps
      if (!clear(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
        return false
    }
    return true
  }
  return Object.freeze({
    clear,
    segmentClear,
    /** Floor height at a point, or null off the floor. */
    heightAt(x, z) {
      const i = index(x, z)
      return i < 0 || Number.isNaN(heights[i]) ? null : heights[i]
    },
    /** Whether there is floor there the body cannot step to. */
    apart(x, z) {
      const i = index(x, z)
      return i >= 0 && apart[i] === 1
    },
    /** Whether the floor there holds no step, wall or furniture. */
    walkable(x, z) {
      const i = index(x, z)
      return i >= 0 && !solid[i]
    },
    /** The centre of the open cell nearest to a point, or null. */
    nearestOpen(x, z) {
      const start = index(x, z)
      if (start >= 0 && open(start)) return [x, z]
      let best = -1
      let bestD = Infinity
      for (let i = 0; i < count; i++) {
        if (!open(i)) continue
        const [cx, cz] = centre(i)
        const dd = (cx - x) ** 2 + (cz - z) ** 2
        if (dd < bestD) {
          bestD = dd
          best = i
        }
      }
      return best < 0 ? null : centre(best)
    },
    /**
     * Cell centres from `a` to `b` through open cells, cheapest first
     * (length, and a little for climbing), or null when there is no way.
     */
    search(a, b) {
      const s = index(...a)
      const g = index(...b)
      if (s < 0 || g < 0 || !open(s) || !open(g)) return null
      const cost = new Float32Array(count).fill(Infinity)
      const from = new Int32Array(count).fill(-1)
      const done = new Uint8Array(count)
      const gc = g % columns
      const gr = (g - gc) / columns
      const guess = (i) => {
        const dc = Math.abs((i % columns) - gc)
        const dr = Math.abs(Math.floor(i / columns) - gr)
        return (Math.max(dc, dr) + (Math.SQRT2 - 1) * Math.min(dc, dr)) * cell
      }
      const queue = heap()
      cost[s] = 0
      queue.push(s, guess(s))
      while (queue.size) {
        const i = queue.pop()
        if (done[i]) continue
        done[i] = 1
        if (i === g) break
        const c = i % columns
        const r = (i - c) / columns
        for (const [dc, dr, w] of NEIGHBOURS) {
          const nc = c + dc
          const nr = r + dr
          if (nc < 0 || nr < 0 || nc >= columns || nr >= rows) continue
          const n = nr * columns + nc
          if (done[n] || !open(n)) continue
          // No cutting across the corner of something in the way.
          if (dc && dr && (!open(r * columns + nc) || !open(nr * columns + c)))
            continue
          const v = cost[i] + w * cell + Math.abs(heights[n] - heights[i]) * 2
          if (v >= cost[n]) continue
          cost[n] = v
          from[n] = i
          queue.push(n, v + guess(n))
        }
      }
      if (from[g] < 0 && g !== s) return null
      const cells = []
      for (let i = g; i !== -1; i = from[i]) cells.push(centre(i))
      return cells.reverse()
    },
  })
}

// A binary heap of indices by priority, lowest first.
function heap() {
  const items = []
  const keys = []
  const swap = (a, b) => {
    ;[items[a], items[b]] = [items[b], items[a]]
    ;[keys[a], keys[b]] = [keys[b], keys[a]]
  }
  return {
    get size() {
      return items.length
    },
    push(item, key) {
      items.push(item)
      keys.push(key)
      for (let i = items.length - 1; i > 0;) {
        const up = (i - 1) >> 1
        if (keys[up] <= keys[i]) break
        swap(i, up)
        i = up
      }
    },
    pop() {
      const top = items[0]
      const last = items.length - 1
      swap(0, last)
      items.pop()
      keys.pop()
      for (let i = 0; ;) {
        const l = 2 * i + 1
        const r = l + 1
        let m = i
        if (l < items.length && keys[l] < keys[m]) m = l
        if (r < items.length && keys[r] < keys[m]) m = r
        if (m === i) break
        swap(i, m)
        i = m
      }
      return top
    },
  }
}

/**
 * The floor a piece of furniture covers in its room: the corners, [x, z],
 * of `box` (its kind's { min, max } in its own coordinates) placed as layout
 * `item` places it.
 */
export function itemFootprint(item, box) {
  const [qx, qy, qz, qw] = item.rotation
  const [sx, , sz] = item.scale
  // v' = v + w·t + q×t with t = 2·(q×v), for v = (x, 0, z).
  const turn = ([x, z]) => {
    const tx = 2 * (qy * z)
    const ty = 2 * (qz * x - qx * z)
    const tz = 2 * -(qy * x)
    return [
      x + qw * tx + (qy * tz - qz * ty),
      z + qw * tz + (qx * ty - qy * tx),
    ]
  }
  return [
    [box.min[0], box.min[2]],
    [box.max[0], box.min[2]],
    [box.max[0], box.max[2]],
    [box.min[0], box.max[2]],
  ].map(([x, z]) => {
    const [rx, rz] = turn([x * sx, z * sz])
    return [item.position[0] + rx, item.position[2] + rz]
  })
}

/**
 * The fingerprint of everything a plan reads: the planner, the world file,
 * the character's room, place, size and height, the route's points and
 * whether it avoids, and the furniture of that room.
 */
export function routeBasis(layout, c, { world, height }) {
  const items = layout.items
    .filter((i) => i.room === c.room)
    .map((i) => [i.id, i.kind, i.position, i.rotation, i.scale])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
  return (
    PLANNER +
    ':' +
    fingerprint(
      JSON.stringify([
        world,
        c.room,
        c.position,
        c.scale,
        height,
        routeShape(c.route),
        c.route.avoid ?? true,
        items,
      ]),
    )
  )
}

/**
 * Plans character `c`'s route on `terrain` ({ world, walkMap(room),
 * itemBox(kind), height(c) }): `{ basis, path, warnings }`, or null when its
 * room has no walk map. Warnings are `{ leg, reason }` ('blocked': walks
 * through something; 'noway': no way round was found) and `{ point, reason }`
 * ('inside': on or too close to something; 'apart': on floor that cannot be
 * walked to).
 */
export function planCharacter(layout, c, terrain) {
  const base = terrain.walkMap(c.room)
  if (!base) return null
  const height = terrain.height(c)
  const body = characterBody(height)
  const boxes = layout.items
    .filter((i) => i.room === c.room)
    .flatMap((i) => {
      const box = terrain.itemBox(i.kind)
      return box ? [itemFootprint(i, box)] : []
    })
  const { y, legs, warnings } = planRoute(c.route, {
    walk: base
      .withItems(boxes)
      .forBody(body, [c.position[0], c.position[2], c.position[1]]),
    origin: c.position,
    scale: c.scale,
    radius: body.radius,
    step: body.step,
  })
  const basis = routeBasis(layout, c, { world: terrain.world, height })
  return {
    basis,
    path: { shape: routeShape(c.route), basis, y, legs },
    warnings,
  }
}

/**
 * Gives every character in `layout` whose route was planned on other
 * grounds, or never, a new path; a route that is up to date is left alone.
 * `plan(layout, c, terrain)` is planCharacter or a cached stand-in for it.
 * Returns the ids of the characters whose path changed.
 */
export function refreshRoutePaths(layout, terrain, plan = planCharacter) {
  const changed = []
  for (const c of layout.characters ?? []) {
    if (!c.route) continue
    const basis = routeBasis(layout, c, {
      world: terrain.world,
      height: terrain.height(c),
    })
    if (c.route.path?.basis === basis && routePath(c.route)) continue
    const planned = plan(layout, c, terrain)
    if (!planned) continue
    c.route.path = planned.path
    changed.push(c.id)
  }
  return changed
}

/**
 * Plans `route` on `walk` (a walk map for a body of `radius` that steps up
 * `step`) with the character standing at `origin` ([x, y, z] in the room)
 * and of size `scale`. Returns `{ y, legs, warnings }`: y and legs as route.path has
 * them, from the character's place.
 */
export function planRoute(route, { walk, origin, scale, radius, step }) {
  const at = (p) => [origin[0] + p.at[0], origin[2] + p.at[1]]
  const warnings = []
  route.points.forEach((p, point) => {
    if (walk.apart(...at(p))) warnings.push({ point, reason: 'apart' })
    else if (!walk.clear(...at(p))) warnings.push({ point, reason: 'inside' })
  })
  const avoid = route.avoid !== false
  // Each leg as a line through the room: its ends and the corners between.
  const lines = routeLegs(route).map(([a, b], leg) => {
    const from = at(route.points[a])
    const to = at(route.points[b])
    if (walk.segmentClear(from, to)) return [from, to]
    // No way leads to floor that cannot be stepped to.
    if (avoid && (walk.apart(...from) || walk.apart(...to))) {
      warnings.push({ leg, reason: 'noway' })
      return [from, to]
    }
    if (!avoid) {
      warnings.push({ leg, reason: 'blocked' })
      return [from, to]
    }
    // A point too close to something starts from the open floor nearest
    // to it; the way is pulled tight between those.
    const start = walk.nearestOpen(...from)
    const end = walk.nearestOpen(...to)
    const cells = start && end && walk.search(start, end)
    if (!cells) {
      warnings.push({ leg, reason: 'noway' })
      return [from, to]
    }
    const tight = pull([start, ...cells.slice(1, -1), end], walk)
    const differs = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6
    return [
      from,
      ...(differs(start, from) ? [start] : []),
      ...tight.slice(1, -1),
      ...(differs(end, to) ? [end] : []),
      to,
    ]
  })
  // Floor heights, measured from where the character stands. Walls and
  // furniture a blocked leg walks through are no floor to climb, and a
  // point inside something stands on the open floor nearest to it.
  const floor = (x, z) => (walk.walkable(x, z) ? walk.heightAt(x, z) : null)
  const ground = route.points.map((p) => {
    const open = walk.nearestOpen(...at(p))
    return (open && walk.heightAt(...open)) ?? origin[1]
  })
  const y = ground.map((h) => round(h - origin[1]))
  let legs = lines.map((line, leg) =>
    heightCorners(line, floor, ground[routeLegs(route)[leg][0]], {
      radius,
      step,
    }),
  )
  const toPath = () => ({
    shape: routeShape(route),
    y,
    legs: legs.map((corners) =>
      corners.map(([x, h, z]) => [
        round(x - origin[0]),
        round(h - origin[1]),
        round(z - origin[2]),
      ]),
    ),
  })
  // Rounded corners cut inside the turn; split those that come too close.
  // Legs already warned about walk through something anyway.
  const warned = new Set()
  routeLegs(route).forEach(([a, b], leg) => {
    for (const w of warnings)
      if (w.leg === leg || w.point === a || w.point === b) warned.add(leg)
  })
  for (let pass = 0; avoid && pass < CHAMFERS; pass++) {
    const timeline = routeTimeline(
      { ...route, speed: 1, path: toPath() },
      { scale },
    )
    const close = new Set()
    for (const s of routeLine(timeline, CELL / 2)) {
      const x = origin[0] + s.x
      const z = origin[2] + s.z
      if (warned.has(s.leg) || walk.clear(x, z, CORNER_SLACK)) continue
      const corners = legs[s.leg]
      let nearest = -1
      let best = Infinity
      corners.forEach(([cx, , cz], k) => {
        const dd = (cx - x) ** 2 + (cz - z) ** 2
        if (dd < best) {
          best = dd
          nearest = k
        }
      })
      if (nearest >= 0) close.add(s.leg + ':' + nearest)
    }
    if (!close.size) break
    legs = legs.map((corners, leg) =>
      corners.flatMap((corner, k) =>
        close.has(leg + ':' + k) ? chamfer(lines, legs, leg, k) : [corner],
      ),
    )
  }
  // A leg too winding to keep walks straight instead.
  const cap = Math.min(
    routeLimits.corners.leg,
    Math.floor(routeLimits.corners.route / legs.length),
  )
  legs.forEach((corners, leg) => {
    if (corners.length <= cap) return
    legs[leg] = []
    warnings.push({ leg, reason: 'noway' })
  })
  const { legs: saved } = toPath()
  return { y, legs: saved, warnings }
}

// The fewest corners of `line` that still keep every stretch clear.
function pull(line, walk) {
  const kept = [line[0]]
  let i = 0
  while (i < line.length - 1) {
    let j = line.length - 1
    while (j > i + 1 && !walk.segmentClear(line[i], line[j])) j--
    kept.push(line[j])
    i = j
  }
  return kept
}

// The corners of `line` (its ends excluded) as [x, y, z] in the room, with
// corners added where the floor height bends by more than the tolerance.
// `ground` is the floor the line starts on.
function heightCorners(line, floor, ground, { radius, step }) {
  const samples = []
  let walked = 0
  for (let k = 0; k < line.length - 1; k++) {
    const a = line[k]
    const b = line[k + 1]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const steps = Math.max(1, Math.ceil(length / CELL))
    for (let s = k ? 1 : 0; s <= steps; s++) {
      const f = s / steps
      const x = a[0] + (b[0] - a[0]) * f
      const z = a[1] + (b[1] - a[1]) * f
      samples.push({
        x,
        z,
        d: walked + length * f,
        h: floor(x, z),
        corner: s === steps && k < line.length - 2,
      })
    }
    walked += length
  }
  // The floor is followed only a step at a time: off the floor, under
  // furniture or on top of a wall a blocked leg walks through, the last
  // floor it stood on holds.
  let last = ground
  for (const s of samples) {
    if (s.h !== null && Math.abs(s.h - last) <= step + 1e-6) last = s.h
    else s.h = last
  }
  // A step is climbed across about a body's width rather than at once.
  const reach = Math.max(1, Math.round(radius / CELL))
  const smooth = samples.map((s, i) => {
    let sum = 0
    let n = 0
    for (
      let k = Math.max(0, i - reach);
      k <= Math.min(samples.length - 1, i + reach);
      k++
    ) {
      sum += samples[k].h
      n++
    }
    return { ...s, h: sum / n }
  })
  const keep = new Set([0, smooth.length - 1])
  smooth.forEach((s, i) => s.corner && keep.add(i))
  simplify(smooth, 0, smooth.length - 1, keep)
  return [...keep]
    .sort((a, b) => a - b)
    .slice(1, -1)
    .map((i) => [smooth[i].x, smooth[i].h, smooth[i].z])
}

// Douglas–Peucker over (distance, height): keeps the samples that bend the
// height profile by more than the tolerance.
function simplify(samples, from, to, keep) {
  if (to - from < 2) return
  const a = samples[from]
  const b = samples[to]
  let worst = -1
  let most = HEIGHT_TOLERANCE
  for (let i = from + 1; i < to; i++) {
    const s = samples[i]
    const f = b.d > a.d ? (s.d - a.d) / (b.d - a.d) : 0
    const off = Math.abs(s.h - (a.h + (b.h - a.h) * f))
    if (off > most) {
      most = off
      worst = i
    }
  }
  if (worst < 0) return
  keep.add(worst)
  simplify(samples, from, worst, keep)
  simplify(samples, worst, to, keep)
}

// Corner `k` of leg `leg` cut into two, a little way back along each side.
function chamfer(lines, legs, leg, k) {
  const corners = legs[leg]
  const line = lines[leg]
  const before = k ? corners[k - 1] : [line[0][0], 0, line[0][1]]
  const after =
    k < corners.length - 1
      ? corners[k + 1]
      : [line.at(-1)[0], 0, line.at(-1)[1]]
  const [x, y, z] = corners[k]
  const toward = (p) => {
    const dx = p[0] - x
    const dz = p[2] - z
    const length = Math.hypot(dx, dz)
    const by = Math.min(length * 0.35, CELL * 2)
    return length > 1e-6
      ? [x + (dx / length) * by, y, z + (dz / length) * by]
      : null
  }
  const a = toward(before)
  const b = toward(after)
  return [a, b].filter(Boolean)
}
