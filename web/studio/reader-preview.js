import { stage } from '../ui.js'
import { openVisitorScene } from '../scene.js'
import { RoomDeck, StoryReader, el } from '../ds/index.js'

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
  const scene = el('div', {
    class: 'studio-card-scene',
    hidden: true,
    inert: true,
  })
  let active = null
  let viewer = null
  let target = null
  // The web delivery owns its own camera and lighting. Never frame a
  // public card in the editable source scene, even while loading.
  async function background(model, room) {
    if (active !== model) {
      viewer?.dispose()
      viewer = null
      active = model
      target = null
      scene.hidden = !model
      scene.replaceChildren()
      if (model?.asset) {
        const view = stage()
        scene.append(view.host)
        try {
          const world = await openVisitorScene(
            view,
            {
              ...model,
              layerURL: model.asset,
              asset: model.asset + (model.baked ? '?base=1' : ''),
            },
            { tour: true, firstRoom: room },
          )
          if (view.host.parentNode !== scene) return world.dispose()
          viewer = world
          room = state.selection.id
        } catch {
          view.loading.textContent =
            '공개 모델을 열지 못했습니다. 새로고침해 주세요.'
          return
        }
      }
    }
    if (viewer && room && target !== room) {
      viewer.selectRoom(room, { instant: !target })
      target = room
    }
  }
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
      draft: true,
      open,
    })
    card.replaceChildren(deck.deck)
    shown = null
  }
  return {
    nodes: [scene, card, page],
    update() {
      const { type, id } = state.selection
      const reading = state.area === 'content' ? type : null
      card.hidden = reading !== 'card'
      page.hidden = reading !== 'page'
      const model = content.webModel
      background(reading === 'card' ? model : null, id).catch(() => {
        scene.textContent =
          '공개 모델을 표시하지 못했습니다. 새로고침해 주세요.'
      })
      const nextVersion = [draft.version, model?.id].join()
      const fresh = version !== nextVersion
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
        paper.replaceChildren()
        article = StoryReader(paper, item, { draft: true })
        article.startMedia?.()
        paper.scrollTop = top
        lastPage = { id, version: draft.version }
      }
      if (reading !== 'card') return
      if (fresh || !deck) {
        version = nextVersion
        rebuild()
      }
      if (shown === id) return
      shown = id
      deck.sync(id, fresh)
    },
  }
}
