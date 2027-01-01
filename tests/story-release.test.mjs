import assert from 'node:assert/strict'
import test from 'node:test'
import { stories, tourRooms } from '../shared/room-stories.mjs'
import {
  publicSceneRevision,
  withStories,
  contentOf,
} from '../server/story-layout.mjs'
import { publishedState, restoredState } from '../server/world-views.mjs'
import { storyRequest } from '../server/story-publication.mjs'

const base = {
  pages: [],
  spots: [],
  items: [],
  roomTours: [{ room: 'sauna', zoom: 1.5 }],
}
const rooms = [
  { id: 'sports', label: '운동회' },
  { id: 'sauna', label: '사우나' },
]
const first = ({ layout }) =>
  tourRooms({ rooms, layout }, stories(layout))[0].id
const published = {
  id: 'scene',
  asset: 'model-a',
  model: 'initial',
  layout: base,
}
const article = {
  id: 'mental-sauna',
  title: '새 제목',
  summary: '소개',
  url: '',
  body: '내용',
}
const draft = {
  id: 'editing',
  model: 'initial',
  layout: {
    ...base,
    pages: [article],
    roomTours: [
      { room: 'sports', order: 1 },
      { room: 'sauna', order: 2, zoom: 1.5 },
    ],
  },
}
test('첫 화면은 발행한 카드 순서이고 글 공개는 모델, 시점, 공개 장면 상태를 유지한다', async () => {
  let state = { published, draft }
  assert.equal(first(published), 'sauna')
  assert.equal(publicSceneRevision(state), draft.id)
  const request = (action, revision = 'editing') =>
    storyRequest(state, 'POST', 'admin/stories/' + action, {
      catalog: () => ({ rooms }),
      input: () => ({
        revision,
        token: state.webToken ?? state.published.id,
        confirmed: true,
      }),
      save: (next) => {
        state = next
      },
      json: (answer) => answer,
    })
  await assert.rejects(request('publish', 'old'), { status: 409 })
  await request('publish')
  assert.equal(first(state.published), 'sports')
  assert.equal(state.published.asset, 'model-a')
  assert.equal(
    state.published.layout.roomTours.find((r) => r.room === 'sauna').zoom,
    1.5,
  )
  await request('restore')
  assert.equal(first(state.published), 'sauna')
  assert.equal(state.draft.layout.pages[0].title, '새 제목')
})
test('원본 모델만 공개·복원할 때 과거의 비공개 글을 다시 노출하지 않는다', () => {
  const model = {
    ...draft,
    layout: { ...draft.layout, items: [{ id: 'chair' }] },
    asset: 'model-b',
  }
  const current = publishedState({ published, draft, job: {} }, model)
  assert.equal(current.published.asset, 'model-b')
  assert.equal(first(current.published), 'sauna')
  assert.deepEqual(current.published.layout.pages, [])
  const withText = withStories(current.published, contentOf(draft.layout))
  const restored = restoredState({ ...current, published: withText })
  assert.equal(restored.published.asset, 'model-a')
  assert.equal(restored.published.layout.pages[0].title, '새 제목')
  assert.equal(first(restored.published), 'sports')
  assert.equal(restored.published.layout.items.length, 0)
  assert.throws(
    () =>
      publishedState(
        { published, draft },
        {
          ...model,
          layout: { ...model.layout, spots: [{ action: { page: 'private' } }] },
        },
      ),
    { status: 409 },
  )
})
