import { characterModel, characterMotion } from '../../characters/index.js'
import * as ops from '../edit-ops.js'

// 캐릭터: placed characters, their look and outfit, and the two modes that
// belong to them — `create` (alone on the stage) and `place` (following the
// pointer until a floor click).

const leavesFloor =
  '경로가 방 바닥을 벗어나 옮기지 않았습니다. 지점을 먼저 옮기세요.'

export function characterCommands(ctx, library) {
  const { change, edit, patch, select, notify, stage, modes, state } = ctx
  const find = (id) => ops.find(ctx.layout, 'characters', id)
  const sel = (id) => ({ type: 'character', id })
  const fits = (c, room, position) =>
    !c.route || stage.routeFits(c.route, room, position)

  /**
   * Adds a character of `model` on a free spot of `room` and opens 캐릭터
   * 편집 for it: its look comes first, then it is placed.
   */
  function add(model = library.fallback, room = ctx.targetRoom()) {
    const id = ctx.newId()
    const info = library.model(model)
    change((d) => {
      const added = ops.addCharacter(d, {
        id,
        room,
        model: model ?? undefined,
        name: info?.name ?? '캐릭터',
        near: ctx.landing(room),
      })
      if (info) ops.selectCharacterModel(d, added, model, library.value)
    })
    select(sel(id), { frame: true })
    state.set({ editorTab: 'look' })
    modes.enter('create', { id, fresh: true })
  }
  function duplicate(id) {
    const copy = ctx.newId()
    change((d) => ops.duplicateCharacter(d, id, copy))
    select(sel(copy))
    notify('복제했습니다. 끌어서 원하는 곳에 놓으세요.')
  }
  function remove(id) {
    const { label } = find(id)
    change((d) => ops.deleteCharacter(d, id))
    notify(label + ' 삭제', true)
  }
  const rotate = (id, deg) =>
    patch('characters', id, { yaw: ops.wrapAngle(find(id).yaw + deg) })
  function nudge(id, key, step) {
    const axis = stage.screenAxis(find(id).room, key)
    if (axis) shift(id, axis, step)
  }
  const raise = (id, step) => shift(id, ops.UP, step)
  function shift(id, axis, step) {
    const moved = { position: find(id).position }
    ops.nudge(moved, axis, step)
    place(id, moved)
  }
  /** Where `c` stands once it is in `room`. */
  const standing = (c, room) =>
    room === c.room ? c.position : ctx.landing(room, ctx.lift(c))
  /** Opens 캐릭터 편집 for a placed character, on tab `tab`. */
  function openEditor(id, tab = 'look') {
    select(sel(id))
    state.set({ editorTab: tab })
    modes.enter('create', { id, fresh: false })
  }
  function startPlacing(id) {
    select(sel(id))
    modes.enter('place', { id })
  }
  /**
   * The one way to move a character: a drag, a click, an arrow key and the
   * inspector all end here, so its route never leaves the floor.
   */
  function place(id, values) {
    const c = find(id)
    const { room = c.room } = values
    const position = values.position ?? standing(c, room)
    if (!fits(c, room, position)) {
      ctx.draft.settle()
      stage.show(ctx.layout)
      state.refresh()
      notify(leavesFloor)
      return
    }
    patch('characters', id, { room, position })
    if (room !== c.room) ctx.movedTo(room)
  }

  modes.own('create', {
    finish({ id, fresh }) {
      modes.leave()
      if (!fresh) return
      select(sel(id), { frame: true })
      modes.enter('place', { id })
    },
    cancel({ id, fresh }) {
      modes.leave()
      if (!fresh) return
      change((d) => ops.deleteCharacter(d, id))
      notify('만들던 캐릭터를 지웠습니다.', true)
    },
  })
  modes.own('place', {
    hover(at, e) {
      const { id } = modes.current
      const spot = ctx.floorAt(at, find(id), e)
      if (spot) stage.hold(id, spot.room, spot.position)
    },
    press(at, e) {
      const { id } = modes.current
      const spot = ctx.floorAt(at, find(id), e)
      if (!spot) return notify('방의 바닥을 누르세요.')
      if (!fits(find(id), spot.room, spot.position)) return notify(leavesFloor)
      modes.leave()
      place(id, spot)
    },
    // A character the pointer carried goes back to where the draft has it.
    leave: () => stage.show(ctx.layout),
  })

  const model = (c) => characterModel(library.value, c)
  return Object.freeze({
    lift: ctx.lift,
    add,
    place,
    openEditor,
    startPlacing,
    patch: (id, values, temporary) =>
      patch('characters', id, values, temporary),
    /** The library entry of the model `c` uses, or undefined. */
    model: (c) => library.model(model(c)),
    /** The motion `c` plays where it stands, world defaults included. */
    motion: (c) => characterMotion(ctx.layout, c),
    setModel: (id, next) =>
      change((d) =>
        ops.selectCharacterModel(
          d,
          ops.find(d, 'characters', id),
          next,
          library.value,
        ),
      ),
    /** Lets `key` follow the world default again. */
    inherit: (id, key) => change((d) => ops.inheritCharacter(d, id, key)),
    setProportion: (id, key, value, temporary) =>
      edit((d) => ops.setProportion(d, id, key, value), temporary),
    resetProportions: (id) =>
      change((d) => delete ops.find(d, 'characters', id).proportions),
    /**
     * Puts a garment on; what it clashes with comes off in the same edit, so
     * one undo restores the outfit (see wear-slots.mjs).
     */
    wear(id, wear) {
      const wearables = library.model(model(find(id)))?.wearables ?? []
      const removed = change((d) => ops.wearItem(d, id, wear, wearables))
      const label = (w) => wearables.find((x) => x.id === w)?.label ?? w
      if (removed.length)
        notify(
          label(wear) + ' 착용 · ' + removed.map(label).join(', ') + ' 벗음',
          true,
        )
    },
    takeOff: (id, wears) =>
      wears.length &&
      change((d) => {
        for (const wear of wears) ops.setWear(d, id, wear, false)
      }),
    setWearColor: (id, wear, part, color, temporary) =>
      edit((d) => ops.setWearColor(d, id, wear, color, part), temporary),
    setWearFit: (id, wear, key, value, temporary) =>
      edit((d) => ops.setWearFit(d, id, wear, key, value), temporary),
    /**
     * Lets motions be tried on character `id` before one is chosen. Nothing
     * played here reaches the draft.
     */
    audition(id, host) {
      const source = find(id)
      const session = source && stage.audition(id, host)
      if (!session) return null
      return Object.freeze({
        room: source.room,
        play(motion) {
          const next = structuredClone(ctx.draft.recorded)
          const c = ops.find(next, 'characters', id)
          if (!c) return
          Object.assign(c, { motion, speed: 1 })
          delete c.route
          session.play(next)
        },
        close() {
          session.close()
          stage.show(ctx.layout)
        },
      })
    },
    verbs: () => ({ duplicate, remove, rotate, nudge, raise }),
  })
}
