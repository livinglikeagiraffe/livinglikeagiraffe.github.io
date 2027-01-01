import { emptyRecord } from '../../shared/story-record.mjs'
import { withWearColor } from '../../shared/wear-colors.mjs'
// Pure layout edits shared by the studio UI and node tests. Each function
// mutates the draft passed by EditHistory.change and never touches the scene.

import { retargetRoute, routeClips } from '../../shared/character-route.mjs'
import { dressWith } from '../../shared/wear-slots.mjs'

export const GRID = 0.25
export const ROTATE_STEP = 15

export const snap = (value, step = GRID) =>
  Math.round(Math.round(value / step) * step * 1000) / 1000
export const round = (value, digits = 3) =>
  Math.round(value * 10 ** digits) / 10 ** digits

export function normalize(q) {
  const length = Math.hypot(...q) || 1
  return q.map((v) => v / length)
}
function multiply([ax, ay, az, aw], [bx, by, bz, bw]) {
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ]
}
const yawQuaternion = (deg) => {
  const half = (deg * Math.PI) / 360
  return [0, Math.sin(half), 0, Math.cos(half)]
}
// Heading around the room's up axis, in degrees within (-180, 180].
export function yawOf([x, y, z, w]) {
  const deg =
    (Math.atan2(2 * (x * z + w * y), 1 - 2 * (x * x + y * y)) * 180) / Math.PI
  const r = round(deg, 2)
  return r <= -180 ? 180 : r
}
// Rotating around the room's up axis keeps any tilt the maker gave the model.
export function rotateBy(q, deg) {
  return normalize(multiply(yawQuaternion(deg), q))
}
export function withYaw(q, deg) {
  return rotateBy(q, deg - yawOf(q))
}

export const find = (layout, list, id) => layout[list]?.find((o) => o.id === id)
export const spotsOn = (layout, anchor) =>
  layout.spots.filter((s) => s.anchor === anchor)

export function duplicateItem(layout, id, newId, offset = [1, 0, 1]) {
  const source = find(layout, 'items', id)
  if (!source) return null
  const copy = {
    ...structuredClone(source),
    id: newId,
    label: copyLabel(layout, source.label),
    position: source.position.map((v, i) => round(v + offset[i])),
  }
  layout.items.splice(layout.items.indexOf(source) + 1, 0, copy)
  const clay = layout.overrides?.clay?.[id]
  if (clay) layout.overrides.clay[newId] = { ...clay }
  return copy
}
function copyLabel(layout, label) {
  const base = label.replace(/ \d+$/, '')
  const taken = new Set(layout.items.map((i) => i.label))
  for (let n = 2; ; n++) {
    const next = (base + ' ' + n).slice(0, 100)
    if (!taken.has(next)) return next
  }
}

export function addItem(
  layout,
  { id, kind, label, room, position = [0, 0, 0] },
) {
  const item = {
    id,
    room,
    kind,
    label: copyLabel(layout, label),
    position,
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
    color: 'original',
    finish: 'original',
  }
  layout.items.push(item)
  return item
}

// Removing furniture also removes the click areas attached to it, so the
// draft always stays publishable. Undo restores both in one step.
export function deleteItem(layout, id) {
  const removed = spotsOn(layout, id).length
  layout.items = layout.items.filter((i) => i.id !== id)
  layout.spots = layout.spots.filter((s) => s.anchor !== id)
  setClay(layout, id, null)
  return removed
}

// ---- Overrides ----
/** Sets an object's clay override, or removes it with `null`. */
export function setClay(layout, id, settings) {
  if (settings) {
    layout.overrides ??= {}
    layout.overrides.clay ??= {}
    layout.overrides.clay[id] = { ...settings }
    return
  }
  if (!layout.overrides?.clay) return
  delete layout.overrides.clay[id]
  if (!Object.keys(layout.overrides.clay).length) delete layout.overrides.clay
  if (!Object.keys(layout.overrides).length) delete layout.overrides
}
/** Sets a world default, or removes it with `undefined`. */
export function setDefault(layout, scope, key, value) {
  layout.defaults ??= {}
  layout.defaults[scope] ??= {}
  if (key === null) layout.defaults[scope] = value
  else if (value === undefined) delete layout.defaults[scope][key]
  else layout.defaults[scope][key] = value
  if (!layout.defaults[scope] || !Object.keys(layout.defaults[scope]).length)
    delete layout.defaults[scope]
  if (!Object.keys(layout.defaults).length) delete layout.defaults
}

// ---- Characters ----
/** The nearest place to `near` in `room` where no character stands. */
function freeSpot(layout, room, near = [0, 0, 0]) {
  const neighbours = (layout.characters ?? []).filter((c) => c.room === room)
  for (let slot = 0; ; slot++) {
    const column = slot % 7
    const x = (column % 2 ? 1 : -1) * Math.ceil(column / 2) * 2
    const position = [near[0] + x, near[1], near[2] + 2 * Math.floor(slot / 7)]
    if (
      !neighbours.some(
        (c) =>
          Math.hypot(c.position[0] - position[0], c.position[2] - position[2]) <
          1.5,
      )
    )
      return position
  }
}
/** Next free `name N` label, e.g. 리라지 점토 기린 2. */
function nextLabel(layout, name) {
  const taken = new Set((layout.characters ?? []).map((c) => c.label))
  let n = 1
  while (taken.has(name + ' ' + n)) n++
  return (name + ' ' + n).slice(0, 120)
}
export function addCharacter(
  layout,
  { id, room, model, name = '캐릭터', near },
) {
  const character = {
    id,
    room,
    label: nextLabel(layout, name),
    ...(model ? { model } : {}),
    position: freeSpot(layout, room, near),
    yaw: 0,
    scale: 1,
  }
  ;(layout.characters ??= []).push(character)
  return character
}
// Keep a compatible motion or playlist when changing rigs. A new biped walks
// by default, while an explicit still pose from the character or world wins.
export function selectCharacterModel(layout, character, model, library) {
  character.model = model
  const current =
    character.motion === undefined
      ? layout.defaults?.character?.motion
      : character.motion
  const suggested = library.models.find((m) => m.id === model)?.suggestedMotion
  if (current === undefined && suggested) character.motion = suggested
  if (current == null) return
  const clips = [current].flat()
  const compatible = clips.filter(
    (clip) =>
      library.motions.find((m) => m.id === clip.split('/')[0])?.matched[model],
  )
  if (compatible.length !== clips.length)
    character.motion =
      compatible.length > 1 ? compatible : (compatible[0] ?? suggested ?? null)
}

/** A copy beside the original with its own clay override, if any. */
export function duplicateCharacter(layout, id, next) {
  const source = find(layout, 'characters', id)
  const copy = structuredClone(source)
  copy.id = next
  copy.label = nextLabel(layout, source.label.replace(/ \d+$/, ''))
  copy.position = freeSpot(layout, source.room, source.position)
  layout.characters.push(copy)
  const clay = layout.overrides?.clay?.[id]
  if (clay) setClay(layout, next, clay)
  return copy
}
export function deleteCharacter(layout, id) {
  layout.characters = (layout.characters ?? []).filter((c) => c.id !== id)
  if (!layout.characters.length) delete layout.characters
  setClay(layout, id, null)
}
/** Switches a wearable of a character's model on or off. */
export function setWear(layout, id, wear, on) {
  const c = find(layout, 'characters', id)
  if (!c) return
  const list = (c.wear ?? []).filter((w) => w !== wear)
  if (on) list.push(wear)
  if (list.length) c.wear = list
  else delete c.wear
}
/**
 * Puts wearable `wear` on character `id`, taking off what it clashes with
 * (see shared/wear-slots.mjs). `wearables` is the model's library list.
 * Returns the IDs taken off.
 */
export function wearItem(layout, id, wear, wearables) {
  const c = find(layout, 'characters', id)
  if (!c) return []
  const next = dressWith(c.wear ?? [], wear, wearables)
  c.wear = next.wear
  return next.removed
}
// Sets `record[key]`, or removes it when `value` is null; an emptied record
// leaves its owner. Looks keep only what differs from the model.
function setIn(owner, field, key, value) {
  const record = { ...owner[field] }
  if (value === null) delete record[key]
  else record[key] = value
  if (Object.keys(record).length) owner[field] = record
  else delete owner[field]
}
/** A body proportion of a character; null (or 100%) follows the model. */
export function setProportion(layout, id, key, value) {
  const c = find(layout, 'characters', id)
  if (c) setIn(c, 'proportions', key, value === 1 ? null : value)
}
/** The colour of a wearable; null shows the model's own colour. */
export function setWearColor(layout, id, wear, color, part = 'main') {
  const c = find(layout, 'characters', id)
  if (c) setIn(c, 'colors', wear, withWearColor(c.colors?.[wear], part, color))
}
/** One fit value of a wearable; null (or 0) is the model's own cut. */
export function setWearFit(layout, id, wear, key, value) {
  const c = find(layout, 'characters', id)
  if (!c) return
  const fit = { ...c.fit?.[wear] }
  if (value === null || value === 0) delete fit[key]
  else fit[key] = value
  setIn(c, 'fit', wear, Object.keys(fit).length ? fit : null)
}

/** Clears a character's own value so it follows the world default again. */
export function inheritCharacter(layout, id, key) {
  const c = find(layout, 'characters', id)
  if (c) delete c[key]
}

// ---- Routes ----
// A route's points are offsets from the character, the first one [0, 0].
const rebase = (c, by) => {
  c.position = [
    clampPosition(round(c.position[0] + by[0])),
    c.position[1],
    clampPosition(round(c.position[2] + by[1])),
  ]
  c.route.points = c.route.points.map((p, i) => ({
    ...p,
    at: i ? [round(p.at[0] - by[0]), round(p.at[1] - by[1])] : [0, 0],
  }))
}
// A route's `path` is worked out from the room by refreshRoutePaths
// (shared/route-terrain.mjs) and nothing else writes it.
/** Gives a character a route; null or fewer than two points removes it. */
export function setRoute(layout, id, route) {
  const c = find(layout, 'characters', id)
  if (!c) return
  if (!route || route.points.length < 2) return void delete c.route
  const { path, ...given } = route
  c.route = {
    ...given,
    points: given.points.map((p, i) => (i ? p : { ...p, at: [0, 0] })),
  }
}
/** Changes fields of a route; an undefined value removes the field. */
export function patchRoute(layout, id, values) {
  if ('path' in values)
    throw Error('경로 계산은 편집 명령으로 바꿀 수 없습니다.')
  const route = find(layout, 'characters', id)?.route
  if (!route) return
  for (const [key, value] of Object.entries(values))
    if (value === undefined) delete route[key]
    else route[key] = value
}
/** Moves a route point to offset `at`; the first one takes the character. */
export function moveRoutePoint(layout, id, index, at) {
  const c = find(layout, 'characters', id)
  const p = c?.route?.points[index]
  if (!p) return
  if (index === 0) rebase(c, at)
  else p.at = at.map((v) => round(v))
}
/**
 * Walks a route point at another place in the order. Points keep their floor
 * spot and what they do; a new first point takes the character.
 */
export function reorderRoutePoint(layout, id, from, to) {
  const c = find(layout, 'characters', id)
  const points = c?.route?.points
  if (!points?.[from] || !points[to] || from === to) return
  points.splice(to, 0, ...points.splice(from, 1))
  if (points[0].at.some((v) => v !== 0)) rebase(c, points[0].at)
}
/** Removes a route point; a route left with one point goes with it. */
export function removeRoutePoint(layout, id, index) {
  const c = find(layout, 'characters', id)
  if (!c?.route?.points[index]) return
  if (c.route.points.length <= 2) return void delete c.route
  c.route.points = c.route.points.filter((_, i) => i !== index)
  if (index === 0) rebase(c, c.route.points[0].at)
}
/**
 * Changes fields of a point's stop; an undefined value removes the field and
 * a stop left without a motion drops its repeat. Merging into the draft (not
 * the panel's copy) keeps two quick edits, such as repeat then wait.
 */
export function patchRouteStop(layout, id, index, values) {
  const stop = find(layout, 'characters', id)?.route?.points[index]?.stop
  if (!stop) return
  for (const [key, value] of Object.entries(values))
    if (value === undefined) delete stop[key]
    else stop[key] = value
  if (stop.motion == null) delete stop.repeat
}
/** Makes a route point a stop with these values, or a passed point (null). */
export function setRouteStop(layout, id, index, stop) {
  const c = find(layout, 'characters', id)
  const p = c?.route?.points[index]
  if (!p) return
  if (stop) p.stop = stop
  else delete p.stop
}

/**
 * Points motions of file `from` at file `to` where the new file has the same
 * clip, after a model's file was replaced. Returns how many changed.
 */
export function moveMotionFile(layout, from, to, clips) {
  let moved = 0
  const swap = (motion) => {
    if (typeof motion !== 'string' || !motion.startsWith(from + '/'))
      return motion
    const clip = motion.slice(from.length + 1)
    if (!clips.includes(clip)) return motion
    moved++
    return to + '/' + clip
  }
  for (const owner of [
    layout.defaults?.character,
    ...(layout.characters ?? []),
  ])
    if (owner?.motion != null)
      owner.motion = Array.isArray(owner.motion)
        ? owner.motion.map(swap)
        : swap(owner.motion)
  for (const c of layout.characters ?? [])
    if (c.route) {
      const has = (next) => clips.includes(next.slice(to.length + 1))
      const before = routeClips(c.route)
      c.route = retargetRoute(c.route, from, to, has)
      moved += routeClips(c.route).filter((x, i) => x !== before[i]).length
    }
  return moved
}

export function deleteSpot(layout, id) {
  layout.spots = layout.spots.filter((s) => s.id !== id)
}

export function deletePage(layout, id) {
  for (const tour of layout.roomTours ?? [])
    if (tour.page === id) delete tour.page
  const linked = layout.spots.filter(
    (s) => s.action.type === 'page' && s.action.page === id,
  ).length
  layout.pages = layout.pages.filter((p) => p.id !== id)
  layout.spots = layout.spots.filter(
    (s) => !(s.action.type === 'page' && s.action.page === id),
  )
  // Characters stay; only their link goes.
  for (const c of layout.characters ?? []) if (c.page === id) delete c.page
  return linked
}

// A click area always starts linked to a page; the caller creates one first
// when the draft has none.
export function addSpot(layout, { id, anchor, page, position }) {
  const spot = {
    id,
    anchor,
    label: page.title,
    position,
    size: [2, 2, 2],
    action: { type: 'page', page: page.id },
  }
  layout.spots.push(spot)
  return spot
}

export function addPage(layout, { id, title = '새 행사' }) {
  const page = {
    id,
    title,
    summary: '',
    body: '',
    url: '',
    article: { record: emptyRecord() },
  }
  layout.pages.push(page)
  return page
}

/** Moves furniture to `position` of another room as it is. */
export function moveToRoom(layout, id, room, position) {
  const item = find(layout, 'items', id)
  if (!item || item.room === room) return
  item.room = room
  item.position = position
}

export const clampScale = (v) => Math.min(100, Math.max(0.01, round(v)))
/** What each surface of furniture is called. */
export const finishNames = Object.freeze({
  original: '원본',
  matte: '무광',
  gloss: '유광',
})

export const clampPosition = (v) => Math.min(10000, Math.max(-10000, round(v)))
/** The same heading within [-180, 180). */
export const wrapAngle = (deg) => ((((deg + 180) % 360) + 360) % 360) - 180
/** Moves a placed row `step` metres along a room axis. */
export function nudge(row, axis, step) {
  row.position = row.position.map((v, n) => clampPosition(v + axis[n] * step))
}

/** Up, for `nudge`. */
export const UP = Object.freeze([0, 1, 0])

// These mirror the server's zod rules so the inspector can explain a rejected
// value before it reaches the draft.
export function labelError(value) {
  const text = String(value).trim()
  if (!text) return '이름을 입력하세요.'
  if (text.length > 100) return '100자 이내로 입력하세요.'
  return null
}
export function urlError(value, { optional = false } = {}) {
  if (optional && value === '') return null
  try {
    const url = new URL(value)
    if (!/^https?:$/.test(url.protocol) || value.length > 2048) throw Error()
    return null
  } catch {
    return 'http:// 또는 https://로 시작하는 주소를 입력하세요.'
  }
}
