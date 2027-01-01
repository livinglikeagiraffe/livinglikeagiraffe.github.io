import { isDeepStrictEqual } from 'node:util'
import { randomUUID } from 'node:crypto'
import { webRoomId } from '../shared/web-cards.mjs'
import { storyRoomReport } from '../shared/web-scene.mjs'
import { originalOf } from '../shared/room-stories.mjs'
import { contentOf, withStories } from './story-layout.mjs'
import { inspectPhoto, photoIds, pictureId } from './story-photos.mjs'
import { requireCurrent, webStatus } from './web-publication.mjs'

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

function diff(before, after, roomLabel) {
  const changes = []
  const compare = (a, b, key, label) => {
    const old = new Map(a.map((p) => [p[key], p]))
    for (const page of b) {
      const prior = old.get(page[key])
      if (!isDeepStrictEqual(page, prior))
        changes.push(label(page, prior, false))
      old.delete(page[key])
    }
    for (const p of old.values()) changes.push(label(p, p, true))
  }
  compare(before.pages, after.pages, 'id', (p, old, remove) => {
    const base = originalOf(p.id)
    const verb = remove
      ? base
        ? '원본 복원'
        : '삭제'
      : old || base
        ? '수정'
        : '추가'
    return verb + ' · ' + p.title
  })
  compare(
    before.roomTours,
    after.roomTours,
    'room',
    (p, old, remove) =>
      (remove ? '카드 초기화' : '카드 수정') + ' · ' + roomLabel(p.room),
  )
  return changes
}

function updateReview(review, published, token) {
  if (!review) return review
  const { webModel } = withStories(
    { ...published, webModel: review.webModel },
    contentOf(published.layout),
  )
  const previous = new Map(
    review.report.rooms
      .filter((r) => r.from)
      .map((r) => [r.id, { label: r.from, id: r.renamed ? null : r.id }]),
  )
  const rooms = storyRoomReport(
    webModel.rooms,
    { ...published.layout, ...webModel.patch },
    previous,
  )
  return {
    ...review,
    webModel,
    storyGuard: token,
    report: { ...review.report, rooms },
  }
}

async function handle(state, method, route, io) {
  const { draft, published, previousStories } = state
  if (method === 'POST' && route === 'admin/story-photos') {
    if (!io.jpeg) fail(415, '사진 파일을 선택해 주세요.')
    const bytes = await io.upload()
    const photo = inspectPhoto(bytes)
    await io.put(photo.id, bytes)
    return io.json(photo)
  }
  const file = /^(admin|world)\/story-photos\/([^/]+)$/.exec(route)
  if (method === 'GET' && file && pictureId.test(file[2])) {
    if (file[1] === 'world' && !photoIds(published.layout).has(file[2]))
      fail(404, '사진이 없습니다.')
    return io.file(file[2])
  }
  const path = 'admin/stories'
  const restoring = route === path + '/restore'
  if (!(
    (method === 'GET' && (route === path || route === path + '/preview')) ||
    (method === 'POST' && (restoring || route === path + '/publish'))
  ))
    fail(404, '요청을 찾을 수 없습니다.')
  const old = contentOf(published.layout),
    next = contentOf(draft.layout)
  const rooms =
    published.webModel?.rooms ?? (await io.catalog(published.model)).rooms
  // Labels and validation use public rooms, while diffs keep stable draft keys.
  const visibleRoom = (id) => (published.webModel ? webRoomId(rooms, id) : id)
  const roomLabel = (id) =>
    rooms.find((r) => r.id === visibleRoom(id))?.label ??
    (id === 'release' ? '출시 파티' : id)
  const status = {
    token: webStatus(state).token,
    revision: draft.id,
    review: !!state.webReview,
    changes: diff(old, next, roomLabel),
    restore: previousStories ? diff(old, previousStories, roomLabel) : [],
  }
  if (method === 'GET' && route === path) return io.json(status)
  const input = method === 'POST' ? await io.input() : io.query
  requireCurrent(state, input?.token)
  if (!input.revision || input.revision !== draft.id)
    fail(409, '초안이 달라졌습니다. 다시 열어 확인해 주세요.')
  if (method === 'POST' && input.confirmed !== true)
    fail(422, '변경 내용을 확인해 주세요.')
  const content = restoring ? previousStories : next
  if (!content) fail(409, '복원할 글이 없습니다.')
  if (
    content.roomTours.some((c) => {
      if (!published.webModel && c.room === 'release') return false
      const id = visibleRoom(c.room)
      return !rooms.some((r) => r.id === id)
    })
  )
    fail(409, '공개된 모델에 없는 방의 카드입니다. 연결할 방을 확인해 주세요.')
  const snap = withStories(published, content)
  if (
    method === 'POST' &&
    !(restoring ? status.restore : status.changes).length
  )
    fail(409, '변경된 글이 없습니다.')
  for (const id of photoIds(content))
    if (!pictureId.test(id) || !(await io.exists(id)))
      fail(409, '사진을 찾지 못했습니다. 해당 사진을 다시 올려 주세요.')
  if (method === 'GET') return io.preview(snap)
  const webToken = randomUUID()
  await io.save({
    ...state,
    published: snap,
    previousStories: old,
    webToken,
    webReview: updateReview(state.webReview, snap, webToken),
  })
  return io.json({ ok: true })
}

export async function storyRequest(...args) {
  try {
    return await handle(...args)
  } catch (error) {
    if (error.status || /^D1_/.test(error.message)) throw error
    fail(503, '글이나 사진을 처리하지 못했습니다. 잠시 후 다시 확인해 주세요.')
  }
}
