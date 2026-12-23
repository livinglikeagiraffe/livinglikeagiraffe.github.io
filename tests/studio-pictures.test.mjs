import test from 'node:test'
import assert from 'node:assert/strict'
import { mainPart } from '../web/studio/main-part.js'

const side = 96
function picture(...boxes) {
  const bytes = new Uint8Array(side * side * 4)
  for (const [x0, y0, x1, y1] of boxes)
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) bytes[4 * (y * side + x) + 3] = 255
  return bytes
}

test('a picture of things far apart closes in on the biggest one', () => {
  const part = mainPart(picture([4, 60, 10, 68], [76, 20, 88, 32]), side, side)
  assert.ok(Math.abs(part.x - 82 / side) < 0.05)
  assert.ok(Math.abs(part.y - 26 / side) < 0.05)
  assert.ok(part.half * side > 6 && part.half * side < 16)
})

test('one thing, or parts that stand together, keep the whole picture', () => {
  assert.equal(mainPart(picture([20, 20, 76, 70]), side, side), null)
  assert.equal(
    mainPart(picture([10, 10, 14, 90], [18, 10, 22, 90]), side, side),
    null,
  )
  assert.equal(
    mainPart(picture([8, 8, 84, 60], [90, 88, 94, 92]), side, side),
    null,
  )
  assert.equal(mainPart(picture(), side, side), null)
})
