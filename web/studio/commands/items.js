import * as ops from '../edit-ops.js'

// 가구: furniture placed in rooms. A finished canvas drag arrives as `place`.

export function itemCommands(ctx) {
  const { change, patch, select, notify, stage } = ctx
  const find = (id) => ops.find(ctx.layout, 'items', id)
  const kindName = (kind) =>
    ctx.kinds.find((k) => k.kind === kind)?.label || kind

  function add(kind, room = ctx.targetRoom()) {
    const id = ctx.newId()
    const label = kindName(kind)
    change((d) =>
      ops.addItem(d, { id, kind, label, room, position: ctx.landing(room) }),
    )
    select({ type: 'item', id }, { frame: true })
    notify(ctx.roomName(room) + '에 ' + label + ' 추가')
  }
  function duplicate(id) {
    const copy = ctx.newId()
    change((d) => ops.duplicateItem(d, id, copy))
    select({ type: 'item', id: copy })
    notify('복제했습니다. 끌어서 원하는 곳에 놓으세요.')
  }
  function remove(id) {
    const { label } = find(id)
    const spots = change((d) => ops.deleteItem(d, id))
    notify(
      label + ' 삭제' + (spots ? ' · 클릭 영역 ' + spots + '개도 함께' : ''),
      true,
    )
  }
  const rotate = (id, deg) =>
    change((d) => {
      const item = ops.find(d, 'items', id)
      item.rotation = ops.rotateBy(item.rotation, deg)
    })
  function nudge(id, key, step) {
    const axis = stage.screenAxis(find(id).room, key)
    if (axis) change((d) => ops.nudge(ops.find(d, 'items', id), axis, step))
  }
  const raise = (id, step) =>
    change((d) => ops.nudge(ops.find(d, 'items', id), ops.UP, step))
  return Object.freeze({
    kindName,
    lift: ctx.lift,
    add,
    patch: (id, values, temporary) => patch('items', id, values, temporary),
    /** Colours and finishes the server accepts for a kind of furniture. */
    options: (kind) =>
      ctx.draft.saved.options?.[kind] ?? {
        colors: ['*'],
        finishes: ['original', 'matte', 'gloss'],
      },
    moveToRoom(id, room) {
      change((d) =>
        ops.moveToRoom(d, id, room, ctx.landing(room, ctx.lift(find(id)))),
      )
      stage.frame({ type: 'item', id })
    },
    /** Keeps where a drag left the furniture, or a copy of it. */
    place(id, values, { copy } = {}) {
      const moved = values.room && values.room !== find(id).room
      if (copy) {
        const next = ctx.newId()
        change((d) =>
          Object.assign(ops.duplicateItem(d, id, next, [0, 0, 0]), values),
        )
        select({ type: 'item', id: next })
        notify('복제해서 놓았습니다.')
      } else patch('items', id, values)
      if (moved) ctx.movedTo(values.room)
    },
    verbs: () => ({ duplicate, remove, rotate, nudge, raise }),
  })
}
