import {
  Button,
  IconButton,
  NumberInput,
  PanelNote,
  PanelSection,
  PropertyRow,
  Select,
  Slider,
  TextInput,
  TreeItem,
} from '../../ds/index.js'
import { clayFor, clayPresetOf, clayPresets } from '../../clay-field.js'
import * as ops from '../edit-ops.js'
import { entityTypes } from '../entities.js'
import { cmd } from '../shortcuts.js'

// Parts more than one inspector is built from, so the same setting reads and
// works the same wherever it appears.

/** What a value goes back to when nothing replaces it. */
export const MODEL = '모델 원본'
export const meters = (v) => (Math.round(v * 100) / 100).toString() + 'm'
export const percent = (v) => Math.round(v * 100) + '%'
export const times = (v) => '×' + v.toFixed(2)

/** Colours offered for objects: clay and wood neutrals first, then dyes. */
export const palette = [
  '#f2efe6',
  '#d9c3a5',
  '#ac7958',
  '#6b4a35',
  '#2f3b35',
  '#226655',
  '#3d5a80',
  '#c94f3d',
  '#884422',
  '#e0b44c',
]

/** The name of the selection, edited in place. */
export const titleInput = (label, value, onCommit) =>
  TextInput({
    appearance: 'title',
    key: 'label',
    label,
    value,
    validate: ops.labelError,
    onCommit,
  })

/** Duplicate and delete, for what the selection allows. */
export const objectActions = (editor, { duplicate, remove }) =>
  [
    duplicate &&
      IconButton({
        icon: 'copy',
        label: duplicate,
        shortcut: cmd + 'D',
        size: 'sm',
        key: 'duplicate',
        onClick: () => editor.act('duplicate'),
      }),
    remove &&
      IconButton({
        icon: 'delete',
        label: remove,
        shortcut: 'Delete',
        size: 'sm',
        key: 'delete',
        onClick: () => editor.act('remove'),
      }),
  ].filter(Boolean)

/** Rows that open another object. */
export const links = (editor, selections) =>
  selections.map((sel) =>
    TreeItem({
      label: editor.entities.name(sel),
      icon: editor.entities.icon(sel),
      key: 'link:' + sel.type + ':' + sel.id,
      flat: true,
      onSelect: () => editor.select(sel, { frame: true }),
    }),
  )

/**
 * Numbers of one vector on a row. `names` label the fields and `letters` mark
 * them; `at` picks some of them.
 */
export const vectorRow = (
  label,
  {
    value,
    names,
    letters = ['X', 'Y', 'Z'],
    at = [0, 1, 2],
    keys,
    onCommit,
    clamp,
    ...range
  },
  row = {},
) =>
  PropertyRow({
    label,
    ...row,
    children: at.map((n) =>
      NumberInput({
        label: names[n],
        prefix: letters[n],
        key: keys[n],
        value: value[n],
        ...range,
        onCommit: (v) =>
          onCommit(value.map((old, k) => (k === n ? clamp(v) : old))),
      }),
    ),
  })

/**
 * Where something stands: its place on the floor plan, then its height on a
 * row of its own. `lift`, how far above the floor it stands, is the height
 * shown when known, and what is off the floor can be put back on it.
 */
export function placeRows({ lift, ...vector }, row) {
  const { value, names, keys, onCommit, clamp, ...range } = vector
  const grounded = lift !== undefined
  const floor = grounded ? value[1] - lift : 0
  const raise = (y) => onCommit([value[0], clamp(floor + y), value[2]])
  return [
    vectorRow('위치', { ...vector, at: [0, 2] }, row),
    PropertyRow({
      label: '높이',
      children: [
        NumberInput({
          label: names[1],
          suffix: 'm',
          key: keys[1],
          value: grounded ? lift : value[1],
          ...range,
          onCommit: raise,
        }),
        grounded &&
          Button({
            label: '바닥으로',
            size: 'sm',
            variant: 'secondary',
            key: keys[1] + '-floor',
            disabled: lift === 0,
            onClick: () => raise(0),
          }),
      ].filter(Boolean),
    }),
  ]
}

export const roomRow = (editor, label, value, onChange) =>
  PropertyRow({
    label: '방',
    children: [
      Select({
        label,
        key: 'room',
        size: 'sm',
        value,
        options: editor.rooms.map((r) => ({ value: r.id, label: r.label })),
        onChange,
      }),
    ],
  })

export const yawRow = (label, value, { onInput, onCommit }) =>
  PropertyRow({
    label: '방향',
    children: [
      Slider({
        label,
        key: 'yaw',
        value,
        min: -180,
        max: 180,
        exact: { label: label + ' 각도', unit: '°', key: 'yaw-exact' },
        onInput,
        onCommit,
      }),
    ],
  })

export const scaleRow = (label, value, { override, onInput, onCommit }) =>
  PropertyRow({
    label: '크기',
    override,
    children: [
      Slider({
        label,
        key: 'scale',
        value,
        min: 0.25,
        max: 3,
        step: 0.05,
        format: times,
        onInput,
        onCommit,
      }),
    ],
  })

// ---- 점토 ----
const presetNames = {
  original: '원본',
  light: '약하게',
  medium: '보통',
  strong: '강하게',
}
const clayParts = [
  ['strength', '굴곡'],
  ['depth', '눌림'],
  ['width', '자국'],
]

/**
 * Clay as one choice, with the three values behind it under 직접 조절.
 * `set(value, temporary)` follows a slider and records the choice.
 */
export function clayRows(editor, { key, label, name, value, override, set }) {
  const preset = clayPresetOf(value)
  const fold = ['clay', key, editor.selection.id].join(':')
  const custom = editor.state.isOpen(fold, preset === 'custom')
  return [
    PropertyRow({
      label,
      override,
      children: [
        Select({
          label: name,
          key: key + '-preset',
          size: 'sm',
          value: custom || preset === 'custom' ? 'custom' : preset,
          options: [
            ...Object.entries(presetNames).map(([v, text]) => ({
              value: v,
              label: text,
            })),
            { value: 'custom', label: '직접 조절' },
          ],
          onChange(next) {
            editor.state.fold(fold, next === 'custom')
            if (next !== 'custom') set({ ...clayPresets[next] })
          },
        }),
      ],
    }),
    ...(custom || preset === 'custom'
      ? clayParts.map(([part, text]) =>
          PropertyRow({
            label: text,
            children: [
              Slider({
                label: name + ' ' + text,
                key: key + '-' + part,
                min: 0,
                max: 100,
                value: value[part],
                format: (v) => String(Math.round(v)),
                onInput: (v) => set({ ...value, [part]: v }, true),
                onCommit: (v) => set({ ...value, [part]: v }),
              }),
            ],
          }),
        )
      : []),
  ]
}

/** The clay of the selected room, furniture or character. */
export function claySection(editor) {
  const { id, type } = editor.selection
  const scope = entityTypes[type].clayScope
  const own = editor.layout.overrides?.clay?.[id]
  return PanelSection({
    title: '점토',
    children: clayRows(editor, {
      key: 'clay',
      label: '질감',
      name: '점토 질감',
      value: clayFor(editor.layout, id, scope),
      override: own && {
        from: '월드',
        subject: '점토 질감',
        onReset: () => editor.world.setClay(id, null),
      },
      set: (value, temporary) => editor.world.setClay(id, value, temporary),
    }),
  })
}

/** Click areas attached to a room or a piece of furniture. */
export function spotsSection(editor, anchor) {
  const spots = ops.spotsOn(editor.layout, anchor)
  return PanelSection({
    title: '클릭 영역',
    action: IconButton({
      icon: 'add',
      label: '클릭 영역 추가',
      size: 'sm',
      key: 'add-spot',
      onClick: () => editor.content.addSpot(anchor),
    }),
    children: spots.length
      ? links(
          editor,
          spots.map((s) => ({ type: 'spot', id: s.id })),
        )
      : [PanelNote('방문자가 누르면 행사 페이지나 링크가 열립니다.')],
  })
}
