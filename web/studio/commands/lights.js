import {
  editSource,
  resolvedSources,
  sourceValues,
} from '../../../shared/source-lights.mjs'
import { lightKinds, lightLimit } from '../../../shared/studio-lights.mjs'
import { aimShape } from '../light-aim.js'
import * as ops from '../edit-ops.js'

// 조명: lights added in the studio and the ones that came with the Blender
// file. A Blender light keeps its original values; the draft stores only the
// fields someone changed, so each can go back on its own.

/**
 * The Blender lights under names an operator can read. Their own are object
 * names of the file ('V10_Club_spot_0'), so they are numbered by kind. The
 * number is unique in the world, as the scene shows every light at once, and
 * runs on within a room. The file's name stays as `fileName` for whoever works
 * in Blender.
 */
export function nameSourceLights(catalog) {
  const rooms = [...new Set(catalog.map((l) => l.room))]
  const counts = {}
  const labels = new Map()
  for (const room of rooms)
    for (const l of catalog.filter((light) => light.room === room)) {
      const kind = '기본 ' + lightKinds[l.shape?.type ?? 'point'].label
      counts[kind] = (counts[kind] ?? 0) + 1
      labels.set(l, kind + ' ' + counts[kind])
    }
  return catalog.map((l) => ({ ...l, label: labels.get(l), fileName: l.label }))
}

/** `catalog`: the Blender lights, from nameSourceLights. */
export function lightCommands(ctx, catalog) {
  const { change, edit, select, notify, stage, modes, state } = ctx
  const sources = new Map(catalog.map((l) => [l.id, l]))
  const isSource = (id) => sources.has(id)
  const added = () => ctx.layout.lights ?? []
  const fromFile = () => resolvedSources(catalog, ctx.layout.sourceLights)
  const find = (id) =>
    added().find((l) => l.id === id) ?? fromFile().find((l) => l.id === id)

  function set(id, values, temporary) {
    const source = sources.get(id)
    edit(
      (d) => {
        if (source)
          return editSource(
            d,
            source,
            values?.shape ? { rotation: values.shape.rotation } : values,
          )
        // Shape fields arrive one at a time from a panel that may be a frame
        // old, so they merge into the draft's shape (width then height keeps
        // both).
        const light = ops.find(d, 'lights', id)
        Object.assign(
          light,
          values.shape
            ? { ...values, shape: { ...light.shape, ...values.shape } }
            : values,
        )
      },
      temporary,
      { lights: true },
    )
  }
  function add(type, room = ctx.targetRoom()) {
    if (added().length >= lightLimit)
      return notify('조명은 ' + lightLimit + '개까지 더할 수 있습니다.')
    const id = ctx.newId()
    const kind = lightKinds[type]
    const item =
      state.selection.type === 'item' &&
      ops.find(ctx.layout, 'items', state.selection.id)
    const [x, y, z] = item ? item.position : ctx.landing(room)
    const taken = new Set(added().map((l) => l.label))
    let n = 1
    while (taken.has(kind.label + ' ' + n)) n++
    change((d) =>
      (d.lights ??= []).push({
        id,
        room,
        label: kind.label + ' ' + n,
        position: [x, y + 3, z],
        energy: 500,
        color: '#ffffff',
        enabled: true,
        shape: kind.shape(),
      }),
    )
    select({ type: 'light', id }, { frame: true })
  }
  function moveToRoom(id, room) {
    set(id, { room, position: ctx.landing(room, find(id).position[1]) })
    stage.frame({ type: 'light', id })
  }
  function remove(id) {
    const { label } = find(id)
    change((d) => {
      d.lights = d.lights.filter((l) => l.id !== id)
    })
    notify(label + ' 삭제', true)
  }

  modes.own('light', {
    press(at) {
      const { id, does } = modes.current
      const light = find(id)
      const point = stage.surfacePoint(at, light.room)
      if (!point)
        return notify(
          (light.room ? ctx.roomName(light.room) : '방') +
            '의 바닥이나 물체를 누르세요.',
        )
      const shape = does === 'aim' && aimShape(light, point)
      if (does === 'aim' && !shape)
        return notify('조명과 떨어진 곳을 누르세요.')
      modes.leave()
      set(
        id,
        shape
          ? { shape }
          : {
              position: [
                ops.round(point[0]),
                light.position[1],
                ops.round(point[2]),
              ],
            },
      )
    },
  })

  return Object.freeze({
    catalog,
    limit: lightLimit,
    find,
    moveToRoom,
    isSource,
    /** Every light of `room`, or of the whole world with null. */
    inRoom: (room) => [
      ...added().filter((l) => l.room === room),
      ...fromFile().filter((l) => (l.room ?? null) === room),
    ],
    add,
    set,
    /** Whether the draft changed `field` of a Blender light (or anything). */
    changed(id, field) {
      const edited =
        isSource(id) && ctx.layout.sourceLights?.find((e) => e.id === id)
      return !!edited && (field === undefined || field in edited)
    },
    get changedSources() {
      return ctx.layout.sourceLights?.length ?? 0
    },
    /** Gives one field, or without `field` all, its Blender value back. */
    reset(id, field) {
      const source = sources.get(id)
      const original = field && sourceValues(source)[field]
      if (field && original === undefined) return
      change((d) => editSource(d, source, field ? { [field]: original } : null))
    },
    resetAll() {
      change((d) => {
        delete d.sourceLights
      })
      notify('Blender 조명을 모두 원본값으로 되돌렸습니다.', true)
    },
    /** The next click moves the light (`move`) or turns it there (`aim`). */
    pick: (id, does) => modes.enter('light', { id, does }),
    setTool(lightTool) {
      stage.cancelDrag()
      modes.leave()
      state.set({ lightTool })
    },
    verbs: (id) => (isSource(id) ? {} : { remove }),
  })
}
