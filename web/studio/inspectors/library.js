import {
  Button,
  FileButton,
  NumberInput,
  PanelList,
  PanelNote,
  PanelSection,
  PropertyRow,
} from '../../ds/index.js'
import { meters, links, titleInput } from './shared.js'

// Files of the 자료실: a character model and a motion file.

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

export function motionInspector(m, editor) {
  const { library } = editor
  const uses = library.users('motion', m.id)
  const fits = library.models.filter((model) => m.matched[model.id])
  return {
    header: { title: m.name },
    body: [
      PanelSection({
        title: '들어 있는 동작',
        meta: m.clips.length + '개',
        children: [
          PanelList({
            label: '들어 있는 동작',
            items: m.clips.map((clip) => clip.name),
          }),
        ],
      }),
      PanelSection({
        title: '맞는 모델',
        children: fits.length
          ? links(
              editor,
              fits.map((model) => ({ type: 'model', id: model.id })),
            )
          : [PanelNote('관절 이름이 맞는 모델이 없습니다.')],
      }),
      usedBy(editor, used(editor, 'motion', m.id)),
      // A model's own actions leave with the model.
      !m.builtin &&
        !m.model &&
        PanelSection({
          title: '파일',
          children: removeButton(
            uses.length,
            () => library.removeMotion(m.id),
            '쓰는 곳의 동작을 먼저 바꾸면 뺄 수 있습니다.',
          ),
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
