import { detailLevels } from '../../shared/character-levels.mjs'

// What a scene spends on its characters. The numbers that bound that work
// live in this file only, and nothing here knows what a motion or a route
// contains.
//
// A policy is { shows(place, reach), idleCheck, level(size, now), buildSlice }.
// `shows` says whether a character standing at world point `place`, reaching
// `reach` metres from it, is on screen: only those get a pose. `idleCheck` is
// how many milliseconds may pass, while the scene sleeps, between two looks
// at where the walkers are. `level(size, now)` is the reduced level (0 is the
// original) of a character drawn at `size` times its model, given the level
// in use now. `buildSlice` is how many milliseconds of a frame may go into
// building what characters wear.

// Looks per second at walkers that might enter a sleeping scene.
const IDLE_CHECKS_PER_SECOND = 4

// A level is drawn while its surface strays less than this from the original.
const ERROR_PIXELS = 0.3
// A level is kept this far past its boundary, so zooming across one does
// not flicker between two levels.
const LEVEL_HOLD = 0.1
const BUILD_SLICE_MS = 4
const LOAD_SURVEY_MS = 100
const NEARBY_REACH = 2.5

const coarsestFirst = [...detailLevels].sort((a, b) => b.level - a.level)

/**
 * The coarsest reduced level whose error stays invisible at `pixels` per
 * metre of the model, given the level in use `now`: it changes only once the
 * zoom is 10% past the boundary it crosses.
 */
export function levelFor(pixels, now) {
  const at = (hold) =>
    coarsestFirst.find(({ error }) => error * pixels <= ERROR_PIXELS * hold)
      ?.level ?? 0
  // Coarser only when clearly below a boundary, finer only when clearly
  // above one.
  const coarser = at(1 - LEVEL_HOLD)
  const finer = at(1 + LEVEL_HOLD)
  if (now === undefined) return at(1)
  return now < coarser ? coarser : now > finer ? finer : now
}

/**
 * Characters on screen move, on every device and however many there are.
 * A character's own height is the margin around the screen, so one that
 * walks in is already moving when its first limb shows. Each is drawn at the
 * reduced level its size on screen allows. `stream` puts off reading the
 * models of characters far from the screen.
 */
export function screenPolicy(world, { stream = false } = {}) {
  return Object.freeze({
    shows: (place, reach, roomNode) => world.onScreen(place, reach, roomNode),
    idleCheck: 1000 / IDLE_CHECKS_PER_SECOND,
    buildSlice: BUILD_SLICE_MS,
    loadSurvey: stream ? LOAD_SURVEY_MS : null,
    loadPriority({ place, height, room, walking, selected }) {
      if (selected) return 'immediate'
      if (!stream || world.onScreen(place, height, room)) return 'visible'
      // A walker can enter view from elsewhere. Its complete route is needed
      // to preserve stride and phase even if its starting point is off screen.
      if (walking || world.onScreen(place, Math.max(NEARBY_REACH, height * 2), room))
        return 'nearby'
      return null
    },
    level: (size, now) => levelFor(world.pixelsPerMetre() * size, now),
  })
}
