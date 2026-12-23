import {
  AssetGrid,
  Chips,
  EmptyState,
  IconButton,
  TextInput,
  TreeGroup,
  TreeItem,
  el,
  renderKeepingFocus,
} from '../../ds/index.js'
import { WORLD } from '../entities.js'
import { addPicker } from './add.js'

// 장면: first the rooms as pictures, then the one room being worked on and
// what stands in it. Which of the two shows follows the selection alone, so
// clicking furniture on the canvas opens its room here. Searching looks
// through every room instead.

// What a room holds, in the order it is worked on. Things with a look are
// pictures; the rest are rows.
const groups = [
  { type: 'item', label: '가구', pictured: true },
  { type: 'character', label: '캐릭터', pictured: true },
  { type: 'light', label: '조명' },
  { type: 'spot', label: '클릭 영역' },
]
const ALL = 'all'

export function scenePanel(editor) {
  const { state, entities, stage } = editor
  const search = TextInput({
    label: '장면에서 찾기',
    placeholder: '모든 방에서 찾기',
    type: 'search',
    icon: 'search',
    onInput: (query) => state.set({ query }),
  })
  const input = search.querySelector('input')
  // Things are added to a room, so there is nothing to add to before one opens.
  const add = addPicker(editor)
  const place = el('div', { class: 'studio-list__place' })
  const head = el(
    'div',
    { class: 'studio-list__tools' },
    el('div', { class: 'studio-list__title' }, place, add.element),
    search,
  )

  const inRoom = {
    item: (room) => {
      const { items } = editor.layout
      return items.filter((i) => i.room === room)
    },
    character: (room) =>
      (editor.layout.characters ?? []).filter((c) => c.room === room),
    light: (room) => editor.lights.inRoom(room),
    // A click area may be on the room or on something in it.
    spot: (room) =>
      editor.layout.spots.filter(
        (s) => entities.roomOf({ type: 'spot', id: s.id }) === room,
      ),
  }
  const pictureOf = {
    item: (i) => stage.furniturePicture(i.kind, i.id),
    character: (c) => stage.characterPicture(c),
  }

  const pick = (sel) => editor.select(sel, { frame: true })
  const tiles = (type, label, list, hint) =>
    AssetGrid({
      label,
      mode: 'open',
      key: type,
      size: 'sm',
      items: list.map((e) => ({
        value: e.id,
        label: entities.name({ type, id: e.id }),
        hint: hint?.(e),
        icon: entities.icon({ type, id: e.id }),
        picture: pictureOf[type](e),
        selected: editor.isSelected({ type, id: e.id }),
      })),
      onPick: (id) => pick({ type, id }),
    })
  const row = (type, entity, meta) => {
    const sel = { type, id: entity.id }
    return TreeItem({
      label: entities.name(sel),
      key: type + ':' + entity.id,
      icon: entities.icon(sel),
      // Lights look alike but for their colour; the file's name tells what
      // one was put there for.
      swatch: type === 'light' ? entity.color : undefined,
      flat: true,
      meta: meta ?? entity.fileName,
      selected: editor.isSelected(sel),
      muted: type === 'light' && entity.enabled === false,
      onSelect: () => pick(sel),
    })
  }
  const shelf = ({ type, label, pictured }, list, hint) =>
    pictured
      ? tiles(type, label, list, hint)
      : el('div', {}, ...list.map((e) => row(type, e, hint?.(e))))
  const section = (label, count, ...children) =>
    el(
      'section',
      { class: 'studio-list__section', role: 'listitem', 'aria-label': label },
      el(
        'div',
        { class: 'studio-list__heading' },
        el('h3', {}, label),
        el('span', {}, String(count)),
      ),
      ...children,
    )

  // ---- The rooms ----
  function rooms() {
    const everywhere = editor.lights.inRoom(null)
    const open = state.isOpen('world-lights', false)
    return [
      el(
        'div',
        { class: 'studio-list__rooms', role: 'listitem' },
        AssetGrid({
          label: '방',
          mode: 'open',
          key: 'room',
          size: 'md',
          shape: 'landscape',
          items: editor.rooms.map((r) => ({
            value: r.id,
            label: r.label,
            hint: contents(r.id),
            icon: 'room',
            picture: stage.roomPicture(r.id),
          })),
          onPick: (id) => pick({ type: 'room', id }),
        }),
      ),
      everywhere.length > 0 &&
        el(
          'div',
          { class: 'studio-list__section', role: 'listitem' },
          TreeGroup({
            label: '월드 전체를 비추는 조명',
            count: everywhere.length,
            open,
            onToggle: (next) => state.fold('world-lights', next),
            children: open ? everywhere.map((l) => row('light', l)) : [],
          }),
        ),
    ]
  }
  function contents(room) {
    const items = inRoom.item(room).length
    const characters = inRoom.character(room).length
    return [items && '가구 ' + items, characters && '캐릭터 ' + characters]
      .filter(Boolean)
      .join(', ')
  }

  // ---- One room ----
  function room(id) {
    const held = groups
      .map((g) => ({ ...g, list: inRoom[g.type](id) }))
      .filter((g) => g.list.length)
    if (!held.length)
      return [
        EmptyState({
          icon: 'furniture',
          title: '아직 비어 있는 방입니다',
          description: '위의 추가를 눌러 가구나 캐릭터를 놓으세요.',
        }),
      ]
    const wanted = state.get('show')
    const show = held.some((g) => g.type === wanted) ? wanted : ALL
    return [
      held.length > 1 &&
        el(
          'div',
          { class: 'studio-list__filter', role: 'listitem' },
          Chips({
            label: '보여줄 종류',
            key: 'show',
            value: show,
            options: [
              { value: ALL, label: '전체' },
              ...held.map((g) => ({
                value: g.type,
                label: g.label,
                count: g.list.length,
              })),
            ],
            onChange: (next) => state.set({ show: next }),
          }),
        ),
      ...held
        .filter((g) => show === ALL || g.type === show)
        .map((g) => section(g.label, g.list.length, shelf(g, g.list))),
    ]
  }

  // ---- Search ----
  function matches(query) {
    const { layout } = editor
    const all = {
      room: editor.rooms,
      item: layout.items,
      character: layout.characters ?? [],
      light: [null, ...editor.rooms.map((r) => r.id)].flatMap(inRoom.light),
      spot: layout.spots,
    }
    const where = (type) => (e) => {
      const at = type !== 'room' && entities.roomOf({ type, id: e.id })
      return at ? editor.roomName(at) : undefined
    }
    const found = [{ type: 'room', label: '방' }, ...groups].flatMap((g) => {
      const list = all[g.type].filter((e) =>
        entities.matches({ type: g.type, id: e.id }, query),
      )
      return list.length
        ? [section(g.label, list.length, shelf(g, list, where(g.type)))]
        : []
    })
    return found.length
      ? found
      : [
          EmptyState({
            icon: 'search',
            title: '찾는 것이 없습니다',
            description: '이름의 다른 부분으로 찾아보세요.',
          }),
        ]
  }

  let named
  function namePlace(id) {
    if (named === id) return
    named = id
    add.element.hidden = !id
    renderKeepingFocus(place, () =>
      id
        ? [
            IconButton({
              icon: 'arrow-left',
              label: '모든 방',
              key: 'all-rooms',
              onClick() {
                state.set({ query: '' })
                editor.select(WORLD, { frame: true })
              },
            }),
            el('h2', {}, editor.roomName(id)),
          ]
        : [el('h2', {}, '방')],
    )
  }

  return {
    head,
    build() {
      const query = state.get('query').trim().toLowerCase()
      const at = entities.roomOf(state.selection)
      return query ? matches(query) : at ? room(at) : rooms()
    },
    update() {
      namePlace(entities.roomOf(state.selection))
      // Another area clears the search; the field follows.
      if (input.value !== state.get('query')) input.value = state.get('query')
    },
  }
}
