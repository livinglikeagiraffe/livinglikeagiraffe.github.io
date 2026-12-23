import { accessoryGroups } from '../../../shared/wear-groups.mjs'
import { giraffeDimensions } from '../../../shared/giraffe-proportions.mjs'
import { wearColor, wearColorParts } from '../../../shared/wear-colors.mjs'
import { wearFits } from '../../../shared/wear-fits.mjs'
import { slotted, wearCategories } from '../../../shared/wear-slots.mjs'
import {
  AssetGrid,
  Button,
  Callout,
  EmptyState,
  FileButton,
  PanelNote,
  PanelSection,
  PropertyRow,
  Segmented,
  Slider,
  SwatchPicker,
  Tabs,
} from '../../ds/index.js'
import { motionRows, speedRow } from './motion-rows.js'
import { MODEL, meters, percent, titleInput } from './shared.js'

// 캐릭터 편집: how a character looks and moves, while the canvas shows it
// alone. Where it stands, its route and its page stay in character.js. A new
// kind of setting is one more entry in `tabs`.

const tabs = [
  { id: 'look', label: '생김새', build: lookTab },
  { id: 'motion', label: '동작', build: motionTab },
  { id: 'wear', label: '의상', build: wearTab },
]

// Body dimensions grouped as an operator reads a character: head, then body.
const bodyKeys = ['head', 'ears', 'muzzle', 'neck', 'body', 'legs']

// Dyes for clothes.
const clothColors = [
  '#f2efe6',
  '#d9c3a5',
  '#e0b44c',
  '#c94f3d',
  '#884422',
  '#6b4a35',
  '#5f7f45',
  '#226655',
  '#3d5a80',
  '#2b2b3a',
]

/** The inspector while the canvas shows character `c` alone. */
export function figureInspector(c, editor) {
  const model = editor.characters.model(c)
  const tab = tabs.find((t) => t.id === editor.state.get('editorTab'))
  return {
    header: {
      title: titleInput('캐릭터 이름', c.label, (label) =>
        editor.characters.patch(c.id, { label }),
      ),
    },
    body: [
      Tabs({
        label: '캐릭터 설정',
        value: tab.id,
        items: tabs.map(({ id, label }) => ({ id, label })),
        onChange: (editorTab) => editor.state.set({ editorTab }),
      }),
      ...tab.build(c, editor, model),
    ],
  }
}

// ---- 생김새 ----
function lookTab(c, editor, model) {
  return [
    PanelSection({
      title: '모델',
      children: [
        AssetGrid({
          label: '자료실의 모델',
          mode: 'one',
          key: 'figure-model',
          items: editor.library.models.map((m) => ({
            value: m.id,
            label: m.name,
            icon: 'character',
            picture: editor.stage.modelPicture(m),
            selected: m.id === model?.id,
          })),
          onPick: (id) =>
            id !== model?.id && editor.characters.setModel(c.id, id),
        }),
        !model &&
          Callout({
            tone: 'warning',
            message:
              '이 캐릭터의 모델을 열 수 없습니다. 자료실에서 지워졌거나 파일이 손상되었습니다. 다른 모델을 고르세요.',
          }),
      ],
    }),
    bodySection(c, editor, model),
  ]
}

function bodySection(c, editor, model) {
  const { characters, stage } = editor
  const slider = ({
    label,
    name = label,
    key,
    value,
    min,
    max,
    format,
    reset,
    set,
  }) =>
    PropertyRow({
      label,
      override: value !== 1 && { from: MODEL, subject: label, onReset: reset },
      children: [
        Slider({
          label: name,
          key,
          min: Math.round(100 * min),
          max: Math.round(100 * max),
          step: key === 'figure-scale' ? 5 : 1,
          value: Math.round(100 * value),
          format,
          onInput: (v) => set(v / 100, true),
          onCommit: (v) => set(v / 100),
        }),
      ],
    })
  const setScale = (scale, temporary) =>
    characters.patch(c.id, { scale }, temporary)
  const shapes = stage.proportions(c.id)
  const values = c.proportions ?? {}
  const loading = stage.characterState(c) === 'loading'
  return PanelSection({
    title: '체형',
    children: [
      slider({
        label: '키',
        name: '캐릭터 키',
        key: 'figure-scale',
        value: c.scale ?? 1,
        min: 0.25,
        max: 3,
        // The model's default height is 100%.
        format: (v) => (model ? meters((v / 100) * model.height) : v + '%'),
        reset: () => setScale(1),
        set: setScale,
      }),
      ...bodyKeys
        .filter((key) => shapes.includes(key))
        .map((key) =>
          slider({
            ...giraffeDimensions[key],
            key: 'giraffe-shape-' + key,
            value: values[key] ?? 1,
            format: (v) => v + '%',
            reset: () => characters.setProportion(c.id, key, null),
            set: (v, temporary) =>
              characters.setProportion(c.id, key, v, temporary),
          }),
        ),
      loading
        ? PanelNote('모델이 열리면 목, 머리, 다리도 조절할 수 있습니다.')
        : !shapes.length && PanelNote('이 모델은 키만 조절할 수 있습니다.'),
      shapes.some((key) => (values[key] ?? 1) !== 1) &&
        Button({
          label: '체형 모두 되돌리기',
          icon: 'reset',
          size: 'sm',
          variant: 'ghost',
          key: 'figure-reset',
          onClick: () => characters.resetProportions(c.id),
        }),
    ],
  })
}

// ---- 동작 ----
// What a character does where it stands; one with a route walks it instead.
function motionTab(c, editor) {
  if (c.route)
    return [
      EmptyState({
        title: '경로를 걷고 있습니다',
        description:
          '걷기 동작과 지점마다 할 동작은 배치한 캐릭터의 경로에서 정합니다.',
      }),
    ]
  const { characters } = editor
  const set = (values, temporary) => characters.patch(c.id, values, temporary)
  const effective = characters.motion(c)
  const override = (key, subject) =>
    c[key] !== undefined && {
      from: '월드',
      subject,
      onReset: () => characters.inherit(c.id, key),
    }
  const own = ['motion', 'order', 'speed'].some((k) => c[k] !== undefined)
  return [
    PanelSection({
      title: '제자리 동작',
      meta: own ? undefined : '월드 기본을 따름',
      children: [
        ...motionRows(editor, {
          prefix: '캐릭터',
          key: 'character',
          actor: c.id,
          model: characters.model(c)?.id,
          motion: effective.motion,
          order: effective.order,
          empty: '동작이 없으면 서 있습니다.',
          override,
          onMotion: (motion) => set({ motion }),
          onOrder: (order) => set({ order }),
        }),
        speedRow({
          label: '캐릭터 동작 속도',
          key: 'character-speed',
          value: effective.speed,
          override: override('speed', '속도'),
          set: (speed, temporary) => set({ speed }, temporary),
        }),
      ],
    }),
  ]
}

// ---- 의상 ----
// What is worn is marked in the grid itself; below it come the colour and fit
// of what is worn from the open category. What a pick takes off is decided by
// dressWith (wear-slots.mjs) alone.
function wearTab(c, editor, model) {
  const all = (model?.wearables ?? []).map(slotted)
  const upload =
    model &&
    !model.builtin &&
    FileButton({
      label: '옷 파일 올리기',
      accept: '.glb,model/gltf-binary',
      variant: 'ghost',
      key: 'figure-wear-file',
      onFile: (file) => editor.library.importFile(file, { target: model.id }),
    })
  if (!all.length)
    return [
      EmptyState({
        title: '입힐 옷이 없습니다',
        description: '옷이나 액세서리의 GLB 파일을 올리면 여기서 고릅니다.',
        actions: [upload].filter(Boolean),
      }),
    ]
  const worn = new Set(c.wear)
  const categories = wearCategories.filter((cat) =>
    all.some((w) => w.category === cat.id),
  )
  const category =
    categories.find((cat) => cat.id === editor.state.get('wearCategory')) ??
    categories[0]
  const garments = all.filter((w) => w.category === category.id)
  // Accessories cover only their own areas, so several can be worn.
  const groups =
    category.areas === null
      ? accessoryGroups(garments)
      : [{ id: category.id, label: category.label, items: garments }]
  return [
    PanelSection({
      title: '옷장',
      action: upload || undefined,
      children: [
        Segmented({
          label: '옷 카테고리',
          key: 'wear-category',
          size: 'sm',
          value: category.id,
          options: categories.map(({ id, label }) => ({ value: id, label })),
          onChange: (wearCategory) => editor.state.set({ wearCategory }),
        }),
        ...groups.flatMap(({ id, label, items }) => [
          groups.length > 1 && PanelNote(label),
          AssetGrid({
            label,
            // Pressing what is worn takes it off.
            mode: 'many',
            key: 'wear-' + id,
            items: items.map((w) => ({
              value: w.id,
              label: w.label,
              icon: 'character',
              picture: editor.stage.wearPicture(model, w),
              selected: worn.has(w.id),
            })),
            onPick: (wear, on) =>
              on
                ? editor.characters.wear(c.id, wear)
                : editor.characters.takeOff(c.id, [wear]),
          }),
        ]),
      ],
    }),
    ...garments
      .filter((w) => worn.has(w.id))
      .map((w) => garment(c, editor, w))
      .filter(Boolean),
  ]
}

/** Colours and fit of one worn garment; nothing when it has neither. */
function garment(c, editor, w) {
  const { characters } = editor
  const colors = wearColorParts(w).map((part) => {
    const color = wearColor(c.colors?.[w.id], part.id)
    const subject = w.label + ' ' + part.label
    const set = (value, temporary) =>
      characters.setWearColor(
        c.id,
        w.id,
        part.id,
        value === 'original' ? null : value,
        temporary,
      )
    return PropertyRow({
      label: part.label,
      stack: true,
      override: !!color && {
        from: MODEL,
        subject,
        onReset: () => set('original'),
      },
      children: [
        SwatchPicker({
          label: subject,
          key: 'wear-color-' + JSON.stringify([w.id, part.id]),
          value: color ?? 'original',
          colors: ['original', ...clothColors],
          allowCustom: true,
          customFallback: part.color,
          onPreview: (v) => set(v, true),
          onChange: set,
        }),
      ],
    })
  })
  const fits = (w.fits ?? []).map((key) => {
    const { label, min, max } = wearFits[key]
    const value = c.fit?.[w.id]?.[key] ?? 0
    const set = (v, temporary) =>
      characters.setWearFit(c.id, w.id, key, v, temporary)
    return PropertyRow({
      label,
      override: value !== 0 && {
        from: MODEL,
        subject: w.label + ' ' + label,
        onReset: () => set(null),
      },
      children: [
        Slider({
          label: w.label + ' ' + label,
          key: 'wear-fit-' + w.id + '-' + key,
          min,
          max,
          step: 0.05,
          value,
          format: (v) => (v > 0 ? '+' : '') + percent(v),
          onInput: (v) => set(v, true),
          onCommit: (v) => set(v),
        }),
      ],
    })
  })
  if (!colors.length && !fits.length) return null
  return PanelSection({ title: w.label, children: [...colors, ...fits] })
}
