import { originalOf } from '../room-stories.js'

// Every kind of thing the studio edits is declared once in this registry: how
// to find it, what to call it, which icon it has, which scope it belongs to and
// which area of the studio edits it. The lists, breadcrumbs, selection checks
// and inspectors all read this table, so a new kind of object is one more entry
// here plus its inspector and commands — no `if` chains through the studio.
//
// Scopes nest: 월드 › 방 › 가구 › 클릭 영역. A value set on a wider scope is
// the default for everything inside it; PropertyRow's `override` marks a value
// that replaces it and offers a reset.

export const WORLD = Object.freeze({ type: 'world', id: 'world' })

const lightIcon = (light) =>
  ({ spot: 'light-spot', area: 'light-area' })[light?.shape?.type] || 'light'

export const entityTypes = Object.freeze({
  world: {
    area: 'scene',
    noun: '월드',
    icon: () => 'world',
    find: () => WORLD,
    name: () => '월드',
    parent: () => null,
  },
  room: {
    area: 'scene',
    noun: '방',
    clayScope: 'world',
    icon: () => 'room',
    find: (s, id) => s.rooms.find((r) => r.id === id),
    name: (r) => r.label,
    parent: () => WORLD,
  },
  item: {
    area: 'scene',
    noun: '가구',
    clayScope: 'objects',
    icon: () => 'furniture',
    find: (s, id) => s.layout.items.find((i) => i.id === id),
    name: (i) => i.label,
    parent: (i) => ({ type: 'room', id: i.room }),
  },
  character: {
    area: 'scene',
    noun: '캐릭터',
    clayScope: 'characters',
    icon: () => 'character',
    find: (s, id) => (s.layout.characters ?? []).find((c) => c.id === id),
    name: (g) => g.label,
    parent: (g) => ({ type: 'room', id: g.room }),
  },
  light: {
    area: 'scene',
    noun: '조명',
    icon: lightIcon,
    find: (s, id) => s.light(id),
    name: (l) => l.label,
    alias: (l) => l.fileName,
    // Blender lights without a room light the whole world.
    parent: (l) => (l.room ? { type: 'room', id: l.room } : WORLD),
  },
  spot: {
    area: 'scene',
    noun: '클릭 영역',
    icon: () => 'spot',
    find: (s, id) => s.layout.spots.find((x) => x.id === id),
    name: (x) => x.label,
    parent: (x, s) =>
      s.rooms.some((r) => r.id === x.anchor)
        ? { type: 'room', id: x.anchor }
        : { type: 'item', id: x.anchor },
  },
  // How visitors meet a room: its card in the tour.
  card: {
    area: 'content',
    noun: '방 카드',
    icon: () => 'card',
    find: (s, id) => (s.cardRooms ?? s.rooms).find((r) => r.id === id),
    name: (r) => r.label,
    parent: () => null,
  },
  page: {
    area: 'content',
    noun: '행사 페이지',
    icon: () => 'page',
    find: (s, id) => s.layout.pages.find((p) => p.id === id) ?? originalOf(id),
    name: (p) => p.title,
    // Pages live outside the 3D scene; they have no wider scope.
    parent: () => null,
  },
  // Files every character shares, kept outside the draft.
  model: {
    area: 'library',
    noun: '캐릭터 모델',
    icon: () => 'character',
    find: (s, id) => s.library.models.find((m) => m.id === id),
    name: (m) => m.name,
    parent: () => null,
  },
  // One motion of a motion file, by the value characters keep it under.
  motion: {
    area: 'library',
    noun: '동작',
    icon: () => 'motion',
    find: (s, id) => s.library.clips.find((m) => m.value === id),
    name: (m) => m.label,
    parent: () => null,
  },
})

/** The area that edits `sel` (see view-state.js). */
export const areaOf = (sel) => entityTypes[sel.type].area

/**
 * Read-only queries over one snapshot of the studio. `source` provides
 * `layout` (the shown draft), `rooms`, `light(id)` and `library` (its `models`
 * and `clips`).
 */
export function entities(source) {
  const typeOf = (sel) => {
    const type = entityTypes[sel?.type]
    if (!type) throw Error('알 수 없는 선택 종류: ' + sel?.type)
    return type
  }
  const find = (sel) => (sel ? typeOf(sel).find(source, sel.id) : null)
  return Object.freeze({
    find,
    exists: (sel) => !!find(sel),
    name: (sel) => {
      const e = find(sel)
      return e ? typeOf(sel).name(e) : ''
    },
    /** Whether a search for `query` (lower case) means `sel`. */
    matches(sel, query) {
      const e = find(sel)
      if (!e) return false
      const type = typeOf(sel)
      return [type.name(e), type.alias?.(e)].some((text) =>
        text?.toLowerCase().includes(query),
      )
    },
    icon: (sel) => typeOf(sel).icon(find(sel)),
    noun: (sel) => typeOf(sel).noun,
    /** Scope chain from the widest scope down to `sel` itself. */
    path(sel) {
      const chain = []
      for (let at = sel; at;) {
        const e = find(at)
        if (!e) break
        chain.unshift(at)
        at = typeOf(at).parent(e, source)
      }
      return chain
    },
    /** What directly contains `sel`; the world contains itself. */
    parent(sel) {
      const e = find(sel)
      return (e && typeOf(sel).parent(e, source)) || WORLD
    },
    /** The room that contains `sel`, if any. */
    roomOf(sel) {
      for (let at = sel; at;) {
        if (at.type === 'room') return at.id
        const e = find(at)
        if (!e) return null
        at = typeOf(at).parent(e, source)
      }
      return null
    },
  })
}
