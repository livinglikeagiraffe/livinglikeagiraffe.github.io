import {
  Button,
  FileButton,
  el,
  uploadedStoryPhoto,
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
import {
  emptyRecord,
  profileUrl,
  recordForForm,
} from '../../../shared/story-record.mjs'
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
              placeholder: shown.summary || page?.summary || '공간 둘러보기',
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

function recordSections(page, editor, original) {
  const { content, state } = editor
  const form = recordForForm(page)
  const update = (fn) => content.editRecord(page, fn)
  const edit = (idx, fn) => update((r) => fn(idx == null ? r : r.events[idx]))
  const action = (label, key, onClick, disabled = false) =>
    Button({ label, key, size: 'sm', variant: 'ghost', onClick, disabled })
  const drop = (label, key, onClick) =>
    IconButton({
      icon: 'delete',
      label,
      key,
      size: 'sm',
      onClick,
      disabled: content.uploading,
    })
  const fold = (id, title, children, open = false, meta, tool) => {
    const key = 'record:' + page.id + ':' + id
    return PanelSection({
      title,
      key,
      meta,
      open: state.isOpen(key, open),
      onToggle: (v) => state.fold(key, v),
      action: tool,
      children,
    })
  }
  function field(
    label,
    key,
    value,
    commit,
    max,
    placeholder = '',
    rows = 0,
    link = false,
  ) {
    const validate = link
      ? (v) => ops.urlError(profileUrl(v), { optional: true })
      : short(max)
    const props = {
      label,
      key,
      value,
      placeholder,
      validate,
      onCommit: (v) => commit(link ? profileUrl(v) : v),
    }
    return stacked(
      label,
      rows ? TextArea({ ...props, rows }) : TextInput({ ...props, size: 'sm' }),
    )
  }
  const coverAndPhotos = photoSections(page, content, state)
  const base = PanelSection({
    title: '기본 정보',
    children: [
      field(
        '카드 한 줄 소개',
        'summary',
        page.summary,
        (summary) => content.patchPage(page, { summary }),
        500,
        '목록에 표시할 한 문장',
        2,
      ),
      PanelNote(
        '입력 후 다른 곳을 누르면 초안에 저장됩니다. 빈 항목은 목차에서 빠집니다.',
      ),
    ],
  })
  function fields(section, index) {
    const prefix = index == null ? 'main' : 'event-' + index
    const item = (label, name, max, message = '', rows = 0) =>
      field(
        label,
        prefix + ':' + name,
        section[name],
        (v) =>
          edit(index, (s) => {
            s[name] = v
          }),
        max,
        message,
        rows,
      )
    return [
      ...(index == null ? [] : [item('행사명', 'title', 100, '행사 이름')]),
      item('행사 날짜', 'date', 50, '2026.11.21–22'),
      item('장소', 'venue', 150, '장소 이름'),
      item(
        index == null ? '소개 글' : '협력 내용',
        'intro',
        16000,
        index == null
          ? '행사 취지와 주요 프로그램을 두세 문장으로 소개하세요.'
          : '어떤 도움을 받았는지 적으세요.',
        index == null ? 6 : 3,
      ),
    ]
  }
  function rows(section, index, type) {
    const prefix = (index == null ? 'main' : 'event-' + index) + ':' + type
    const people = type === 'people'
    const kind = people ? (index == null ? '참여진' : '후원사') : '출처'
    const items = section[type]
    const add = () => {
      const next = items.length
      edit(index, (s) =>
        s[type].push(
          people ? { role: '', name: '', url: '' } : { label: '', url: '' },
        ),
      )
      state.focusOn(prefix + ':' + next + ':' + (people ? 'role' : 'label'))
    }
    const controls = items.map((entry, i) => {
      const key = prefix + ':' + i
      const cell = (label, name, max, placeholder, link = false) =>
        field(
          label,
          key + ':' + name,
          entry[name],
          (v) =>
            edit(index, (s) => {
              s[type][i][name] = v
            }),
          max,
          placeholder,
          0,
          link,
        )
      return el(
        'div',
        { class: 'studio-record-row' },
        el(
          'div',
          { class: 'studio-record-head' },
          el('strong', {}, kind + ' ' + (i + 1)),
          drop(kind + ' ' + (i + 1) + ' 삭제', key + ':delete', () =>
            edit(index, (s) => s[type].splice(i, 1)),
          ),
        ),
        ...(people
          ? [
              cell(
                index == null ? '역할' : '지원 항목',
                'role',
                80,
                index == null ? '기획, 사진, DJ' : '후원, 장소 제공',
              ),
              cell(
                index == null ? '이름' : '후원사 이름',
                'name',
                160,
                '화면에 보일 이름',
              ),
            ]
          : [cell('출처 제목', 'label', 120, '예) 행사 현장 기록')]),
        cell(
          people ? '계정 또는 링크' : '출처 주소',
          'url',
          2048,
          people ? '@계정 또는 https://' : 'https://',
          true,
        ),
      )
    })
    return [
      ...controls,
      action(
        kind + ' 추가',
        prefix + ':add',
        add,
        items.length >= (people ? 80 : 32),
      ),
    ]
  }
  if (form.events) {
    const add = () => {
      const idx = form.events.length
      update((r) => r.events.push({ ...emptyRecord(), title: '', photos: [] }))
      state.fold('record:' + page.id + ':event-' + idx, true)
      state.focusOn('event-' + idx + ':title')
    }
    const events = form.events.map((event, i) => {
      const key = 'event-' + i
      const picker = (label, n) =>
        FileButton({
          label,
          key: key + ':photo:' + (n ?? 'add'),
          accept: 'image/jpeg,image/png,image/webp',
          disabled: content.uploading,
          onFile: (file) => content.eventPhoto(page, i, file, n),
        })
      const album = event.photos.map((ref, j) =>
        picture(
          uploadedStoryPhoto(ref, true).src,
          '행사 사진 ' + (j + 1),
          picker('사진 ' + (j + 1) + ' 교체', j),
          drop('행사 사진 ' + (j + 1) + ' 삭제', key + ':remove:' + j, () =>
            edit(i, (s) => s.photos.splice(j, 1)),
          ),
        ),
      )
      return fold(
        key,
        event.title || '새 행사',
        [
          ...fields(event, i),
          ...rows(event, i, 'people'),
          el('strong', {}, '행사 사진'),
          ...album,
          event.photos.length < 50 && picker('행사 사진 추가'),
          ...rows(event, i, 'sources'),
          action(
            '이 행사 삭제',
            key + ':delete',
            () => {
              update((r) => r.events.splice(i, 1))
              editor.notify?.('행사를 삭제했습니다.', true)
            },
            content.uploading,
          ),
        ],
        false,
        event.photos.length + '장',
      )
    })
    return [
      base,
      coverAndPhotos[0],
      PanelSection({
        title: '행사별 후원과 협력',
        children: [
          PanelNote(
            '행사 이름을 눌러 명단과 사진을 편집하세요. 한 행사에 여러 후원사를 등록할 수 있습니다.',
          ),
          action(
            '행사 추가',
            'event:add',
            add,
            form.events.length >= 40 || content.uploading,
          ),
        ],
      }),
      ...events,
    ]
  }
  return [
    base,
    fold('intro', '소개', fields(form), true),
    coverAndPhotos[0],
    PanelNote(
      '사진은 현장 사진, 소개 사진, 포스터 순서로 한 곳에서 넘겨 봅니다.',
    ),
    ...coverAndPhotos.slice(1).filter(Boolean),
    fold(
      'people',
      '참여진',
      [
        PanelNote(
          '한 사람씩 이름과 역할을 적으세요. 같은 역할은 한 줄로 모입니다.',
        ),
        ...rows(form, undefined, 'people'),
      ],
      false,
      form.people.length + '명',
    ),
    fold(
      'sources',
      '출처',
      [
        PanelNote('주소를 넣으면 서비스 아이콘이 자동으로 표시됩니다.'),
        ...rows(form, undefined, 'sources'),
      ],
      false,
      form.sources.length + '개',
    ),
    original &&
      editor.layout.pages.some((p) => p.id === page.id) &&
      fold('reset', '이전 글 복원', [
        PanelNote(
          '소개와 참여진, 출처가 최초 원문으로 돌아갑니다. 사진은 유지됩니다.',
        ),
        action(
          '원본 글 복원',
          'restore-text',
          () => content.restoreText(storyFields(original)),
          content.uploading,
        ),
      ]),
  ]
}

const picture = (src, alt, ...actions) =>
  el(
    'div',
    { class: 'studio-story-photo' },
    src && el('img', { src, alt, loading: 'lazy' }),
    ...actions,
  )

function photoSections(page, content, state) {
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
    const foldKey = 'record:' + page.id + ':album-' + key
    return PanelSection({
      title: label,
      key: foldKey,
      open: state.isOpen(foldKey, false),
      onToggle: (v) => state.fold(foldKey, v),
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
        originalOf(page.id) &&
          page.article?.[key] &&
          restore(label + ' 원본 복원', key),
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
          restore(
            originalOf(page.id) ? '포스터 원본 복원' : '포스터 삭제',
            'poster',
          ),
      ],
    }),
    originalOf(page.id) && album('intro', '소개 사진'),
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
      ...recordSections(page, editor, original).filter(Boolean),
      content.webModel
        ? PanelSection({
            title: '이 글을 여는 방 카드',
            children: [
              PanelNote(
                content
                  .tour()
                  .filter((r) => r.pages.some((p) => p.id === page.id))
                  .map((r) => r.label)
                  .join(' · ') || '방 카드를 선택해 여는 행사를 지정하세요.',
              ),
            ],
          })
        : PanelSection({
            title: '이 페이지를 여는 곳',
            action: spotMenu(page, editor),
            children: linked.length
              ? links(
                  editor,
                  linked.map((s) => ({ type: 'spot', id: s.id })),
                )
              : [
                  PanelNote(
                    '방이나 가구에 클릭 영역을 붙이면 여기로 이어집니다.',
                  ),
                ],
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
