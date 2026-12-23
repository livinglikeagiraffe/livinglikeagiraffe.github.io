import {
  Button,
  PanelNote,
  PanelSection,
  PropertyRow,
  Segmented,
  Slider,
  Toggle,
} from '../../ds/index.js'
import { clayDefaults, clayPresets, clayScopes } from '../../clay-field.js'
import { claySurfaceSettings } from '../../../shared/clay-motion.mjs'
import { entityTypes } from '../entities.js'
import { motionRows, speedRow } from './motion-rows.js'
import { claySection, clayRows, spotsSection } from './shared.js'

// 월드 and 방: the scopes that hold other things. What a room contains is in
// the list on the left; the inspector only has what belongs to the room.

const scopeNames = { world: '방', objects: '가구', characters: '캐릭터' }

export function worldInspector(_, editor) {
  return {
    header: {
      title: '월드',
      description: '여기서 정한 값을 모든 방과 물건이 따릅니다.',
      path: undefined,
    },
    body: [
      claySections(editor),
      surfaceSection(editor),
      characterSection(editor),
      lightSection(editor),
    ],
  }
}

function claySections(editor) {
  const defaults = clayDefaults(editor.layout)
  const own = Object.keys(editor.layout.overrides?.clay ?? {}).filter((id) =>
    Object.keys(entityTypes).some(
      (type) =>
        entityTypes[type].clayScope && editor.entities.exists({ type, id }),
    ),
  ).length
  return PanelSection({
    title: '점토 질감',
    meta: own ? '따로 정한 ' + own + '개 제외' : undefined,
    children: [
      ...Object.keys(clayScopes).flatMap((scope) =>
        clayRows(editor, {
          key: 'clay-' + scope,
          label: scopeNames[scope],
          name: scopeNames[scope] + ' 점토 질감',
          value: defaults[scope] ?? clayPresets.original,
          set: (value, temporary) =>
            editor.world.setClayDefault(scope, value, temporary),
        }),
      ),
      PanelNote('방의 질감은 아직 편집 화면에서만 보입니다.'),
    ],
  })
}

function surfaceSection(editor) {
  const value = claySurfaceSettings(editor.layout.defaults?.clayMotion)
  const set = (patch, temporary) =>
    editor.world.setClayMotion({ ...value, ...patch }, temporary)
  const slider = (label, name, prop) =>
    PropertyRow({
      label,
      children: [
        Slider({
          key: 'clay-' + prop,
          label: name,
          min: 0,
          max: 100,
          value: value[prop] ?? 0,
          format: (v) => v + '%',
          onInput: (v) => set({ [prop]: v }, true),
          onCommit: (v) => set({ [prop]: v }),
        }),
      ],
    })
  return PanelSection({
    title: '점토 표면',
    children: [
      slider('빗금', '빗금 질감', 'hatch'),
      Toggle({
        label: '꿈틀거림',
        key: 'clay-motion-enabled',
        wide: true,
        pressed: value.enabled,
        onChange: (enabled) => set({ enabled }),
      }),
      value.enabled && slider('강도', '꿈틀거림 전체 강도', 'strength'),
      value.enabled &&
        PropertyRow({
          label: '방식',
          children: [
            Segmented({
              label: '움직임 방식',
              key: 'clay-motion-style',
              size: 'sm',
              value: value.style,
              options: [
                { value: 'surface', label: '표면마다' },
                { value: 'screen', label: '화면 전체' },
              ],
              onChange: (style) => set({ style }),
            }),
          ],
        }),
    ],
  })
}

function characterSection(editor) {
  const value = editor.layout.defaults?.character ?? {}
  const set = editor.world.setCharacterDefault
  return PanelSection({
    title: '캐릭터 기본 동작',
    children: [
      ...motionRows(editor, {
        prefix: '기본',
        key: 'character-default',
        motion: value.motion ?? null,
        order: value.order ?? 'sequence',
        empty: '동작이 없으면 서 있습니다.',
        onMotion: (v) => set('motion', v),
        onOrder: (v) => set('order', v),
      }),
      speedRow({
        label: '기본 동작 속도',
        key: 'character-default-speed',
        value: value.speed ?? 1,
        set: (v, temporary) => set('speed', v, temporary),
      }),
    ],
  })
}

// Only when there is something to put back.
function lightSection(editor) {
  const count = editor.lights.changedSources
  if (!count) return null
  return PanelSection({
    title: '조명',
    children: [
      PanelNote('Blender에서 온 조명 ' + count + '개를 고쳤습니다.'),
      Button({
        label: '모두 원본값으로',
        icon: 'reset',
        size: 'sm',
        key: 'reset-lights',
        onClick: () => editor.lights.resetAll(),
      }),
    ],
  })
}

export function roomInspector(room, editor) {
  const card = editor.content.tour().find((r) => r.id === room.id)
  return {
    header: { title: room.label },
    body: [
      PanelSection({
        title: '방 카드',
        children: [
          PropertyRow({
            label: '제목',
            value: card.title || card.pages[0]?.title || room.label,
          }),
          Button({
            label: '카드 편집',
            icon: 'card',
            size: 'sm',
            wide: true,
            key: 'edit-card',
            onClick: () => editor.select({ type: 'card', id: room.id }),
          }),
        ],
      }),
      claySection(editor),
      spotsSection(editor, room.id),
    ],
  }
}
