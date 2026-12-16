import assert from 'node:assert/strict'
import test from 'node:test'
import { Navigation, explorationPose } from '../web/exploration.js'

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
