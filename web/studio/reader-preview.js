import { RoomDeck, StoryArticle, StoryText, el } from '../ds/index.js'

// 콘텐츠: what is being written, where and as visitors will read it. A room's
// card lies over that room, as in the world; an event page covers it with the
// paper it is read on. Both are the visitor's own components.

export function readerPreview(editor) {
  const { content, draft, state } = editor
  const card = el('section', {
    class: 'studio-reader studio-reader--card',
    'aria-label': '방문자에게 보이는 카드',
    hidden: true,
  })
  const paper = el('article', { id: 'detail-content', tabindex: 0 })
  const page = el(
    'section',
    {
      class: 'studio-reader studio-reader--page story-paper',
      'aria-label': '방문자에게 보이는 페이지',
      hidden: true,
    },
    paper,
  )
  let deck = null
  let version = null
  let shown = null

  let article = null
  let lastPage = null
  function open({ id }) {
    editor.select({ type: 'page', id })
  }
  function rebuild() {
    deck?.destroy()
    deck = RoomDeck({
      rooms: content.tour(),
      select: (id) =>
        editor.isSelected({ type: 'card', id }) ||
        editor.select({ type: 'card', id }, { frame: true }),
      reset: () => {},
      open,
    })
    card.replaceChildren(deck.deck)
    shown = null
  }
  return {
    nodes: [card, page],
    update() {
      const { type, id } = state.selection
      const reading = state.area === 'content' ? type : null
      card.hidden = reading !== 'card'
      page.hidden = reading !== 'page'
      const fresh = version !== draft.version
      if (
        reading === 'page' &&
        lastPage?.id === id &&
        lastPage.version === draft.version
      )
        return
      if (lastPage) {
        article?.()
        article = null
        if (reading !== 'page') {
          paper.replaceChildren()
          lastPage = null
        }
      }
      if (reading === 'page') {
        const top = lastPage?.id === id ? paper.scrollTop : 0
        const item = content.page(id)
        if (item.date) {
          paper.replaceChildren()
          article = StoryArticle(paper, item, { draft: true })
          article.startMedia()
        } else paper.replaceChildren(...StoryText(item, { draft: true }))
        paper.scrollTop = top
        lastPage = { id, version: draft.version }
      }
      if (reading !== 'card') return
      if (fresh || !deck) {
        version = draft.version
        rebuild()
      }
      if (shown === id) return
      shown = id
      deck.sync(id, fresh)
    },
  }
}
