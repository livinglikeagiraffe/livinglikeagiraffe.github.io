import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { validate } from '../server/layout.mjs'
import { stories, tourRooms, storyInRoom, visitorRooms } from '../web/room-stories.js'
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

test('여러 방에 연결된 행사는 선택한 방이나 가구를 기준으로 돌아간다', () => {
  const page = stories(base)[0]
  const items = [{ id: 'desk', room: 'other' }]
  const open = (id) => storyInRoom(page, id, catalog.rooms, items)
  assert.equal(open('desk').room, 'other')
  assert.equal(open('desk').sourceRoom, 'sauna')
  assert.equal(open('other').room, 'other')
  assert.equal(open('removed').room, 'sauna')
  assert.equal(open(undefined), page)
  assert.equal(page.room, 'sauna')
})

test('새 모델의 빈 방에는 안내를 붙이고 운영자가 쓴 소개를 보존한다', () => {
  const rooms = [{ id: 'shop' }, { id: 'plaza' }]
  const layout = { ...base, roomTours: [{ room: 'shop', summary: '직접 쓴 소개' }] }
  const result = visitorRooms({ webModel: true, rooms, layout }, stories(layout))
  assert.equal(result[0].summary, '직접 쓴 소개')
  assert.match(result[1].summary, /^AI 작성 · .*게시판/)
  assert.equal(result[1].pages.length, 0)
  assert.equal(rooms[1].summary, undefined)
  assert.equal(visitorRooms({ rooms, layout }, [])[1].summary, undefined)
})
