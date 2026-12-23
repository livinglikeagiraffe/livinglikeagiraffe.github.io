import test from 'node:test'
import assert from 'node:assert/strict'
import { characterBody } from '../shared/character-body.mjs'
import {
  routeLine,
  routeShape,
  routeTimeline,
} from '../shared/character-route.mjs'
import {
  CELL,
  itemFootprint,
  planCharacter,
  planRoute,
  refreshRoutePaths,
  surfaceHeights,
  walkMap,
} from '../shared/route-terrain.mjs'
import { validate } from '../server/layout.mjs'

// A 10 × 6 m room walled in at 3 m, sampled the way the studio samples a
// room, with whatever `floor(x, z)` adds inside.
function room(floor = () => 0) {
  const columns = 10 / CELL
  const rows = 6 / CELL
  const heights = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < columns; c++) {
      const x = (c + 0.5) * CELL
      const z = (r + 0.5) * CELL
      const wall = x < 0.3 || z < 0.3 || x > 9.7 || z > 5.7
      heights.push(wall ? 3 : floor(x, z))
    }
  return walkMap({ origin: [0, 0], columns, rows, heights })
}
const body = { radius: 0.3, step: 0.3 }
const flat = { radius: 0.3, step: 0.3 }
const bench = {
  id: 'bench',
  room: 'sauna',
  kind: 'bench',
  position: [5, 0, 3],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
}
const benchBox = { min: [-0.5, 0, -1.2], max: [0.5, 0.45, 1.2] }
const across = (extra = {}) => ({
  points: [{ at: [0, 0] }, { at: [6, 0] }],
  mode: 'pingpong',
  walk: 'file/walk',
  ...extra,
})
// A route's walked line, in the room, for a character standing at `origin`.
function walked(route, path, origin, scale = 1) {
  const t = routeTimeline({ ...route, speed: 1, path }, { scale })
  return routeLine(t, 0.05).map((p) => [origin[0] + p.x, origin[2] + p.z])
}

test('칸 지도는 벽·단 높이를 넘는 턱·가구를 막고, 지도 자체는 바뀌지 않는다', () => {
  const map = room((x, z) => {
    if (x > 1 && x < 2 && z > 1 && z < 2) return 0.7 // a fixed table
    if (x > 7) return 0.2 // a platform one step up
    return 0
  })
  const walk = map.forBody(flat)
  assert.equal(walk.walkable(0.1, 3), false) // the wall
  assert.equal(walk.walkable(1.0, 1.5), false) // the table's edge
  assert.equal(walk.walkable(8, 3), true) // the platform
  assert.equal(walk.walkable(7, 3), true) // its edge is a step, not a wall
  assert.equal(walk.heightAt(8, 3), 0.2)
  // Room to pass: too close to the wall for the body, clear further in.
  assert.equal(walk.clear(0.55, 3), false)
  assert.equal(walk.clear(1, 4), true)

  const furnished = map.withItems([itemFootprint(bench, benchBox)])
  assert.equal(furnished.forBody(flat).walkable(5, 3), false)
  // The shared map the studio keeps is untouched, and there is no way in.
  assert.equal(map.forBody(flat).walkable(5, 3), true)
  assert.ok(Object.isFrozen(map) && Object.isFrozen(walk))
  assert.deepEqual(Object.keys(map).sort(), [
    'cell',
    'columns',
    'floorAt',
    'forBody',
    'origin',
    'rows',
    'withItems',
  ])
  assert.throws(() =>
    walkMap({ origin: [0, 0], columns: 2, rows: 2, heights: [0] }),
  )
})

test('바닥 높이는 방에서 가장 넓은 면이고 낮은 단은 바닥, 벽 위는 아니다', () => {
  // A roof 4.5 up with a podium on it, a wall, and a hole.
  const heights = Array(100).fill(4.5)
  heights[0] = 4.8
  heights[1] = 7
  heights[2] = NaN
  const map = walkMap({
    origin: [0, 0],
    cell: 1,
    columns: 10,
    rows: 10,
    heights,
  })
  const at = (x) => map.floorAt(x + 0.5, 0.5)
  assert.deepEqual(
    [at(0), at(1), at(2), at(5), at(99)],
    [4.8, 4.5, 4.5, 4.5, 4.5],
  )
})

test('가구의 바닥 자리는 레이아웃의 자리·회전·크기를 따른다', () => {
  const turned = {
    ...bench,
    rotation: [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)],
    scale: [2, 1, 1],
  }
  const corners = itemFootprint(turned, benchBox)
  // Corner (0.5·2, -1.2) turned 45° about +Y, around (5, 3).
  const a = Math.PI / 4
  const x = 1 * Math.cos(a) + -1.2 * Math.sin(a)
  const z = -1 * Math.sin(a) + -1.2 * Math.cos(a)
  assert.ok(Math.abs(corners[1][0] - (5 + x)) < 1e-9)
  assert.ok(Math.abs(corners[1][1] - (3 + z)) < 1e-9)
})

test('막힌 구간은 몸 폭만큼 떨어져 돌아가고, 둥근 모서리도 막힌 곳에 닿지 않는다', () => {
  const walk = room()
    .withItems([itemFootprint(bench, benchBox)])
    .forBody(body, [2, 3])
  const origin = [2, 0, 3]
  const route = across()
  const { y, legs, warnings } = planRoute(route, {
    walk,
    origin,
    scale: 1,
    radius: body.radius,
    step: body.step,
  })
  assert.deepEqual(warnings, [])
  assert.ok(legs[0].length >= 1, '돌아가는 꺾임점이 없습니다')
  assert.deepEqual(y, [0, 0])
  const path = { y, legs }
  const line = walked(route, { ...path, shape: routeShape(route) }, origin)
  for (const [x, z] of line)
    assert.ok(walk.clear(x, z, 0.9), '막힌 곳을 지납니다: ' + [x, z])
  // Going round is not much longer than it needs to be.
  let length = 0
  for (let i = 1; i < line.length / 2; i++)
    length += Math.hypot(
      line[i][0] - line[i - 1][0],
      line[i][1] - line[i - 1][1],
    )
  assert.ok(length < 6 + 3, '너무 멀리 돌아갑니다: ' + length)
})

test('피하기를 끄거나 길이 없으면 곧게 걷고 경고한다', () => {
  const walk = room()
    .withItems([itemFootprint(bench, benchBox)])
    .forBody(body, [2, 3])
  const origin = [2, 0, 3]
  const off = planRoute(across({ avoid: false }), {
    walk,
    origin,
    scale: 1,
    radius: body.radius,
    step: body.step,
  })
  assert.deepEqual(off.legs, [[]])
  assert.deepEqual(off.warnings, [{ leg: 0, reason: 'blocked' }])

  // A point boxed in by walls: there is no way to it.
  const boxed = room((x, z) =>
    x > 7 &&
    x < 9.5 &&
    z > 1 &&
    z < 5 &&
    !(x > 7.6 && x < 8.9 && z > 1.6 && z < 4.4)
      ? 3
      : 0,
  ).forBody(body, [2, 3])
  const none = planRoute(across(), {
    walk: boxed,
    origin,
    scale: 1,
    radius: 0.3,
  })
  assert.deepEqual(none.warnings, [
    { point: 1, reason: 'apart' },
    { leg: 0, reason: 'noway' },
  ])
  assert.deepEqual(none.legs, [[]])

  // A point on the bench is pointed out.
  const on = planRoute(across({ points: [{ at: [0, 0] }, { at: [3, 0] }] }), {
    walk,
    origin,
    scale: 1,
    radius: body.radius,
    step: body.step,
  })
  assert.deepEqual(on.warnings[0], { point: 1, reason: 'inside' })

  // A point inside a thick wall stands on the floor beside it, not on top.
  const thick = room((x) => (x > 4 && x < 5 ? 2 : 0)).forBody(body, [2, 3])
  const walled = planRoute(
    across({ points: [{ at: [0, 0] }, { at: [2.5, 0] }] }),
    {
      walk: thick,
      origin,
      scale: 1,
      ...body,
    },
  )
  assert.deepEqual(walled.y, [0, 0])
  assert.ok(walled.legs[0].every(([, h]) => h === 0))
  // Standing inside the wall itself, it still keeps to its own floor.
  const inWall = room((x, z) =>
    x > 1.5 && x < 2.5 && z > 2 && z < 4 ? 2 : 0,
  ).forBody(body, [2, 3, 0])
  assert.equal(inWall.walkable(2, 3), false)
  assert.equal(inWall.walkable(4, 3), true)
})

test('단상과 계단의 높이를 따라가는 꺾임점만 더한다', () => {
  // Floor rises in steps of 0.1 m from x 4 to 6, then stays at 0.5.
  const stairs = room((x) =>
    x < 4 ? 0 : x > 6 ? 0.5 : Math.floor((x - 4) / 0.4) * 0.1,
  ).forBody(body, [2, 3])
  const origin = [2, 0, 3]
  const route = across()
  const { y, legs, warnings } = planRoute(route, {
    walk: stairs,
    origin,
    scale: 1,
    radius: body.radius,
    step: body.step,
  })
  assert.deepEqual(warnings, [])
  assert.equal(y[1], 0.5)
  assert.ok(legs[0].length >= 2 && legs[0].length <= 8, legs[0].length)
  // The corners lie on the straight line and climb in order.
  for (const [, , z] of legs[0]) assert.equal(z, 0)
  const ys = legs[0].map((c) => c[1])
  assert.deepEqual(
    ys,
    [...ys].sort((a, b) => a - b),
  )
})

test('레이아웃의 경로는 근거가 바뀐 것만 다시 계산하고, 결과는 저장할 수 있다', () => {
  const layout = {
    items: [
      bench,
      { ...bench, id: 'far', room: 'sports', position: [5, 0, 1] },
    ],
    spots: [],
    pages: [],
    lights: [{ id: 'lamp', intensity: 1 }],
    characters: [
      {
        id: 'walker',
        room: 'sauna',
        label: '기린',
        position: [2, 0, 3],
        yaw: 0,
        scale: 0.25,
        route: across({ walk: 'aaaaaaaaaaaaaaaa/걷기' }),
      },
    ],
  }
  const plans = []
  const terrain = {
    world: 'initial',
    walkMap: (id) => (id === 'sauna' ? room() : null),
    itemBox: (kind) => (kind === 'bench' ? benchBox : null),
    height: (c) => 3.53 * c.scale,
  }
  const counted = (...args) => {
    plans.push(args[1].id)
    return planCharacter(...args)
  }
  const c = layout.characters[0]
  assert.deepEqual(refreshRoutePaths(layout, terrain, counted), ['walker'])
  assert.ok(c.route.path.legs[0].length > 0)
  assert.equal(characterBody(3.53 * 0.25).radius, 0.13 * 3.53 * 0.25)
  // Up to date: nothing is planned again.
  assert.deepEqual(refreshRoutePaths(layout, terrain, counted), [])
  layout.lights[0].intensity = 2
  assert.deepEqual(refreshRoutePaths(layout, terrain, counted), [])
  layout.items[1].position = [6, 0, 1] // another room
  assert.deepEqual(refreshRoutePaths(layout, terrain, counted), [])
  assert.equal(plans.length, 1)
  // Its own room's furniture, and a new world file, plan it again.
  layout.items[0].position = [5, 0, 4]
  assert.deepEqual(refreshRoutePaths(layout, terrain, counted), ['walker'])
  assert.deepEqual(
    refreshRoutePaths(layout, { ...terrain, world: 'handoff-2' }, counted),
    ['walker'],
  )
  // A character put inside the wall plans from the floor at its own height.
  const thick = { ...terrain, walkMap: () => room((x) => (x < 1.5 ? 3 : 0)) }
  const inWall = { ...c, id: 'in-wall', position: [1, 0, 3] }
  inWall.route = across({ walk: c.route.walk })
  assert.deepEqual(planCharacter(layout, inWall, thick).path.y, [0, 0])
  // The server takes what the planner wrote.
  const catalog = {
    rooms: [{ id: 'sauna' }, { id: 'sports' }],
    items: [
      { id: 'bench', kind: 'bench' },
      { id: 'far', kind: 'bench' },
    ],
  }
  const saved = validate(
    {
      ...layout,
      items: layout.items.map((i) => ({
        ...i,
        label: i.id,
        color: 'original',
        finish: 'original',
      })),
      lights: [],
    },
    catalog,
  )
  assert.deepEqual(saved.characters[0].route.path, c.route.path)
})

test('방 형상의 삼각형에서 칸마다 가장 높은 면을 재고, 얇은 벽도 놓치지 않는다', () => {
  const grid = { origin: [0, 0], cell: CELL, columns: 10, rows: 5 }
  const quad = (x0, z0, x1, z1, y) => [
    ...[x0, y, z0, x1, y, z0, x1, y, z1],
    ...[x0, y, z0, x1, y, z1, x0, y, z1],
  ]
  const triangles = [
    ...quad(0, 0, 2, 0.75, 0), // the floor, short of the last row
    ...quad(1.2, 0, 2, 0.8, 0.45), // a bench seat
    // A wall seen edge on: an upright triangle with no area from above.
    ...[0.5, 0, 0.1, 0.5, 3, 0.1, 0.5, 0, 0.7],
  ]
  const h = surfaceHeights(triangles, grid)
  const at = (c, r) => h[r * grid.columns + c]
  assert.equal(at(0, 0), 0)
  assert.equal(at(8, 1), 0.45)
  assert.ok(at(2, 1) > 2, '벽을 놓쳤습니다: ' + at(2, 1))
  assert.ok(Number.isNaN(at(0, 4)))
})
