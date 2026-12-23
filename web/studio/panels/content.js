import {
  EmptyState,
  IconButton,
  OrderedList,
  TreeItem,
  el,
} from '../../ds/index.js'

// 콘텐츠: what visitors read — the card of each room, in the order they tour
// the rooms, and the event pages.

const section = (title, action, ...children) =>
  el(
    'section',
    { class: 'studio-list__section', role: 'listitem' },
    el('div', { class: 'studio-list__heading' }, el('h3', {}, title), action),
    ...children,
  )

export function contentPanel(editor) {
  const { content } = editor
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
        return {
          value: room.id,
          name: room.label + ' 카드',
          control: TreeItem({
            label: room.title || room.pages[0]?.title || room.label,
            key: 'card:' + room.id,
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
          title: '행사 페이지가 없습니다',
          description:
            '페이지를 만들면 방 카드와 클릭 영역에서 열 수 있습니다.',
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
      section('방 카드', null, cards()),
      section(
        '행사 페이지',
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
