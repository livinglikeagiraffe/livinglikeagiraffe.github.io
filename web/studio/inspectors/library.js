import {
  Button,
  FileButton,
  FileList,
  NumberInput,
  PanelNote,
  PanelSection,
  PropertyRow,
} from '../../ds/index.js'
import { seconds } from '../motion-shelf.js'
import { meters, links, titleInput } from './shared.js'

// 자료실: a character model and one of the motions it can do.

const fileSize = (bytes) =>
  bytes < 1048576
    ? Math.max(1, Math.round(bytes / 1024)) + 'KB'
    : (bytes / 1048576).toFixed(1) + 'MB'
const used = (editor, kind, id) =>
  editor.library.users(kind, id).filter((c) => c.id)
const usedBy = (editor, characters) =>
  characters.length > 0 &&
  PanelSection({
    title: '쓰는 캐릭터',
    meta: characters.length + '명',
    children: links(
      editor,
      characters.map((c) => ({ type: 'character', id: c.id })),
    ),
  })

export function modelInspector(m, editor) {
  const { library } = editor
  const update = (values) => library.updateModel(m.id, values)
  const characters = used(editor, 'model', m.id)
  const stride = m.stride ?? library.measuredStride(m.id)
  const levels = new Set(
    (m.display?.lods ?? m.lods ?? []).map((lod) => lod.level),
  ).size
  return {
    header: {
      title: titleInput('모델 이름', m.name, (name) => update({ name })),
      description: m.builtin ? '기본으로 들어 있는 모델' : undefined,
    },
    body: [
      fittingSection(m, editor),
      PanelSection({
        title: '기본값',
        children: [
          PropertyRow({
            label: '키',
            override: Math.abs(m.height - m.measured) >= 0.005 && {
              from: '파일',
              subject: '기본 키',
              onReset: () => update({ height: m.measured }),
            },
            children: [
              NumberInput({
                label: '모델 기본 키',
                suffix: 'm',
                key: 'library-model-height',
                step: 0.1,
                min: 0.1,
                max: 20,
                value: m.height,
                onCommit: (height) => update({ height }),
              }),
            ],
          }),
          stride
            ? PropertyRow({
                label: '걸음 폭',
                override: m.stride !== undefined && {
                  from: '걷기 동작',
                  subject: '걸음 폭',
                  onReset: () => update({ stride: null }),
                },
                children: [
                  NumberInput({
                    label: '모델 걸음 길이',
                    suffix: 'm',
                    key: 'library-model-stride',
                    step: 0.05,
                    min: 0.05,
                    max: 20,
                    value: Math.round(stride * 100) / 100,
                    onCommit: (v) => update({ stride: v }),
                  }),
                ],
              })
            : null,
          stride
            ? PanelNote('경로를 걸을 때 발이 미끄러지면 걸음 폭을 맞추세요.')
            : null,
        ],
      }),
      PanelSection({
        title: '파일 정보',
        summary: m.wearables.length
          ? '옷 ' + m.wearables.length + '벌'
          : undefined,
        open: editor.state.isOpen('model-file', false),
        onToggle: (open) => editor.state.fold('model-file', open),
        children: [
          PropertyRow({
            label: '옷',
            value: m.wearables.length ? m.wearables.length + '벌' : '없음',
          }),
          PropertyRow({ label: '관절', value: m.joints + '개' }),
          PropertyRow({ label: '원래 키', value: meters(m.measured) }),
          PropertyRow({
            label: '축소본',
            value: levels ? levels + '단계' : '없음',
          }),
          m.lodOrphans?.length
            ? PanelNote(
                '쓰지 않는 축소본: ' +
                  m.lodOrphans.join(', ') +
                  '. 원본 노드가 없거나 골격이 다릅니다.',
              )
            : null,
        ],
      }),
      usedBy(editor, characters),
      !m.builtin &&
        PanelSection({
          title: '파일',
          meta: m.bytes ? fileSize(m.bytes) : undefined,
          children: [
            FileButton({
              label: '새 버전으로 바꾸기',
              accept: '.glb,model/gltf-binary',
              wide: true,
              key: 'library-model-file',
              onFile: (file) => library.replaceModel(m.id, file),
            }),
            removeButton(
              characters.length,
              () => library.removeModel(m.id),
              '쓰는 캐릭터의 모델을 먼저 바꾸면 뺄 수 있습니다.',
            ),
          ].flat(),
        }),
    ],
  }
}

/** What the model on the stage is trying on; nothing of it is saved. */
function fittingSection(m, { library, state }) {
  const on = state.get('fitting')
  const worn = m.wearables.filter((w) => on.includes(w.id))
  return (
    worn.length > 0 &&
    PanelSection({
      title: '입어 보는 중',
      action: Button({
        label: '모두 벗기',
        size: 'sm',
        variant: 'ghost',
        key: 'fitting-clear',
        onClick: () => state.set({ fitting: [] }),
      }),
      children: [
        FileList({
          label: '입어 보는 옷',
          items: worn.map((w) => ({
            name: w.label,
            icon: 'garment',
            removeLabel: w.label + ' 벗기',
            removeIcon: 'close',
            onRemove: () => library.tryOn(w.id),
          })),
        }),
      ],
    })
  )
}

export function motionInspector(m, editor) {
  const { library } = editor
  const file = library.motions.find((f) => f.id === m.fileId)
  const uses = library.users('file', file.id)
  const fits = library.models.filter((model) => file.matched[model.id])
  const others = library.clips.filter(
    (c) => c.fileId === file.id && c.value !== m.value,
  )
  return {
    header: {
      title: m.label,
      description: [m.group, seconds(m)].filter(Boolean).join(', '),
    },
    body: [
      usedBy(editor, used(editor, 'motion', m.value)) ||
        PanelSection({
          title: '쓰는 캐릭터',
          children: [
            PanelNote(
              '아직 없습니다. 장면에서 캐릭터를 고르고 캐릭터 편집의 동작 탭에서 더하세요.',
            ),
          ],
        }),
      others.length > 0 &&
        PanelSection({
          title: '함께 들어온 동작',
          meta: others.length + '개',
          open: editor.state.isOpen('motion-file', false),
          onToggle: (open) => editor.state.fold('motion-file', open),
          children: links(
            editor,
            others.map((c) => ({ type: 'motion', id: c.value })),
          ),
        }),
      PanelSection({
        title: '파일',
        children: [
          PropertyRow({ label: '이름', value: file.name }),
          PropertyRow({
            label: '맞는 모델',
            value: fits.map((model) => model.name).join(', ') || '없음',
          }),
          // A model's own actions leave with the model.
          ...(file.builtin || file.model
            ? []
            : removeButton(
                uses.length,
                () => library.removeMotion(file.id),
                '이 파일의 동작을 쓰는 캐릭터가 있어 뺄 수 없습니다. 먼저 다른 동작으로 바꾸세요.',
              )),
        ],
      }),
    ],
  }
}

const removeButton = (uses, onClick, why) => [
  Button({
    label: '자료실에서 빼기',
    icon: 'delete',
    size: 'sm',
    variant: 'danger',
    wide: true,
    key: 'library-remove',
    disabled: uses > 0,
    onClick,
  }),
  uses > 0 && PanelNote(why),
]
