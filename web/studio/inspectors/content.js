import {
  Button,
  FileButton,
  el,
  storyCover,
  storyFields,
  storyMedia,
  storyPoster,
  IconButton,
  Menu,
  PanelNote,
  PanelSection,
  PropertyRow,
  Select,
  TextArea,
  TextInput,
} from '../../ds/index.js'
import { originalOf } from '../../room-stories.js'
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

function dateError(value) {
  const iso = value.replaceAll('.', '-')
  const date = new Date(iso)
  return /^\d{4}\.\d{2}\.\d{2}$/.test(value) &&
    Number.isFinite(date.valueOf()) &&
    date.toISOString().slice(0, 10) === iso
    ? null
    : '2026.05.11처럼 실제 행사 날짜를 입력하세요.'
}

function eventDetails(page, content) {
  const commit = (key) => (value) => content.setArticle(page, key, value)
  const line = (label, key, validate, type = 'text') =>
    stacked(
      label,
      TextInput({
        label,
        key,
        size: 'sm',
        value: page[key],
        type,
        validate,
        onCommit: commit(key),
      }),
    )
  return PanelSection({
    title: '행사 정보',
    children: [
      line('행사 날짜', 'date', dateError),
      line('장소', 'venue', short(150)),
      stacked(
        '만든 사람들',
        TextArea({
          label: '만든 사람들',
          key: 'credits',
          rows: 6,
          value: page.credits,
          validate: short(6000),
          onCommit: commit('credits'),
        }),
      ),
      PanelNote(
        '한 줄에 ‘기획 | 김리라’처럼 역할과 이름을 적으세요. @계정은 인스타그램으로 연결됩니다.',
      ),
      line(
        '추가 원문 주소',
        'extraUrl',
        (v) => ops.urlError(v, { optional: true }),
        'url',
      ),
      PanelNote('현장 사진 아래에 표시합니다. 비워 두면 링크를 숨깁니다.'),
    ],
  })
}

const picture = (src, alt, ...actions) =>
  el(
    'div',
    { class: 'studio-story-photo' },
    src && el('img', { src, alt, loading: 'lazy' }),
    ...actions,
  )

function photoSections(page, content) {
  const draft = { draft: true }
  const disabled = content.uploading
  const choose = (label, section, entries, index) =>
    FileButton({
      label,
      disabled,
      key: 'photo:' + section + ':' + (index ?? 'add'),
      accept: 'image/jpeg,image/png,image/webp',
      onFile: (file) => content.addPhoto(page, section, file, entries, index),
    })
  const restore = (label, key) =>
    Button({
      label,
      icon: 'reset',
      size: 'sm',
      variant: 'ghost',
      disabled,
      key: 'restore:' + key,
      onClick: () => content.resetPhotos(page, key),
    })
  const poster = storyPoster(page, draft)
  function album(key, label) {
    const entries = storyMedia(page, key, draft)
    const rows = []
    entries.forEach(({ media }, index) => {
      if (media.type !== 'image') return
      const name = label + ' ' + (rows.length + 1)
      rows.push(
        picture(
          media.preview,
          name,
          choose(name + ' 교체', key, entries, index),
          IconButton({
            label: name + ' 삭제',
            icon: 'delete',
            size: 'sm',
            disabled,
            key: 'remove:' + key + ':' + index,
            onClick: () => content.removePhoto(page, key, entries, index),
          }),
        ),
      )
    })
    const videos = entries.length - rows.length
    return PanelSection({
      title: label,
      meta: rows.length + '장' + (videos ? ' · 영상 ' + videos + '개' : ''),
      children: [
        entries.length < 50
          ? choose(label + ' 추가', key, entries)
          : PanelNote(
              '사진과 영상을 합해 50개입니다. 사진을 빼면 더 넣을 수 있습니다.',
            ),
        disabled && PanelNote('사진을 올리고 있습니다.'),
        videos > 0 && PanelNote('영상은 원래 순서대로 유지됩니다.'),
        ...rows,
        page.date && page.article?.[key] && restore(label + ' 원본 복원', key),
      ],
    })
  }
  return [
    PanelSection({
      title: '대표 이미지',
      meta: page.article?.cover ? '직접 지정' : '기본 이미지',
      children: [
        PanelNote(
          '행사 목록과 글 첫 화면에 쓰는 사진입니다. 포스터와 본문 사진은 그대로 유지됩니다.',
        ),
        picture(
          storyCover(page, draft),
          '대표 이미지',
          choose(
            page.article?.cover ? '대표 이미지 교체' : '대표 이미지 지정',
            'cover',
          ),
        ),
        disabled && PanelNote('사진을 올리고 있습니다.'),
        page.article?.cover && restore('대표 이미지 해제', 'cover'),
        PanelNote(
          'JPG, PNG, WebP 사진을 한 장씩 선택하세요. 32MB까지 자동으로 크기를 맞춥니다.',
        ),
      ],
    }),
    PanelSection({
      title: '포스터',
      children: [
        picture(
          poster,
          '포스터',
          choose(poster ? '포스터 교체' : '포스터 추가', 'poster'),
        ),
        disabled && PanelNote('사진을 올리고 있습니다.'),
        page.article?.poster &&
          restore(page.date ? '포스터 원본 복원' : '포스터 삭제', 'poster'),
      ],
    }),
    page.date && album('intro', '소개 사진'),
    album('gallery', '현장 사진'),
  ]
}

export function pageInspector(entity, editor) {
  const { content } = editor
  const page = storyFields(content.page(entity.id))
  const original = originalOf(entity.id)
  const set = (key) => (v) => content.patchPage(page, { [key]: v })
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
        ...(original ? [] : objectActions(editor, { remove: '페이지 삭제' })),
      ],
    },
    body: [
      PanelSection({
        title: '내용',
        action:
          original && editor.layout.pages.some((p) => p.id === page.id)
            ? Button({
                label: '원본 글 복원',
                icon: 'reset',
                size: 'sm',
                variant: 'ghost',
                key: 'restore-text',
                disabled: content.uploading,
                onClick: () => content.restoreText(storyFields(original)),
              })
            : undefined,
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
          original &&
            PanelNote(
              '개요는 카드에 쓰입니다. 본문 첫 줄은 소제목, 빈 줄은 문단 구분입니다.',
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
      original && eventDetails(page, content),
      ...photoSections(page, content),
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
              ...content.stories().map((p) => ({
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
