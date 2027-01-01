import { mat4 } from 'gl-matrix'
import { stories, tourRooms } from './room-stories.mjs'

function conflict(message) {
  throw Object.assign(Error(message), { status: 409 })
}

// This file uses the same right-handed Y-up, room-local coordinates as Studio.
// Keep a single direction and magnification in the existing visitor controls.
// The wide camera describes the overview, not an extra stop in the tour.
function overview({ position, forward, up, width, aspect, shiftX, shiftY }) {
  const [x, y, z] = forward
  if (!(y < -0.2 && y > -0.98 && position[1] > 0))
    conflict('전체 공간을 바라보는 시점을 확인해 주세요.')
  const distance = -position[1] / y
  const right = [
    y * up[2] - z * up[1],
    z * up[0] - x * up[2],
    x * up[1] - y * up[0],
  ]
  const center = position.map(
    (p, i) =>
      p +
      distance * forward[i] +
      width * ((shiftX ?? 0) * right[i] + (shiftY ?? 0) * up[i]),
  )
  return {
    direction: forward.map((n) => -n),
    exploration: [...center, width, distance, width, width / aspect],
  }
}

// Keep an editor's explicit changes on the matching node. Unedited furniture
// follows the new model, whose pivots and local orientations may have changed.
function placements(items, catalog, incoming, roomOf, warnings) {
  const originals = new Map(catalog.items.map((i) => [i.id, i]))
  const missing = []
  const changes = []
  for (const item of items) {
    const { id, room } = item
    const base = originals.get(id)
    originals.delete(id)
    if (!Object.hasOwn(incoming, id)) {
      missing.push(item.label)
      continue
    }
    if (!base || incoming[id].room !== roomOf(base.room))
      conflict(
        `‘${item.label}’의 방이나 가구가 겹칩니다. 제작자에게 같은 가구인지 확인해 주세요.`,
      )
    const change = {}
    if (incoming[id].room !== room) {
      change.room = room
      change.position = item.position
    }
    for (const key of ['position', 'rotation', 'scale']) {
      const near = (sign) =>
        item[key].every((v, i) => Math.abs(v - sign * base[key][i]) < 0.00002)
      if (!near(1) && !(key === 'rotation' && near(-1))) change[key] = item[key]
    }
    for (const key of ['color', 'finish'])
      if (item[key] && item[key] !== 'original') change[key] = item[key]
    if (Object.keys(change).length) changes.push({ id, ...change })
  }
  // A removed item does not reappear just because the file contains it.
  for (const id of originals.keys())
    if (Object.hasOwn(incoming, id)) changes.push({ id, hidden: true })
  if (missing.length)
    warnings.push(
      `새 모델과 짝을 찾지 못한 가구가 ${missing.length}개 있습니다(${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ' 등' : ''}). 새 배치를 사용하고, 누르면 글이 열리는 자리는 기존 방 안에 유지합니다.`,
    )
  if (changes.length)
    warnings.push(
      `기존에 바꾼 가구 ${changes.length}개를 반영했습니다. 두 화면에서 위치와 모양을 확인해 주세요.`,
    )
  return changes
}

/** A projection of a publication. The advanced draft and the original layout
 * remain untouched, including when a second web model is reviewed. */
export function webScene(current, checked, catalog, previousRooms) {
  const warnings = []
  const incoming = new Map(checked.rooms.map((r) => [r.id, r]))
  const inherited = new Map()
  const aliases = new Map()
  for (const room of current.rooms) {
    const id =
      room.id === 'vintage' && !incoming.has('vintage') ? 'shop' : room.id
    if (!incoming.has(id))
      conflict(
        `‘${room.label}’ 방이 빠졌습니다. 제작자에게 모든 방이 담긴 파일을 요청해 주세요.`,
      )
    if (inherited.has(id))
      conflict(
        `‘${room.label}’ 방이 다른 방과 겹칩니다. 제작자에게 방 연결을 확인해 주세요.`,
      )
    inherited.set(id, room)
    aliases.set(room.id, id)
  }
  const roomOf = (id) =>
    aliases.get(id) ??
    conflict(
      '이전 방의 연결을 찾지 못했습니다. 공개된 방과 글을 확인해 주세요.',
    )
  // The original catalog owns the layout. The visible web publication
  // independently owns the preceding room names and order.
  const previous = previousRooms
    ? new Map(previousRooms.map((room) => [room.id, room]))
    : inherited
  for (const [id, room] of previous)
    if (!incoming.has(id))
      conflict(
        `현재 공개한 ‘${room.label}’ 방이 빠졌습니다. 제작자에게 확인해 주세요.`,
      )
  // A reintroduced vintage room must not silently take back links that
  // an operator already transferred to shop in an earlier publication.
  if (
    aliases.has('vintage') &&
    incoming.has('vintage') &&
    previous.has('shop') &&
    !previous.has('vintage')
  )
    conflict(
      '이전에 연결한 숍과 빈티지 숍이 함께 있습니다. 제작자에게 방 연결을 확인해 주세요.',
    )
  const layout = structuredClone(current.layout)
  for (const character of layout.characters ?? [])
    if (incoming.has(character.id))
      conflict(
        `‘${character.label}’ 캐릭터와 새 방의 이름이 겹칩니다. 제작자에게 확인해 주세요.`,
      )
  const itemRooms = new Map()
  for (const item of layout.items) {
    if (incoming.has(item.id))
      conflict(
        `‘${item.label}’ 가구와 새 방의 이름이 겹칩니다. 제작자에게 확인해 주세요.`,
      )
    item.room = roomOf(item.room)
    itemRooms.set(item.id, item.room)
  }
  for (const spot of layout.spots)
    if (!itemRooms.has(spot.anchor)) spot.anchor = roomOf(spot.anchor)
  // A web-only card survives later ZIPs without becoming a scene room.
  for (const card of layout.roomTours ?? [])
    if (!incoming.has(card.room) || aliases.has(card.room))
      card.room = roomOf(card.room)
  for (const row of [
    ...(layout.characters ?? []),
    ...(layout.lights ?? []),
  ])
    row.room = roomOf(row.room)
  for (const page of layout.pages) if (page.room) page.room = roomOf(page.room)
  const clay = layout.overrides?.clay
  if (aliases.get('vintage') === 'shop' && clay?.vintage) {
    clay.shop = clay.vintage
    delete clay.vintage
  }

  // Preserve stable ordering even where two cards have the same sort key.
  const added = checked.rooms.filter((r) => !inherited.has(r.id))
  const rooms = [...new Set([...previous.keys(), ...incoming.keys()])].map(
    (id) => {
      const old = inherited.get(id)
      const { name, matrix } = incoming.get(id)
      return {
        id,
        label: old?.id === id ? old.label : name,
        position: mat4.getTranslation([], matrix),
        rotation: mat4.getRotation([], matrix),
        scale: mat4.getScaling([], matrix),
      }
    },
  )
  const moved = rooms.filter(({ id, position }) =>
    previous
      .get(id)
      ?.position?.some((n, i) => Math.abs(n - position[i]) > 0.001),
  )
  if (moved.length)
    warnings.push(
      `위치가 바뀐 방이 있습니다(${moved.map((r) => r.label).join(', ')}). 방 안의 배치와 글이 열리는 자리를 확인해 주세요.`,
    )
  if (added.length) {
    const tours = (layout.roomTours ??= [])
    const order = Math.max(100, ...tours.map((r) => r.order ?? 100))
    for (const room of added)
      if (!tours.some((c) => c.room === room.id))
        tours.push({ room: room.id, order })
  }
  const view = overview(checked.cameras['00_World'])
  if (checked.baked) {
    view.placements = []
    const origins = new Map(rooms.map((r) => [r.id, r.position]))
    const anchors = new Set(layout.spots.map((s) => s.anchor))
    let missing = 0
    for (const item of layout.items) {
      if (!anchors.has(item.id)) continue
      const point =
        Object.hasOwn(checked.items, item.id) && checked.items[item.id]
      if (!point || point.room !== item.room) {
        missing++
        continue
      }
      item.position = point.position.map(
        (p, i) => p - origins.get(item.room)[i],
      )
    }
    warnings.push(
      '가구와 조명은 원본에 담긴 모습으로 고정됩니다. 글이 열리는 위치를 확인해 주세요.',
    )
    if (missing)
      warnings.push(
        '이름이나 방이 달라진 가구 ' +
          missing +
          '개의 글은 기존 위치에 유지합니다.',
      )
  } else
    view.placements = placements(
      layout.items,
      catalog,
      checked.items,
      roomOf,
      warnings,
    )
  if (layout.characters?.length)
    warnings.push(
      `캐릭터 ${layout.characters.length}마리의 자리와 경로를 그대로 옮깁니다. 새 바닥과 가구에 겹치지 않는지 확인해 주세요.`,
    )
  if (layout.lights?.length || layout.sourceLights?.length)
    warnings.push(
      '웹 모델은 자체 조명을 사용합니다. 이전에 조정한 조명은 원본에 남습니다.',
    )
  return {
    layout,
    rooms,
    view,
    render: 'visitor',
    webModel: true,
    report: {
      rooms: storyRoomReport(rooms, layout, previous),
      warnings,
      ...(checked.baked && { baked: true }),
      cameraCount: checked.baked ? 1 : Object.keys(checked.cameras).length - 1,
    },
  }
}

export function storyRoomReport(rooms, layout, previous) {
  const itemRooms = new Map(layout.items.map((i) => [i.id, i.room]))
  const pages = stories(layout)
  const titles = new Map(pages.map((page) => [page.id, page.title]))
  const links = new Map(rooms.map((r) => [r.id, new Set()]))
  function link(room, page) {
    if (!page) return
    if (!titles.has(page))
      conflict('연결된 행사 글을 찾지 못했습니다. 공개된 글을 확인해 주세요.')
    links.get(room).add(page)
  }
  for (const row of [...(layout.roomTours ?? []), ...(layout.characters ?? [])])
    link(row.room, row.page)
  for (const spot of layout.spots)
    link(itemRooms.get(spot.anchor) ?? spot.anchor, spot.action.page)
  return tourRooms({ rooms, layout }, pages).map((room) => {
    for (const page of room.pages) link(room.id, page.id)
    const old = previous.get(room.id)
    return {
      id: room.id,
      name: room.label,
      from: old?.label ?? null,
      stories: [...links.get(room.id)].map((id) => titles.get(id)),
      renamed: !!old && (old.id !== room.id || old.label !== room.label),
    }
  })
}
