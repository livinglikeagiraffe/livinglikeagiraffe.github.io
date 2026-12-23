import {
  Button,
  IconButton,
  Menu,
  PanelNote,
  PanelSection,
  PropertyRow,
  Select,
  TextArea,
  TextInput,
} from '../../ds/index.js'
import * as ops from '../edit-ops.js'
import {
  links,
  objectActions,
  placeRows,
  titleInput,
  vectorRow,
} from './shared.js'

// 방 카드, 행사 페이지 and 클릭 영역: what visitors read and press.

const short = (max) => (v) =>
  v.length > max ? max + '자 이내로 입력하세요.' : null
const stacked = (label, control) =>
  PropertyRow({ label, stack: true, children: [control] })

export function cardInspector(room, editor) {
  const { content } = editor
  const card = content.card(room.id)
  const shown = content.tour().find((r) => r.id === room.id)
  const page = shown.pages[0]
  const set = (key) => (v) => content.setCard(room.id, key, v.trim())
  return {
    header: {
      title: room.label,
      description: '방문자가 방을 둘러볼 때 보는 카드입니다.',
    },
    body: [
      PanelSection({
        title: '글',
        children: [
          stacked(
            '제목',
            TextInput({
              label: '카드 제목',
              key: 'card-title',
              size: 'sm',
              value: card.title ?? '',
              placeholder: page?.title || room.label,
              validate: short(100),
              onCommit: set('title'),
            }),
          ),
          stacked(
            '한 줄 소개',
            TextArea({
              label: '카드 한 줄 소개',
              key: 'card-summary',
              rows: 2,
              value: card.summary ?? '',
              placeholder: page?.summary || '공간 둘러보기',
              validate: short(200),
              onCommit: set('summary'),
            }),
          ),
          PanelNote('비워 두면 흐리게 보이는 글이 대신 나옵니다.'),
        ],
      }),
      PanelSection({
        title: '여는 행사',
        children: [
          Select({
            label: '카드 행사',
            key: 'card-page',
            size: 'sm',
            value: card.page ?? '',
            options: [
              { value: '', label: '이 방에 연결된 행사 모두' },
              ...content
                .stories()
                .map((p) => ({ value: p.id, label: p.title })),
            ],
            onChange: set('page'),
          }),
        ],
      }),
    ],
  }
}

export function pageInspector(page, editor) {
  const { content } = editor
  const set = (key) => (v) => content.patchPage(page.id, { [key]: v })
  const linked = content.linkedSpots(page.id)
  return {
    header: {
      title: titleInput('제목', page.title, set('title')),
      actions: [
        IconButton({
          icon: 'external',
          label: '초안으로 새 창에서 보기',
          size: 'sm',
          key: 'open-page',
          onClick: () => content.openPage(page.id),
        }),
        ...objectActions(editor, { remove: '페이지 삭제' }),
      ],
    },
    body: [
      PanelSection({
        title: '내용',
        children: [
          stacked(
            '개요',
            TextArea({
              label: '개요',
              key: 'summary',
              rows: 3,
              value: page.summary,
              validate: short(500),
              onCommit: set('summary'),
            }),
          ),
          stacked(
            '본문',
            TextArea({
              label: '본문',
              key: 'body',
              rows: 12,
              value: page.body,
              validate: short(16000),
              onCommit: set('body'),
            }),
          ),
          stacked(
            '원문 주소',
            TextInput({
              label: '원문 주소',
              key: 'page-url',
              type: 'url',
              size: 'sm',
              placeholder: 'https://',
              value: page.url,
              validate: (v) => ops.urlError(v, { optional: true }),
              onCommit: set('url'),
            }),
          ),
        ],
      }),
      PanelSection({
        title: '이 페이지를 여는 곳',
        action: spotMenu(page, editor),
        children: linked.length
          ? links(
              editor,
              linked.map((s) => ({ type: 'spot', id: s.id })),
            )
          : [PanelNote('방이나 가구에 클릭 영역을 붙이면 여기로 이어집니다.')],
      }),
    ],
  }
}

function spotMenu(page, editor) {
  const items = (rows, icon) =>
    rows.map((r) => ({
      label: r.label,
      hint: r.room && editor.roomName(r.room),
      icon,
      onSelect: () => editor.content.addSpot(r.id, page.id),
    }))
  return Menu({
    trigger: IconButton({
      icon: 'add',
      label: '클릭 영역 추가',
      size: 'sm',
      key: 'add-page-spot',
    }),
    label: '이 페이지를 여는 클릭 영역 추가',
    width: 'sm',
    placement: 'top-end',
    sections: () => [
      { heading: '방에 붙이기', items: items(editor.rooms, 'room') },
      {
        heading: '가구에 붙이기',
        items: items(editor.layout.items, 'furniture'),
      },
    ],
  }).element
}

export function spotInspector(spot, editor) {
  const { content, layout, state } = editor
  const set = (values) => content.patchSpot(spot.id, values)
  const external = spot.action.type === 'url'
  const linking = external || state.get('addressing') === spot.id
  return {
    header: {
      title: titleInput('표시 이름', spot.label, (label) => set({ label })),
      actions: objectActions(editor, { remove: '삭제' }),
    },
    body: [
      PanelSection({
        title: '누르면',
        children: [
          Select({
            label: '연결 대상',
            key: 'dest',
            size: 'sm',
            value: linking ? '__url' : spot.action.page,
            options: [
              ...layout.pages.map((p) => ({
                value: p.id,
                label: '페이지 · ' + p.title,
              })),
              { value: '__url', label: '외부 링크 열기' },
              { value: '__new', label: '새 페이지 만들어 연결' },
            ],
            onChange: (v) =>
              content.linkSpot(spot.id, { __url: 'url', __new: 'new' }[v] ?? v),
          }),
          linking
            ? TextInput({
                label: '외부 주소',
                key: 'url',
                type: 'url',
                size: 'sm',
                placeholder: 'https://',
                value: external ? spot.action.url : '',
                validate: (v) => ops.urlError(v),
                onCommit: (url) => set({ action: { type: 'url', url } }),
              })
            : Button({
                label: '페이지 편집',
                icon: 'page',
                size: 'sm',
                wide: true,
                key: 'edit-page',
                onClick: () =>
                  editor.select({ type: 'page', id: spot.action.page }),
              }),
        ],
      }),
      PanelSection({
        title: '위치와 범위',
        children: [
          PropertyRow({
            label: '붙은 곳',
            children: [
              Select({
                label: '기준 방 또는 가구',
                key: 'anchor-select',
                size: 'sm',
                value: spot.anchor,
                options: [
                  ...editor.rooms.map((r) => ({
                    value: r.id,
                    label: r.label,
                    group: '방',
                  })),
                  ...layout.items.map((i) => ({
                    value: i.id,
                    label: i.label,
                    group: '가구',
                  })),
                ],
                onChange: (anchor) => set({ anchor }),
              }),
            ],
          }),
          ...placeRows({
            value: spot.position,
            names: ['상대 위치 X', '상대 위치 높이', '상대 위치 Z'],
            keys: ['p0', 'p1', 'p2'],
            clamp: ops.clampPosition,
            onCommit: (position) => set({ position }),
          }),
          vectorRow('범위', {
            value: spot.size,
            names: ['클릭 범위 W', '클릭 범위 H', '클릭 범위 D'],
            letters: ['W', 'H', 'D'],
            keys: ['z0', 'z1', 'z2'],
            min: 0.01,
            max: 100,
            clamp: ops.clampScale,
            onCommit: (size) => set({ size }),
          }),
        ],
      }),
    ],
  }
}
