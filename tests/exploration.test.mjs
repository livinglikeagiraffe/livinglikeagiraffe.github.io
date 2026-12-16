import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Navigation,
  explorationPose,
  roomPan,
  readerHeight,
  easeCamera,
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
test('the legacy bounds and projection hold at both pan limits', () => {
  const rad = Math.PI / 180
  for (const sign of [-1, 1]) {
    const nav = new Navigation()
    const pose = () => explorationPose(60 * rad, 30 * rad, 48, nav)
    const start = pose()
    assert.ok(Math.abs(start.beta - 52 * rad) < 1e-8)
    nav.begin()
    nav.drag(sign, -sign, 0.05)
    nav.zoomBy(2)
    nav.end()
    assert.equal(nav.step(0.016, true), false)
    assert.deepEqual(nav.pan, [0.22 * sign, -0.22 * sign])
    assert.deepEqual(nav.velocity, [0, 0])
    const close = pose()
    assert.ok(Math.abs(close.alpha - (60 - 10 * sign) * rad) < 1e-8)
    assert.ok(Math.abs(close.beta - 62 * rad) < 1e-8)
    assert.equal(close.zoom, 2.2)
    assert.equal(close.distance, 0.92)
    assert.ok(
      Math.abs(close.dx - sign * 0.22 * 48 * (Math.cos(30 * rad) + 0.5)) < 1e-8,
    )
    nav.reset()
    assert.deepEqual(pose(), start)
  }
})

test('room framing uses the world pan axes and zooming out restores the overview', () => {
  for (const alpha of [0, Math.PI / 3, -1.2]) {
    const nav = new Navigation(0.5)
    const shot = () => explorationPose(alpha, 0.5, 80, nav)
    const overview = shot()
    nav.pan = roomPan(alpha, 80, 19, -12)
    nav.target = [...nav.pan]
    nav.zoom = nav.targetZoom = 0.7
    nav.frameRoom(nav.zoom)
    nav.lift = nav.targetLift = 3
    assert.ok(Math.abs(shot().dx - 19) < 1e-8)
    assert.ok(Math.abs(shot().dz + 12) < 1e-8)
    nav.zoomBy(0.3)
    nav.zoomBy(-0.3)
    assert.deepEqual(nav.target, nav.pan)
    nav.drag(0.04, 0.1, 0.02)
    nav.zoomBy(-2)
    nav.step(0.016, true)
    assert.equal(nav.lift, 0)
    assert.deepEqual(shot(), overview)
    nav.move(-1, 1)
    nav.step(0.016, true)
    assert.deepEqual(nav.pan, [-0.5, 0.5])
  }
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

test('reader fits each rotated room inside the desktop space left by the article', () => {
  const room = { x: 18, y: 6, z: 12 }
  for (const aspect of [357 / 780, 683 / 840, 1.6]) {
    for (const alpha of [0, 1.2, -2.1]) {
      const beta = 0.74
      const height = readerHeight(room, alpha, beta, aspect)
      // Project the eight corners independently of the span calculation.
      let fill = 0
      for (const x of [-9, 9])
        for (const y of [-3, 3])
          for (const z of [-6, 6]) {
            const horizontal = Math.sin(alpha) * x - Math.cos(alpha) * z
            const depth = Math.cos(alpha) * x + Math.sin(alpha) * z
            const vertical = Math.sin(beta) * y - Math.cos(beta) * depth
            fill = Math.max(
              fill,
              (2 * Math.abs(horizontal)) / (height * aspect),
              (2 * Math.abs(vertical)) / height,
            )
          }
      assert.ok(Math.abs(fill - 0.84) < 1e-8)
      assert.equal(readerHeight(room, alpha, beta, aspect, 2), height / 2)
    }
  }
})

test('room close-ups and reversed zoom keep the selected center until a drag', () => {
  const nav = new Navigation(0.5)
  nav.pan = [0.22, -0.16]
  nav.target = [...nav.pan]
  nav.zoom = nav.targetZoom = 0.75
  nav.lift = nav.targetLift = 4
  nav.frameRoom(nav.zoom)
  nav.zoomBy(0.5)
  nav.step(0.016, true)
  assert.equal(nav.zoom, 1.25)
  assert.deepEqual(nav.pan, [0.22, -0.16])
  nav.zoomBy(-0.875)
  nav.step(0.016, true)
  assert.deepEqual(nav.pan, [0.11, -0.08])
  nav.zoomBy(0.375)
  nav.step(0.016, true)
  assert.deepEqual(nav.pan, [0.22, -0.16])
  assert.equal(nav.lift, 4)
  nav.zoomBy(-0.375)
  nav.step(0.016, true)
  nav.begin()
  nav.drag(-0.31, 0.3, 0.1)
  nav.end(false)
  nav.step(0.016, true)
  const dragged = [...nav.pan]
  nav.zoomBy(0.5)
  nav.step(0.016, true)
  assert.deepEqual(nav.pan, dragged)
  nav.zoomBy(-3)
  nav.step(0.016)
  assert.ok(Math.abs(nav.pan[0] / dragged[0] - nav.zoom / 0.875) < 1e-8)
  for (let i = 0; i < 160; ++i) nav.step(0.016)
  assert.deepEqual(nav.pan, [0, 0])
  assert.equal(nav.roomZoom, 0)
  assert.equal(nav.lift, 0)
  assert.equal(nav.returnFrom, null)
  nav.zoomBy(4)
  assert.equal(nav.targetZoom, 1)
})
