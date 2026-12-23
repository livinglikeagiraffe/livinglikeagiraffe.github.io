import {
  lightKinds,
  lightWithDefaults,
} from '../../../shared/studio-lights.mjs'
import {
  Button,
  PanelNote,
  NumberInput,
  PanelSection,
  PropertyRow,
  Segmented,
  Slider,
  SwatchPicker,
  Toggle,
} from '../../ds/index.js'
import { objectActions, roomRow, titleInput, vectorRow } from './shared.js'

const axes = ['X', 'Y', 'Z']

/**
 * Keeps the numbers in step with a canvas drag without rebuilding the
 * inspector or moving keyboard focus. The final edit rebuilds it as usual.
 */
export function showLightPosition(panel, position) {
  axes.forEach((axis, n) => {
    const field = panel.querySelector('input[data-key="light-' + axis + '"]')
    if (field) field.value = position[n]
  })
}

export function lightInspector(row, editor) {
  const { lights } = editor
  const light = lightWithDefaults(row)
  const kind = lightKinds[light.shape.type]
  const source = lights.isSource(light.id)
  const set = (values, temporary) => lights.set(light.id, values, temporary)
  // A Blender light keeps its original values until someone changes one.
  const original = (field, subject) =>
    lights.changed(light.id, field) && {
      from: 'Blender 원본',
      subject,
      onReset: () => lights.reset(light.id, field),
    }
  const parts = { light, editor, set, source, original }
  return {
    header: {
      title: source
        ? light.label
        : titleInput('조명 이름', light.label, (label) => set({ label })),
      description: source ? 'Blender 이름 ' + light.fileName : kind.label,
      actions: source ? [] : objectActions(editor, { remove: '조명 삭제' }),
    },
    body: [
      beam(parts),
      placement(parts),
      source &&
        lights.changed(light.id) &&
        PanelSection({
          title: '원본',
          children: [
            Button({
              label: '원본값 복원',
              icon: 'reset',
              size: 'sm',
              key: 'light-reset',
              onClick: () => lights.reset(light.id),
            }),
          ],
        }),
    ],
  }
}

function beam({ light, set, source, original }) {
  const { shape } = light
  const slider = (label, name, prop, max, unit, factor = 1) =>
    PropertyRow({
      label,
      children: [
        Slider({
          label: name,
          key: prop,
          min: prop === 'angle' ? 1 : 0,
          max,
          value: shape[prop] * factor,
          format: (v) => Math.round(v) + unit,
          onInput: (v) => set({ shape: { [prop]: v / factor } }, true),
          onCommit: (v) => set({ shape: { [prop]: v / factor } }),
        }),
      ],
    })
  const side = (label, prop) =>
    NumberInput({
      label: '면광원 ' + label,
      prefix: label,
      suffix: 'm',
      key: prop,
      min: 0.01,
      max: 100,
      step: 0.1,
      value: shape[prop],
      onCommit: (v) => set({ shape: { [prop]: v } }),
    })
  return PanelSection({
    title: '빛',
    children: [
      Toggle({
        label: '조명 켜기',
        key: 'light-enabled',
        wide: true,
        pressed: light.enabled,
        onChange: (enabled) => set({ enabled }),
      }),
      PropertyRow({
        label: '밝기',
        override: original('energy', '밝기'),
        children: [
          Slider({
            label: '조명 출력',
            key: 'energy',
            min: 0,
            max: source
              ? Math.max(20000, Math.ceil(light.energy / 10000) * 10000)
              : 10000,
            value: light.energy,
            exact: {
              label: '정확한 조명 출력',
              unit: 'W',
              key: 'watts',
              max: source ? 10000000 : 10000,
            },
            onInput: (energy) => set({ energy }, true),
            onCommit: (energy) => set({ energy }),
          }),
        ],
      }),
      PropertyRow({
        label: '색',
        override: original('color', '빛 색상'),
        children: [
          SwatchPicker({
            label: '조명 색',
            value: light.color,
            colors: ['#ffffff', '#ffd9aa', '#ffc18a', '#cce4ff', '#b7c7ff'],
            customLabel: '직접 고른 조명 색',
            allowCustom: true,
            onPreview: (color) => set({ color }, true),
            onChange: (color) => set({ color }),
          }),
        ],
      }),
      !source &&
        shape.type === 'spot' &&
        slider('각도', '빔 각도', 'angle', 180, '°'),
      !source &&
        shape.type === 'spot' &&
        slider('부드러움', '가장자리 부드러움', 'blend', 100, '%', 100),
      !source &&
        shape.type === 'area' &&
        PropertyRow({
          label: '크기',
          children: [side('폭', 'width'), side('높이', 'height')],
        }),
    ],
  })
}

function placement({ light, editor, set, source, original }) {
  const { lights, state, modes } = editor
  const picking = modes.is('light') ? modes.current.does : null
  const turns = light.shape.type !== 'point'
  const pick = (does, label, icon) =>
    Button({
      label,
      icon,
      size: 'sm',
      key: 'light-pick-' + does,
      disabled: picking === does,
      onClick: () => lights.pick(light.id, does),
    })
  return PanelSection({
    title: '배치',
    children: [
      !source &&
        roomRow(editor, '조명 위치 기준 방', light.room, (room) =>
          lights.moveToRoom(light.id, room),
        ),
      vectorRow(
        '위치',
        {
          value: light.position,
          names: axes.map((axis) => '조명 위치 ' + axis),
          keys: axes.map((axis) => 'light-' + axis),
          min: -10000,
          max: 10000,
          clamp: (v) => v,
          onCommit: (position) => set({ position }),
        },
        { override: original('position', '위치') },
      ),
      turns &&
        PropertyRow({
          label: '손잡이',
          override: original('rotation', '방향'),
          children: [
            Segmented({
              label: '조명 조작 도구',
              key: 'light-transform',
              size: 'sm',
              value: state.get('lightTool'),
              options: [
                { value: 'move', label: '이동' },
                { value: 'rotate', label: '회전' },
              ],
              onChange: lights.setTool,
            }),
          ],
        }),
      PropertyRow({
        label: '장면에서',
        children: [
          pick('move', '위치 지정', 'move'),
          turns && pick('aim', '비출 곳 지정', 'pointer'),
        ].filter(Boolean),
      }),
      !light.room && PanelNote('방에 속하지 않고 월드 전체를 비춥니다.'),
    ],
  })
}
