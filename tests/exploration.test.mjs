import assert from 'node:assert/strict'
import test from 'node:test'
import {
  Navigation,
  viewHeight,
  easeCamera,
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

test('overview fits the whole frame above the deck in both orientations', () => {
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
  const camera = { orthoLeft: -4, orthoRight: 4, orthoTop: 6, orthoBottom: -10 }
  const move = (x, y) => pointPan([0.1, 0], 0.5, 10, camera, x, y)
  assert.deepEqual(move(0.5, 0.375), [0.1, 0])
  assert.deepEqual(move(0.75, 0.5), [0.1 + 0.2, -0.2])
  assert.deepEqual(move(1, 1), [0.5, -0.5])
})
