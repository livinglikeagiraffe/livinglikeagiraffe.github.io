import {
  AssetGrid,
  Button,
  Chips,
  EmptyState,
  FileButton,
  StatusText,
  Tabs,
  TextInput,
  el,
  renderKeepingFocus,
} from '../../ds/index.js'
import { accessoryGroups } from '../../../shared/wear-groups.mjs'
import { motionGroups } from '../../../shared/motion-picker.mjs'
import { slotted, wearCategories } from '../../../shared/wear-slots.mjs'
import { motionShelf } from '../motion-shelf.js'

// 자료실: what every character can be, do and wear. The shelves are pictures
// of the model itself; pressing one shows it on the stage beside them. Files
// are how things arrive and leave, so they come last.

export function libraryPanel(editor) {
  const { library, state, stage } = editor
  // A garment goes to the model on the stage.
  const add = (file) =>
    library.importFile(file, { target: library.exhibited()?.id })
  const head = el('div', { class: 'studio-list__tools' })

  const shelves = [
    {
      id: 'motion',
      label: '동작',
      count: () => library.playable().length,
      find: '동작 찾기',
      build: motionsShelf,
    },
    {
      id: 'wear',
      label: '옷장',
      count: () => garments().length,
      find: '옷과 액세서리 찾기',
      build: wearShelf,
    },
    {
      id: 'model',
      label: '모델',
      count: () => library.models.length,
      build: modelShelf,
    },
  ]
  const shelf = () => shelves.find((s) => s.id === state.get('shelf'))
  const query = () => state.get('query').trim().toLowerCase()

  // ---- 동작 ----
  function motionsShelf() {
    const model = library.exhibited()
    const all = library.playable()
    const wanted = state.get('motionGroup')
    const filter = Chips({
      label: '동작 분류',
      key: 'motion-group',
      value: wanted,
      options: [
        { value: '', label: '전체' },
        ...motionGroups.map((name) => ({
          value: name,
          label: name,
          count: all.filter((c) => c.group === name).length,
        })),
      ],
      onChange: (motionGroup) => state.set({ motionGroup }),
    })
    const shown = all.filter(
      (c) =>
        (!wanted || c.group === wanted) &&
        (c.label + ' ' + c.file).toLowerCase().includes(query()),
    )
    return [
      filter,
      ...(shown.length
        ? motionShelf(editor, {
            model,
            choices: shown,
            current: state.selection.type === 'motion' && state.selection.id,
            onPick: (id) => editor.select({ type: 'motion', id }),
          })
        : [nothing()]),
    ]
  }

  // ---- 옷장 ----
  const garments = () => (library.exhibited()?.wearables ?? []).map(slotted)
  function wearShelf() {
    const model = library.exhibited()
    const all = garments()
    if (!all.length)
      return [
        EmptyState({
          icon: 'library',
          title: '이 모델에는 옷이 없습니다',
          description:
            '옷이나 액세서리가 담긴 GLB 파일을 올리면 여기에 걸립니다.',
        }),
      ]
    const kinds = wearCategories
      .map((cat) => ({
        ...cat,
        items: all.filter((w) => w.category === cat.id),
      }))
      .filter((cat) => cat.items.length)
    const wanted = state.get('wardrobe')
    const on = new Set(state.get('fitting'))
    const groups = kinds
      .filter((cat) => !wanted || cat.id === wanted)
      .flatMap((cat) =>
        cat.areas === null ? accessoryGroups(cat.items) : [cat],
      )
      .map((g) => ({
        ...g,
        items: g.items.filter((w) => w.label.toLowerCase().includes(query())),
      }))
      .filter((g) => g.items.length)
    return [
      Chips({
        label: '옷 종류',
        key: 'wardrobe',
        value: wanted,
        options: [
          { value: '', label: '전체' },
          ...kinds.map((cat) => ({
            value: cat.id,
            label: cat.label,
            count: cat.items.length,
          })),
        ],
        onChange: (wardrobe) => state.set({ wardrobe }),
      }),
      ...(groups.length
        ? groups.map(({ id, label, items }) =>
            section(
              label,
              items.length,
              AssetGrid({
                label,
                mode: 'many',
                size: 'md',
                key: 'fit-' + id,
                items: items.map((w) => ({
                  value: w.id,
                  label: w.label,
                  icon: 'character',
                  picture: stage.wearPicture(model, w),
                  selected: on.has(w.id),
                })),
                onPick: (wear) => library.tryOn(wear),
              }),
            ),
          )
        : [nothing()]),
    ]
  }

  // ---- 모델 ----
  function modelShelf() {
    return [
      library.models.length
        ? AssetGrid({
            label: '캐릭터 모델',
            mode: 'open',
            size: 'lg',
            shape: 'portrait',
            key: 'model',
            items: library.models.map((m) => ({
              value: m.id,
              label: m.name,
              hint: '옷 ' + m.wearables.length + '벌',
              icon: 'character',
              picture: stage.modelPicture(m),
              selected: m.id === library.exhibited()?.id,
            })),
            onPick: (id) => editor.select({ type: 'model', id }),
          })
        : EmptyState({
            icon: 'character',
            title: '아직 모델이 없습니다',
            description: '캐릭터 모델이 담긴 GLB 파일을 올리세요.',
          }),
      !preparing() && section('파일 준비', null, preparation(library, add)),
    ]
  }

  // Files being prepared, or failing to be, show on every shelf.
  const preparing = () =>
    ['working', 'error'].includes(library.optimization.phase) &&
    section('파일 준비', null, preparation(library, add))

  const section = (title, count, ...children) =>
    el(
      'section',
      { class: 'studio-list__section', 'aria-label': title },
      el(
        'div',
        { class: 'studio-list__heading' },
        el('h3', {}, title),
        count == null ? null : el('span', {}, String(count)),
      ),
      ...children,
    )
  const nothing = () =>
    EmptyState({
      icon: 'search',
      title: '찾는 것이 없습니다',
      description: '다른 말로 찾거나 분류를 전체로 바꿔 보세요.',
    })

  let shown = null
  return {
    head,
    build: () => [preparing(), ...shelf().build()].filter(Boolean),
    update() {
      const { id, find } = shelf()
      const counts = shelves.map((s) => s.count())
      const key = [id, ...counts].join()
      const input = head.querySelector('input[type=search]')
      if (input && input.value !== state.get('query'))
        input.value = state.get('query')
      if (key === shown) return
      shown = key
      renderKeepingFocus(head, () => [
        el(
          'div',
          { class: 'studio-list__title' },
          el('h2', {}, '자료실'),
          FileButton({
            label: '파일 올리기',
            accept: '.glb,model/gltf-binary',
            variant: 'soft',
            key: 'library-upload',
            async onFile(file) {
              const added = await add(file)
              if (!added?.id) return
              if (added.kind === 'motion') state.set({ shelf: 'motion' })
              else {
                editor.select({ type: 'model', id: added.id })
                state.set({
                  shelf: added.kind === 'wearable' ? 'wear' : 'model',
                })
              }
            },
          }),
        ),
        el(
          'div',
          { class: 'studio-list__shelves' },
          Tabs({
            label: '자료 종류',
            value: id,
            items: shelves.map((s, i) => ({
              id: s.id,
              label: s.label,
              count: counts[i],
            })),
            onChange(next) {
              state.set({ shelf: next, query: '' })
              library.exhibit(next)
            },
          }),
          find &&
            TextInput({
              label: find,
              placeholder: find,
              type: 'search',
              icon: 'search',
              key: 'library-search',
              value: state.get('query'),
              onInput: (text) => state.set({ query: text }),
            }),
        ),
      ])
    },
  }
}

// The files editing and publishing need are made from what was uploaded. This
// says how many are ready and registers files put straight into the folder.
function preparation({ optimization, value }, add) {
  const { phase, message, folderFiles } = optimization
  const made = value.optimization
  const errors = made?.errors ?? []
  const count =
    made && '편집용 파일 ' + made.ready + ' / ' + made.total + '개 준비됨'
  const working = phase === 'working'
  return el(
    'div',
    { class: 'studio-list__prepare' },
    ...[
      !working &&
        StatusText({
          label:
            message ||
            errors[0] ||
            count ||
            '자료실의 등록 파일을 점검할 수 있습니다.',
          tone: phase === 'error' || errors.length ? 'danger' : 'neutral',
        }),
      message && count && el('small', {}, count),
      !working &&
        Button({
          label: '최적화 확인 및 실행',
          size: 'sm',
          disabled: phase === 'checking',
          onClick: () => optimization.run(true),
        }),
      folderFiles.length > 0 &&
        el(
          'small',
          {},
          '자료실 폴더에서 찾은 GLB입니다. 등록할 원본을 고르세요.',
        ),
      ...folderFiles.map(({ name, busy }) =>
        Button({
          label: name + ' 등록',
          size: 'sm',
          disabled: busy,
          onClick: () => optimization.register(name, add),
        }),
      ),
      working && optimization.helperPanel(),
    ],
  )
}
