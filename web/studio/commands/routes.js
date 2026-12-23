import { routeWalkChoice } from '../../../shared/motion-picker.mjs'
import { routeLimits } from '../../../shared/character-route.mjs'
import { motionList } from '../../characters/index.js'
import * as ops from '../edit-ops.js'

// 경로: the path a character walks. Drawing one is the `route` mode: every
// floor click in the character's room adds a point to a preview, and only
// finishing it records an edit.

const withPoints = (base, added) => ({
  ...base,
  points: [...base.points, ...added.map((at) => ({ at }))],
})

export function routeCommands(ctx, library, characters) {
  const { change, edit, notify, stage, modes, state, draft } = ctx
  const find = (id) => ops.find(draft.recorded, 'characters', id)

  // The floor under the pointer as an offset from character `c`, or null
  // when it is not in the character's own room.
  function offsetAt(at, c, e) {
    const spot = ctx.floorAt(at, c, e)
    if (!spot || spot.room !== c.room) return null
    return [
      ops.round(spot.position[0] - c.position[0]),
      ops.round(spot.position[2] - c.position[2]),
    ]
  }
  const showDrawn = ({ id, base, added }, hover = []) =>
    draft.preview((d) =>
      ops.setRoute(d, id, withPoints(base, [...added, ...hover])),
    )

  function draw(id) {
    const c = find(id)
    if (!c) return
    const walk =
      c.route?.walk ??
      routeWalkChoice(
        library.value,
        characters.model(c)?.id,
        motionList(characters.motion(c).motion),
      )
    if (!walk)
      return ctx.fail(
        '이 모델에 맞는 걷기 동작이 없습니다. 자료실에 동작 파일을 먼저 올리세요.',
      )
    if (c.route?.points.length >= routeLimits.points.max)
      return notify(
        '지점은 ' + routeLimits.points.max + '개까지 둘 수 있습니다.',
      )
    state.set({ routePlay: false })
    modes.enter('route', {
      id,
      base: c.route ?? { points: [{ at: [0, 0] }], walk },
      added: [],
    })
  }
  modes.own('route', {
    hover(at, e) {
      const offset = offsetAt(at, find(modes.current.id), e)
      if (offset) showDrawn(modes.current, [offset])
    },
    press(at, e) {
      const { id, base, added } = modes.current
      const offset = offsetAt(at, find(id), e)
      if (!offset) return notify('캐릭터가 있는 방의 바닥을 누르세요.')
      const last = added.at(-1) ?? base.points.at(-1).at
      // The last point pressed again ends the route.
      if (Math.hypot(offset[0] - last[0], offset[1] - last[1]) < 0.01)
        return modes.finish()
      modes.update({ added: [...added, offset] })
      if (base.points.length + added.length + 1 >= routeLimits.points.max)
        return modes.finish()
      showDrawn(modes.current)
    },
    finish({ id, base, added }) {
      modes.leave()
      if (!added.length) return
      change((d) => ops.setRoute(d, id, withPoints(base, added)))
      notify('경로에 지점 ' + added.length + '개 추가', true)
    },
    leave: () => draft.settle(),
  })

  // A point being dragged along the floor, kept until it is dropped.
  let dragged = null
  return Object.freeze({
    draw,
    patch: (id, values, temporary) =>
      edit((d) => ops.patchRoute(d, id, values), temporary),
    remove(id) {
      state.set({ routePlay: false })
      change((d) => ops.setRoute(d, id, null))
      notify('경로를 지웠습니다.', true)
    },
    setStop: (id, index, stop) =>
      change((d) => ops.setRouteStop(d, id, index, stop)),
    patchStop: (id, index, values) =>
      change((d) => ops.patchRouteStop(d, id, index, values)),
    removePoint: (id, index) =>
      change((d) => ops.removeRoutePoint(d, id, index)),
    reorderPoint: (id, from, to) =>
      change((d) => ops.reorderRoutePoint(d, id, from, to)),
    dragPoint(id, index, at, e) {
      const offset = offsetAt(at, find(id), e)
      if (!offset) return
      dragged = { id, index, offset }
      draft.preview((d) => ops.moveRoutePoint(d, id, index, offset))
    },
    dropPoint() {
      const point = dragged
      dragged = null
      if (!point) return draft.settle()
      change((d) => ops.moveRoutePoint(d, point.id, point.index, point.offset))
    },
    forgetPoint() {
      dragged = null
    },
    /**
     * Routes planned for another world file, planner or model height are
     * planned again as one edit the operator can undo.
     */
    replan() {
      const count = stage.planRoutes(structuredClone(draft.recorded)).length
      if (!count) return
      // Recording an edit plans every route again.
      change(() => {})
      notify('경로 ' + count + '개를 지금 월드에 맞춰 다시 계산했습니다.', true)
    },
  })
}
