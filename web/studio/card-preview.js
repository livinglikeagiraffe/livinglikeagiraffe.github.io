import { RoomDeck, el } from '../ds/index.js'

// 콘텐츠: the visitor's own room card over the canvas, made from the draft, so
// an operator reads what they are writing where visitors will read it. Paging
// through it selects the card on the left, and the other way round.

export function cardPreview(editor) {
  const { content, draft, state } = editor
  const node = el('section', {
    class: 'studio-card-preview',
    'aria-label': '방문자에게 보이는 카드',
    hidden: true,
  })
  let deck = null
  let version = null
  let shown = null

  /** The room whose card says something about the selection. */
  const roomOf = ({ type, id }) =>
    type === 'card'
      ? id
      : type === 'page'
        ? content.stories().find((p) => p.id === id)?.room
        : null

  function open(page) {
    // The first events were written before the studio and are not in the
    // draft; they can be read here but not edited.
    if (content.page(page.id)) editor.select({ type: 'page', id: page.id })
    else content.openPage(page.id)
  }
  function rebuild() {
    deck?.destroy()
    deck = RoomDeck({
      rooms: content.tour(),
      select: (id) =>
        editor.isSelected({ type: 'card', id }) ||
        editor.select({ type: 'card', id }, { frame: true }),
      reset: () => editor.select(null),
      open,
    })
    node.replaceChildren(
      el(
        'p',
        { class: 'studio-card-preview__title' },
        '방문자에게 보이는 카드',
      ),
      deck.deck,
    )
    shown = null
  }
  return {
    node,
    update() {
      node.hidden = state.area !== 'content'
      if (node.hidden) return
      const fresh = version !== draft.version
      if (fresh) {
        version = draft.version
        rebuild()
      }
      const room = roomOf(state.selection) ?? shown ?? content.tour()[0]?.id
      if (room === shown) return
      shown = room
      deck.sync(room, fresh)
    },
  }
}
