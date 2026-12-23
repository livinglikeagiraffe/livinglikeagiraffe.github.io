import {
  PanelSection,
  PropertyRow,
  Segmented,
  SwatchPicker,
} from '../../ds/index.js'
import * as ops from '../edit-ops.js'
import {
  MODEL,
  claySection,
  objectActions,
  palette,
  placeRows,
  roomRow,
  scaleRow,
  spotsSection,
  titleInput,
  vectorRow,
  yawRow,
} from './shared.js'

export function itemInspector(item, editor) {
  const set = (values, temporary) =>
    editor.items.patch(item.id, values, temporary)
  const kind = editor.items.kindName(item.kind)
  return {
    header: {
      title: titleInput('이름', item.label, (label) => set({ label })),
      description: kind === item.label ? undefined : kind,
      actions: objectActions(editor, { duplicate: '복제', remove: '삭제' }),
    },
    body: [
      placement(item, editor, set),
      look(item, editor, set),
      claySection(editor),
      spotsSection(editor, item.id),
    ],
  }
}

function placement(item, editor, set) {
  const uniform = item.scale.every((v) => Math.abs(v - item.scale[0]) < 1e-6)
  // Sizes that differ are always shown one by one.
  const fold = 'axes:' + item.id
  const byAxis = !uniform || editor.state.isOpen(fold, false)
  const turn = (v, temporary) =>
    set({ rotation: ops.withYaw(item.rotation, v) }, temporary)
  return PanelSection({
    title: '배치',
    children: [
      roomRow(editor, '방', item.room, (room) =>
        editor.items.moveToRoom(item.id, room),
      ),
      ...placeRows({
        lift: editor.items.lift(item),
        value: item.position,
        names: ['위치 X', '높이', '위치 Z'],
        keys: ['x', 'y', 'z'],
        step: 0.05,
        clamp: ops.clampPosition,
        onCommit: (position) => set({ position }),
      }),
      yawRow('방향', ops.yawOf(item.rotation), {
        onInput: (v) => turn(v, true),
        onCommit: turn,
      }),
      byAxis
        ? vectorRow('크기', {
            value: item.scale,
            names: ['크기 X', '크기 Y', '크기 Z'],
            keys: ['sX', 'sY', 'sZ'],
            step: 0.05,
            min: 0.01,
            max: 100,
            clamp: ops.clampScale,
            onCommit: (scale) => set({ scale }),
          })
        : scaleRow('크기', item.scale[0], {
            onInput: (v) => set({ scale: [v, v, v] }, true),
            onCommit: (v) => set({ scale: [v, v, v].map(ops.clampScale) }),
          }),
      PropertyRow({
        label: '비율',
        children: [
          Segmented({
            label: '크기 비율',
            key: 'axes',
            size: 'sm',
            value: byAxis ? 'free' : 'locked',
            options: [
              { value: 'locked', label: '고정' },
              { value: 'free', label: '축별 크기' },
            ],
            onChange(v) {
              editor.state.fold(fold, v === 'free')
              if (v === 'locked' && !uniform)
                set({ scale: item.scale.map(() => item.scale[0]) })
            },
          }),
        ],
      }),
    ],
  })
}

function look(item, editor, set) {
  const allowed = editor.items.options(item.kind)
  const anyColor = allowed.colors.includes('*')
  const original = (field, subject) =>
    item[field] !== 'original' && {
      from: MODEL,
      subject,
      onReset: () => set({ [field]: 'original' }),
    }
  return PanelSection({
    title: '겉모습',
    children: [
      PropertyRow({
        label: '색',
        stack: true,
        override: original('color', '색'),
        children: [
          SwatchPicker({
            label: '가구 색',
            value: item.color,
            colors: anyColor ? ['original', ...palette] : allowed.colors,
            allowCustom: anyColor,
            onPreview: (color) => set({ color }, true),
            onChange: (color) => set({ color }),
          }),
        ],
      }),
      PropertyRow({
        label: '광택',
        override: original('finish', '광택'),
        children: [
          Segmented({
            label: '표면',
            key: 'finish',
            size: 'sm',
            value: item.finish,
            options: Object.entries(ops.finishNames)
              .filter(([value]) => allowed.finishes.includes(value))
              .map(([value, label]) => ({ value, label })),
            onChange: (finish) => set({ finish }),
          }),
        ],
      }),
    ],
  })
}
