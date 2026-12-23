import test from 'node:test'
import assert from 'node:assert/strict'
import { studioRoomFocus } from '../web/studio-room-focus.js'
import { screenPolicy } from '../web/characters/policy.js'

test('scope is reversible, excludes neighboring and nested rooms, and follows edited parents', () => {
  const roof = {},
    other = { parent: roof },
    helper = {}
  const cast = { parent: roof },
    animal = { parent: cast },
    chair = { parent: other }
  const focus = studioRoomFocus(
    new Map([
      ['roof', roof],
      ['other', other],
    ]),
  )
  const base = { data: [helper, animal, chair], length: 3 }
  assert.equal(focus.candidates(base), base)
  assert.equal(focus.set('missing'), false)
  assert.equal(focus.set('roof'), true)
  assert.deepEqual(focus.candidates(base).data, [helper, animal])
  assert.equal(focus.candidates(base), focus.candidates(base))
  assert.equal(focus.shows(chair), false)
  cast.parent = other
  focus.invalidate()
  assert.deepEqual(focus.candidates(base).data, [helper])
  focus.set('other')
  assert.deepEqual(focus.candidates(base).data, base.data)
  focus.set(null)
  assert.equal(focus.candidates(base), base)
})

test("the room on screen is the policy's scope for characters", () => {
  const world = {
    onScreen: (_p, _r, room) => room === 'roof',
    pixelsPerMetre: () => 55,
  }
  const policy = screenPolicy(world)
  assert.equal(policy.shows(null, 1, 'roof'), true)
  assert.equal(policy.shows(null, 1, 'other'), false)
})
