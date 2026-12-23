import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { validate } from '../server/layout.mjs'
import { stories, tourRooms } from '../web/room-stories.js'
import { lightingInput } from '../shared/lighting-input.mjs'
import { deletePage } from '../web/studio/edit-ops.js'

const catalog = {
  rooms: [{ id: 'other' }, { id: 'sports' }, { id: 'sauna' }],
  items: [],
}
const base = { items: [], spots: [], pages: [] }
test('두 기록과 글 없는 방, 배율과 순서는 조명과 독립적이다', () => {
  const rooms = (layout) => tourRooms({ ...catalog, layout }, stories(layout))
  assert.deepEqual(
    rooms(base).map((r) => r.id),
    ['sauna', 'sports', 'other'],
  )
  assert.equal(rooms(base)[2].pages.length, 0)
  assert.deepEqual(
    rooms(base).slice(0, 2).map(({ pages: [page] }) => [page.date, page.venue]),
    [['2026.05.11', '연희예술극장'], ['2026.08.22', '누부크']],
  )
  const draft = validate(
    {
      ...base,
      roomTours: [{ room: 'other', order: 1, zoom: 1.5, page: 'sports-day' }],
    },
    catalog,
  )
  assert.equal(rooms(draft)[0].pages[0].id, 'sports-day')
  assert.deepEqual(lightingInput(base), lightingInput(draft))
  for (const config of [
    { room: 'bad' },
    { room: 'other', zoom: 4 },
    { room: 'other', page: 'missing' },
  ])
    assert.throws(() => validate({ ...base, roomTours: [config] }, catalog))
})
test('관리자에서 글 삭제 시 카드 연결을 해제한다', () => {
  const draft = {
    ...base,
    pages: [{ id: 'one' }],
    roomTours: [{ room: 'other', page: 'one' }],
  }
  deletePage(draft, 'one')
  assert.equal(validate(draft, catalog).roomTours[0].page, undefined)
})
test('글에 연결한 원본과 미리보기 파일 59건을 제공한다', () => {
  const posts = JSON.parse(fs.readFileSync('web/ds/story/posts.json'))
  const media = Object.values(posts).flatMap((post) => post.media)
  assert.equal(media.length, 59)
  for (const item of media)
    for (const k of ['src', 'display', 'preview', 'poster'])
      if (item[k]) assert.ok(fs.statSync('web/public' + item[k]).size > 0)
})

test('두 행사 소개와 현장 기록에 고유한 캐러셀 사진이 있다', () => {
  const posts = JSON.parse(fs.readFileSync('web/ds/story/posts.json'))
  for (const [room, expected] of [['sauna', 6], ['sports', 16]]) {
    const photos = Object.entries(posts)
      .filter(([key]) => key.startsWith(room + '-'))
      .flatMap(([, post]) => post.media)
      .filter((entry) => entry.type === 'image')
    assert.equal(new Set(photos.map((entry) => entry.src)).size, expected)
    assert.ok(photos.every((entry) => entry.display && entry.width > 0 && entry.height > 0))
  }
})
