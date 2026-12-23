import {
  AssetGrid,
  Button,
  FileButton,
  PropertyRow,
  StatusText,
  TreeItem,
  el,
} from '../../ds/index.js'

// 자료실: models and motion files every character shares.

export function libraryPanel(editor) {
  const { library, state } = editor
  // A garment goes to the model being looked at.
  const add = (file) => {
    const { type, id } = state.selection
    return library.importFile(file, {
      target: type === 'model' ? id : undefined,
    })
  }
  const head = el(
    'div',
    { class: 'studio-list__tools' },
    el(
      'div',
      { class: 'studio-list__title' },
      el('h2', {}, '자료실'),
      FileButton({
        label: '파일 올리기',
        accept: '.glb,model/gltf-binary',
        key: 'library-upload',
        async onFile(file) {
          const added = await add(file)
          if (added?.id && added.kind !== 'motion')
            editor.select({ type: 'model', id: added.id })
        },
      }),
    ),
  )
  const section = (title, count, ...children) =>
    el(
      'section',
      { class: 'studio-list__section', role: 'listitem' },
      el(
        'div',
        { class: 'studio-list__heading' },
        el('h3', {}, title),
        count ? el('span', {}, String(count)) : null,
      ),
      ...children,
    )
  const empty = (text) => el('p', { class: 'studio-list__empty' }, text)

  return {
    head,
    build: () => [
      section(
        '캐릭터 모델',
        library.models.length,
        library.models.length
          ? AssetGrid({
              label: '캐릭터 모델',
              mode: 'one',
              key: 'model',
              items: library.models.map((m) => ({
                value: m.id,
                label: m.name,
                icon: 'character',
                picture: editor.stage.modelPicture(m),
                selected: editor.isSelected({ type: 'model', id: m.id }),
              })),
              onPick: (id) => editor.select({ type: 'model', id }),
            })
          : empty('아직 모델이 없습니다. GLB 파일을 올리세요.'),
      ),
      section(
        '동작 파일',
        library.motions.length,
        ...(library.motions.length
          ? library.motions.map((m) => {
              const sel = { type: 'motion', id: m.id }
              const uses = library.users('motion', m.id).length
              return TreeItem({
                label: m.name,
                key: 'motion:' + m.id,
                icon: 'motion',
                flat: true,
                meta: uses ? uses + '곳' : undefined,
                selected: editor.isSelected(sel),
                onSelect: () => editor.select(sel),
              })
            })
          : [empty('아직 동작 파일이 없습니다.')]),
      ),
      el(
        'section',
        { class: 'studio-list__section', role: 'listitem' },
        preparation(library, add),
      ),
    ],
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
  return PropertyRow({
    label: '캐릭터 최적화',
    stack: true,
    children: [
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
          disabled: busy,
          onClick: () => optimization.register(name, add),
        }),
      ),
      working && optimization.helperPanel(),
    ].filter(Boolean),
  })
}
