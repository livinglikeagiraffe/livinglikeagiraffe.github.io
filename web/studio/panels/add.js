import {
  AssetGrid,
  Button,
  EmptyState,
  FileButton,
  PanelNote,
  Popover,
  Segmented,
  TextInput,
  el,
} from '../../ds/index.js'
import { lightKinds } from '../../../shared/studio-lights.mjs'

// 추가: one place to put anything into the room being worked on. Things are
// picked by how they look; furniture is grouped by the room it came with, and
// the room being worked on comes first.

const kinds = [
  { value: 'item', label: '가구' },
  { value: 'character', label: '캐릭터' },
  { value: 'light', label: '조명' },
  { value: 'spot', label: '클릭 영역' },
]
// Up to this many pieces of furniture are shown as one group.
const FEW = 12
const lightIcon = (type) => (type === 'point' ? 'light' : 'light-' + type)

export function addPicker(editor) {
  let kind = 'item'
  let query = ''
  const body = el('div', { class: 'add-picker__body' })
  const place = el('p', { class: 'add-picker__place' })
  const types = el('div')

  const popover = Popover({
    trigger: Button({
      label: '추가',
      icon: 'add',
      size: 'sm',
      variant: 'soft',
      key: 'add',
    }),
    label: '추가',
    placement: 'bottom-start',
    width: 'lg',
    flush: true,
    content: () => {
      query = ''
      const search = TextInput({
        label: '추가할 것 찾기',
        placeholder: '가구, 캐릭터, 조명 찾기',
        type: 'search',
        icon: 'search',
        onInput(v) {
          query = v.trim().toLowerCase()
          show()
        },
      })
      show()
      return el(
        'div',
        { class: 'add-picker' },
        el('div', { class: 'add-picker__head' }, search, types, place),
        body,
      )
    },
    onOpen: () => popover.panel.querySelector('input').focus(),
  })
  // The picker closes before the new object is selected, so the focus it
  // gives back does not take the canvas's.
  const then = (run) => (value) => {
    popover.close()
    run(value)
  }

  function furniture(hit) {
    const homes = new Map()
    for (const item of editor.layout.items)
      if (!homes.has(item.kind)) homes.set(item.kind, item.room)
    const here = editor.targetRoom()
    const rooms = [
      ...editor.rooms.filter((r) => r.id === here),
      ...editor.rooms.filter((r) => r.id !== here),
      { id: undefined, label: '그 밖의 가구' },
    ]
    const found = rooms.map((room) => ({
      label: room.label,
      items: editor.kinds
        .filter((k) => homes.get(k.kind) === room.id && hit(k.label))
        .map((k) => ({
          value: k.kind,
          label: k.label,
          icon: 'furniture',
          picture: editor.stage.furniturePicture(k.kind),
        })),
      onPick: then((kind) => editor.items.add(kind)),
    }))
    // A handful needs no headings to be read at a glance.
    const items = found.flatMap((s) => s.items)
    return items.length > FEW ? found : [{ ...found[0], label: '가구', items }]
  }
  const sections = {
    item: furniture,
    character: (hit) => [
      {
        label: '캐릭터',
        items: editor.library.models
          .filter((m) => hit(m.name))
          .map((m) => ({
            value: m.id,
            label: m.name,
            icon: 'character',
            picture: editor.stage.modelPicture(m),
          })),
        onPick: then((model) => editor.characters.add(model)),
        foot:
          !query &&
          FileButton({
            label: '새 모델 파일 올리기',
            accept: '.glb,model/gltf-binary',
            onFile: then(async (file) => {
              const room = editor.targetRoom()
              const added = await editor.library.importFile(file)
              if (added?.kind === 'model') editor.characters.add(added.id, room)
            }),
          }),
      },
    ],
    light: (hit) => {
      const full = (editor.layout.lights?.length ?? 0) >= editor.lights.limit
      return [
        {
          label: '조명',
          items: Object.entries(lightKinds)
            .filter(([, k]) => hit(k.label + ' ' + k.use))
            .map(([type, k]) => ({
              value: type,
              label: k.label,
              hint: k.use,
              icon: lightIcon(type),
              disabled: full,
            })),
          onPick: then((type) => editor.lights.add(type)),
          foot:
            full &&
            PanelNote(
              '조명은 ' + editor.lights.limit + '개까지 더할 수 있습니다.',
            ),
        },
      ]
    },
    spot: (hit) => {
      const { selection } = editor.state
      const item = selection.type === 'item' && editor.entities.find(selection)
      const room = editor.targetRoom()
      return [
        {
          label: '붙일 곳',
          items: [
            item && { value: item.id, label: item.label, icon: 'furniture' },
            { value: room, label: editor.roomName(room), icon: 'room' },
          ].filter((i) => i && hit(i.label)),
          onPick: then((anchor) => editor.content.addSpot(anchor)),
        },
      ]
    },
  }

  function show() {
    place.textContent =
      '‘' + editor.roomName(editor.targetRoom()) + '’에 놓습니다.'
    types.hidden = !!query
    types.replaceChildren(
      Segmented({
        label: '추가할 종류',
        value: kind,
        options: kinds,
        onChange(next) {
          kind = next
          body.scrollTop = 0
          show()
        },
      }),
    )
    const hit = (label) => !query || label.toLowerCase().includes(query)
    // A search looks through everything that can be placed.
    const wanted = query ? ['item', 'character', 'light'] : [kind]
    const found = wanted
      .flatMap((k) => sections[k](hit))
      .filter((s) => s.items.length || s.foot)
    body.replaceChildren(
      ...(found.length
        ? found.map(({ label, items, onPick, foot }) =>
            el(
              'section',
              { class: 'add-picker__section' },
              // One group needs no heading: the tab above already names it.
              (query || found.length > 1) &&
                el('h3', { class: 'add-picker__heading' }, label),
              AssetGrid({ label, items, mode: 'pick', onPick }),
              foot || null,
            ),
          )
        : [
            EmptyState({
              title: '찾는 것이 없습니다',
              description: '다른 이름으로 찾아보세요.',
            }),
          ]),
    )
  }
  return popover
}
