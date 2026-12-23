import {
  el,
  EmptyState,
  TextInput,
  TreeGroup,
  TreeItem,
} from '../../ds/index.js'
import { WORLD } from '../entities.js'
import { addPicker } from './add.js'

// 장면: everything placed in the world, one tree of scopes — 월드 › 방 ›
// 가구 › 클릭 영역. Rooms start closed and open when something in them is
// selected, so the list grows only where the operator works. Searching lists matches from
// every room instead.

const groups = [
  { type: 'character', label: '캐릭터' },
  { type: 'item', label: '가구' },
  { type: 'spot', label: '클릭 영역' },
  { type: 'light', label: '조명' },
]
const groupKey = (room, type) => 'group:' + room + ':' + type
const roomKey = (room) => 'room:' + room

/** Parts of the list that must be open for `selection` to be seen. */
export function foldsAround(editor, selection) {
  const room = editor.entities.roomOf(selection)
  if (!room) return selection.type === 'light' ? [roomKey('world')] : []
  const [, inRoom] = editor.entities.path(selection).slice(1)
  return [roomKey(room), inRoom && groupKey(room, inRoom.type)].filter(Boolean)
}

/** What a room holds, by type, in the order the list shows it. */
function contentsOf(editor, room) {
  const { layout, lights } = editor
  return {
    character: (layout.characters ?? []).filter((c) => c.room === room),
    item: layout.items.filter((i) => i.room === room),
    spot: layout.spots.filter((s) => s.anchor === room),
    light: lights.inRoom(room),
  }
}

export function scenePanel(editor) {
  const { state, entities } = editor
  const search = TextInput({
    label: '장면에서 찾기',
    placeholder: '이름으로 찾기',
    type: 'search',
    icon: 'search',
    onInput: (query) => state.set({ query }),
  })
  const input = search.querySelector('input')
  const head = el(
    'div',
    { class: 'studio-list__tools' },
    el(
      'div',
      { class: 'studio-list__title' },
      el('h2', {}, '장면'),
      addPicker(editor).element,
    ),
    search,
  )

  const row = (type, entity, props = {}) => {
    const sel = { type, id: entity.id }
    return TreeItem({
      label: entities.name(sel),
      key: type + ':' + entity.id,
      icon: entities.icon(sel),
      selected: editor.isSelected(sel),
      muted: type === 'light' && entity.enabled === false,
      onSelect: () => editor.select(sel, { frame: true }),
      ...props,
    })
  }
  const spotsOn = (item) => editor.layout.spots.filter((s) => s.anchor === item)

  function group(room, type, label, rows) {
    if (!rows.length) return null
    const key = groupKey(room, type)
    // Lights are many and rarely the subject, so they start closed.
    const open = state.isOpen(key, type !== 'light')
    return TreeGroup({
      label,
      count: rows.length,
      depth: 1,
      open,
      onToggle: (next) => state.fold(key, next),
      children: open
        ? rows.flatMap((e) => [
            row(type, e, { depth: 2 }),
            ...(type === 'item'
              ? spotsOn(e.id).map((s) => row('spot', s, { depth: 3 }))
              : []),
          ])
        : [],
    })
  }
  const listed = (...children) =>
    el('div', { class: 'studio-list__group', role: 'listitem' }, ...children)

  function branch(key, item, children) {
    const filled = children.length > 0
    const open = filled && state.isOpen(key, false)
    return listed(
      item(
        filled
          ? { expanded: open, onToggle: () => state.fold(key, !open) }
          : {},
      ),
      ...(open ? children : []),
    )
  }

  function tree() {
    const { selection } = state
    const everywhere = editor.lights.inRoom(null)
    return [
      branch(
        roomKey('world'),
        (props) =>
          TreeItem({
            label: '월드',
            key: 'world:world',
            icon: 'world',
            meta: '공통 설정',
            selected: selection.type === 'world',
            onSelect: () => editor.select(WORLD, { frame: true }),
            ...props,
          }),
        everywhere.map((l) => row('light', l, { depth: 1 })),
      ),
      ...editor.rooms.map((room) => {
        const inside = contentsOf(editor, room.id)
        return branch(
          roomKey(room.id),
          (props) => row('room', room, props),
          groups
            .map(({ type, label }) => group(room.id, type, label, inside[type]))
            .filter(Boolean),
        )
      }),
    ]
  }

  function matches(query) {
    const { layout, rooms } = editor
    const found = [
      ['방', 'room', rooms],
      ['캐릭터', 'character', layout.characters ?? []],
      ['가구', 'item', layout.items],
      ['클릭 영역', 'spot', layout.spots],
      [
        '조명',
        'light',
        [
          ...editor.lights.inRoom(null),
          ...rooms.flatMap((r) => editor.lights.inRoom(r.id)),
        ],
      ],
    ].flatMap(([label, type, all]) => {
      const rows = all.filter((e) =>
        entities.matches({ type, id: e.id }, query),
      )
      if (!rows.length) return []
      const key = 'found:' + type
      const open = state.isOpen(key, true)
      return [
        listed(
          TreeGroup({
            label,
            count: rows.length,
            open,
            onToggle: (next) => state.fold(key, next),
            children: open
              ? rows.map((e) => {
                  const room = entities.roomOf({ type, id: e.id })
                  return row(type, e, {
                    meta:
                      type === 'room' || !room
                        ? undefined
                        : editor.roomName(room),
                  })
                })
              : [],
          }),
        ),
      ]
    })
    return found.length
      ? found
      : [
          EmptyState({
            title: '찾는 항목이 없습니다',
            description: '이름의 다른 부분으로 찾아보세요.',
          }),
        ]
  }

  return {
    head,
    build() {
      const query = state.get('query').trim().toLowerCase()
      return query ? matches(query) : tree()
    },
    /** Another area clears the search; the field follows. */
    update() {
      if (input.value !== state.get('query')) input.value = state.get('query')
    },
  }
}
