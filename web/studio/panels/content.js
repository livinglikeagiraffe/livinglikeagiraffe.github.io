import {
  EmptyState,
  IconButton,
  OrderedList,
  TreeItem,
  el,
} from '../../ds/index.js'

// 콘텐츠: what visitors read — the card of each room, in the order they tour
// the rooms, and the event pages.

const section = (title, hint, action, ...children) =>
  el(
    'section',
    { class: 'studio-list__section', role: 'listitem', 'aria-label': title },
    el('div', { class: 'studio-list__heading' }, el('h3', {}, title), action),
    hint && el('p', { class: 'studio-list__hint' }, hint),
    ...children,
  )

export function contentPanel(editor) {
  const { content, stage } = editor
  const head = el(
    'div',
    { class: 'studio-list__tools' },
    el('div', { class: 'studio-list__title' }, el('h2', {}, '콘텐츠')),
  )

  function cards() {
    return OrderedList({
      label: '방 카드',
      key: 'card',
      removable: false,
      items: content.tour().map((room) => {
        const sel = { type: 'card', id: room.id }
        const title = room.title || room.pages[0]?.title || room.label
        return {
          value: room.id,
          name: room.label + ' 카드',
          control: TreeItem({
            label: title,
            key: 'card:' + room.id,
            icon: 'room',
            picture: stage.roomPicture(room.id),
            meta: title === room.label ? undefined : room.label,
            flat: true,
            selected: editor.isSelected(sel),
            onSelect: () => editor.select(sel, { frame: true }),
          }),
        }
      }),
      onChange: (_, { from, to }) => content.moveCard(from, to),
    })
  }
  function pages() {
    const { pages } = editor.layout
    if (!pages.length)
      return [
        EmptyState({
          title: '아직 쓴 페이지가 없습니다',
          description: '오른쪽 위 +를 눌러 첫 페이지를 쓰세요.',
        }),
      ]
    return pages.map((p) => {
      const sel = { type: 'page', id: p.id }
      return TreeItem({
        label: p.title,
        key: 'page:' + p.id,
        icon: 'page',
        flat: true,
        selected: editor.isSelected(sel),
        onSelect: () => editor.select(sel),
      })
    })
  }
  return {
    head,
    build: () => [
      section(
        '방 카드',
        '끌어서 옮기면 방문자가 둘러보는 순서가 바뀝니다.',
        null,
        cards(),
      ),
      section(
        '행사 페이지',
        '카드나 클릭 영역을 누르면 열리는 글입니다.',
        IconButton({
          icon: 'add',
          label: '새 페이지',
          size: 'sm',
          key: 'add-page',
          onClick: () => content.addPage(),
        }),
        ...pages(),
      ),
    ],
  }
}
