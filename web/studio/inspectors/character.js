import {
  Button,
  Callout,
  PanelSection,
  PropertyRow,
  Select,
} from '../../ds/index.js'
import * as ops from '../edit-ops.js'
import { motionSummary } from './motion-rows.js'
import { routeSection } from './route.js'
import {
  claySection,
  meters,
  objectActions,
  placeRows,
  roomRow,
  titleInput,
  yawRow,
} from './shared.js'

// A placed character: where it stands, where it walks and what pressing it
// opens. How it looks and moves is set in 캐릭터 편집 (figure.js).

export function characterInspector(c, editor) {
  const set = (values, temporary) =>
    editor.characters.patch(c.id, values, temporary)
  return {
    header: {
      title: titleInput('캐릭터 이름', c.label, (label) => set({ label })),
      description: editor.characters.model(c)?.name,
      actions: objectActions(editor, {
        duplicate: '캐릭터 복제',
        remove: '캐릭터 삭제',
      }),
    },
    body: [
      editor.stage.characterState(c) === 'missing' &&
        Callout({
          tone: 'warning',
          message:
            '모델을 열 수 없습니다. 자료실에서 지워졌거나 파일이 손상되었습니다. 캐릭터 편집에서 다른 모델을 고르세요.',
        }),
      figureSummary(c, editor),
      placement(c, editor, set),
      routeSection(c, editor),
      PanelSection({
        title: '누르면',
        children: [
          Select({
            label: '누르면 열 행사 페이지',
            key: 'character-page',
            size: 'sm',
            value: c.page ?? '',
            options: [
              { value: '', label: '아무것도 열지 않음' },
              ...editor.content.stories().map((p) => ({
                value: p.id,
                label: p.title,
              })),
            ],
            onChange: (page) => set({ page: page || undefined }),
          }),
        ],
      }),
      claySection(editor),
    ],
  }
}

function figureSummary(c, editor) {
  const model = editor.characters.model(c)
  const worn = (model?.wearables ?? []).filter((w) => c.wear?.includes(w.id))
  const line = (label, value) => PropertyRow({ label, value })
  return PanelSection({
    title: '모습과 동작',
    children: [
      model && line('키', meters((c.scale ?? 1) * model.height)),
      line('의상', worn.map((w) => w.label).join(', ') || '없음'),
      line(
        '동작',
        c.route
          ? '경로를 걷는 중'
          : motionSummary(editor.characters.motion(c).motion),
      ),
      Button({
        label: '캐릭터 편집',
        icon: 'character',
        size: 'sm',
        wide: true,
        key: 'look-edit',
        onClick: () => editor.characters.openEditor(c.id),
      }),
    ],
  })
}

const placement = (c, editor, set) =>
  PanelSection({
    title: '배치',
    children: [
      roomRow(editor, '캐릭터가 있는 방', c.room, (room) =>
        editor.characters.place(c.id, { room }),
      ),
      ...placeRows({
        lift: editor.characters.lift(c),
        value: c.position,
        names: ['캐릭터 위치 X', '캐릭터 높이', '캐릭터 위치 Z'],
        keys: ['cx', 'cy', 'cz'],
        step: 0.05,
        clamp: ops.clampPosition,
        onCommit: (position) => editor.characters.place(c.id, { position }),
      }),
      yawRow('캐릭터 방향', ops.wrapAngle(c.yaw), {
        onInput: (yaw) => set({ yaw }, true),
        onCommit: (yaw) => set({ yaw }),
      }),
      PropertyRow({
        label: '장면에서',
        children: [
          Button({
            label: '자리 고르기',
            icon: 'pointer',
            size: 'sm',
            key: 'character-place',
            disabled: editor.modes.is('place', c.id),
            onClick: () => editor.characters.startPlacing(c.id),
          }),
        ],
      }),
    ],
  })
