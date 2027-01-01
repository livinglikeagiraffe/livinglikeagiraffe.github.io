import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Navigation,
  roomFrameHeight,
  roomTravelMs,
  readingHeight,
  roomProjection,
  viewHeight,
  easeCamera,
  galleryFrame,
  listFrame,
  overviewFrame,
  pointPan,
} from '../web/exploration.js'

test('a release coasts at the same rate at 60 and 120 Hz', () => {
  function coast(hz) {
    const nav = new Navigation()
    nav.begin()
    nav.drag(0.025, 0, 0.05)
    nav.end()
    for (let i = 0; i < hz; ++i) nav.step(1 / hz)
    return nav.pan[0]
  }
  const expected = 0.025 + 0.5 * 0.65 * 0.09
  for (const hz of [60, 120])
    assert.ok(Math.abs(coast(hz) - expected) < 0.00001)
})
test('the reader camera eases at both ends without overshooting', () => {
  assert.equal(easeCamera(0), 0)
  assert.equal(easeCamera(0.5), 0.5)
  assert.equal(easeCamera(1), 1)
  assert.ok(easeCamera(0.01) < 0.001)
  assert.ok(easeCamera(0.99) > 0.999)
  for (let i = 1; i <= 100; i++)
    assert.ok(easeCamera(i / 100) > easeCamera((i - 1) / 100))
})

test('moving, releasing and resetting only translate the visitor camera', () => {
  const nav = new Navigation()
  nav.begin()
  nav.drag(1, -1, 0.05)
  nav.end()
  nav.step(0.016, true)
  assert.deepEqual(nav.pan, [0.22, -0.22])
  assert.deepEqual(nav.velocity, [0, 0])
  assert.equal(nav.zoomBy, undefined)
  nav.reset()
  assert.deepEqual(nav.pan, [0, 0])
  assert.equal(viewHeight(390, 844, 13, [60, 45]), 844 / 30)
})

test('the phone can start or return directly to a room after a free pan', () => {
  const nav = new Navigation()
  const room = [-0.09, 0.17]
  nav.reset(room)
  nav.begin()
  nav.drag(0.05, -0.03, 0.1)
  nav.end()
  nav.step(0.1)
  assert.notDeepEqual(nav.pan, room)
  nav.reset(room)
  assert.equal(nav.step(0.1), false)
  assert.deepEqual(nav.pan, [-0.09, 0.17])
  assert.deepEqual(nav.target, room)
  assert.deepEqual(nav.velocity, [0, 0])
})

test('phone rotation preserves the room scale, including small replacement maps', () => {
  const span = [60, 52]
  const portrait = roomFrameHeight(390, 844, 12, span, true)
  const landscape = roomFrameHeight(844, 390, 12, span, true)
  assert.ok(Math.abs(844 / portrait - 390 / landscape) < 1e-6)
  assert.ok(landscape < roomFrameHeight(844, 390, 12, span, false))
  for (const [width, height] of [
    [390, 844],
    [844, 390],
  ]) {
    const visible = roomFrameHeight(width, height, 18, [16, 14], true)
    assert.ok(visible < 14)
    assert.ok((visible * width) / height < 16)
  }
})

test('Studio overview fits the whole frame above the deck in both orientations', () => {
  for (const [w, h, top, bottom] of [
    [390, 844, 80, 600],
    [1440, 900, 0, 750],
    [844, 390, 0, 390],
  ]) {
    const { half, center } = overviewFrame(w, h, [40, 30], top, bottom)
    const scale = h / (2 * half)
    assert.ok(40 * scale <= w)
    assert.ok(center * h - 15 * scale >= top)
    assert.ok(center * h + 15 * scale <= bottom)
  }
})
test('tap projects to the unobscured center and clamps to the world', () => {
  const camera = {
    orthoLeft: -4,
    orthoRight: 4,
    orthoTop: 6,
    orthoBottom: -10,
  }
  const move = (x, y) => pointPan([0.1, 0], 0.5, 10, camera, x, y)
  assert.deepEqual(move(0.5, 0.375), [0.1, 0])
  assert.deepEqual(move(0.75, 0.5), [0.1 + 0.2, -0.2])
  assert.deepEqual(move(1, 1), [0.5, -0.5])
})

test('a collapsed deck cannot push the overview off the top of the screen', () => {
  for (const [w, h, top] of [
    [1440, 850, 0],
    [390, 844, 80],
  ]) {
    const span = [60, 45]
    assert.deepEqual(
      overviewFrame(w, h, span, top, 0),
      overviewFrame(w, h, span, top, h),
    )
  }
})

test('목록 옆에 전체 지도를 상하좌우 여백과 함께 맞춘다', () => {
  for (const [width, height, list] of [
    [1920, 1080, 532],
    [900, 1200, 344],
    [1440, 680, 399],
  ]) {
    const span = [60, 52]
    const home = galleryFrame(width, height, span, -list / width)
    const scale = height / (2 * home.half)
    assert.ok(span[0] * scale <= (width - list) * 0.941)
    assert.ok(span[1] * scale <= height * 0.941)
    assert.deepEqual(home, galleryFrame(width, height, span, list / width))
  }
})

test('복귀 동안 카메라가 화면에서 직선으로 이동하며 일정하게 축소된다', () => {
  const start = 14,
    end = 36
  for (const t of [0, 0.1, 0.25, 0.5, 0.8, 1]) {
    const { half, remaining } = listFrame(start, end, t)
    assert.ok(Math.abs(remaining / half - (1 - t) / start) < 1e-8)
    assert.ok(Math.abs(1 / half - ((1 - t) / start + t / end)) < 1e-8)
  }
})

test('상세 패널 옆에 긴 방의 바닥과 벽 모서리가 모두 들어간다', () => {
  const right = { x: 0.8, y: 0, z: -0.6 },
    up = { x: 0.48, y: 0.6, z: 0.64 }
  for (const [x, y, z] of [
    [30, 3, 6],
    [6, 7, 30],
    [10, 12, 10],
  ]) {
    const projection = roomProjection({ x, y, z }, right, up)
    for (const [w, h, left, bottom] of [
      [1440, 900, 0.5, 0],
      [800, 900, 0.56, 0],
      [390, 844, 0, 0.4],
    ]) {
      const scale = h / readingHeight(w, h, projection, left, bottom)
      for (const dx of [x, -x])
        for (const dy of [y, -y])
          for (const dz of [z, -z]) {
            const span = (axis) =>
              Math.abs(dx * axis.x + dy * axis.y + dz * axis.z) * scale
            assert.ok(span(right) <= w * (1 - left) * 0.921)
            assert.ok(span(up) <= h * (1 - bottom) * 0.921)
          }
    }
  }
})

test('넓은 방으로 들어갈 때에도 선택 지점과 배율이 같은 진행률로 이동한다', () => {
  const start = 36,
    end = 22.5
  let scale = 1 / start
  for (let step = 0; step <= 60; step++) {
    const t = easeCamera(step / 60)
    const { half, remaining } = listFrame(start, end, t)
    const pan = 12 + (-3 - 12) * remaining
    const inset = 0.28 + (0.495 - 0.28) * t
    const screenX = inset + (18 - pan) / half
    const from = 0.28 + (18 + 3) / start
    const to = 0.495 + (18 - 12) / end
    assert.ok(Math.abs(screenX - (from + (to - from) * t)) < 1e-8)
    assert.ok(1 / half >= scale - 1e-8)
    scale = 1 / half
  }
})

test('거리가 먼 방은 천천히 이동하고 양방향에 같은 시간을 쓴다', () => {
  assert.equal(roomTravelMs(0, 10, 10), 300)
  assert.equal(roomTravelMs(8, 10, 10), 300)
  const middle = roomTravelMs(24, 10, 20)
  assert.ok(middle > 300 && middle < 480)
  assert.equal(middle, roomTravelMs(24, 20, 10))
  assert.equal(roomTravelMs(500, 10, 10), 480)
})
