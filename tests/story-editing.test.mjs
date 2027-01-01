import { emptyRecord, profileUrl } from '../shared/story-record.mjs'
import { photoIds } from '../server/story-photos.mjs'
import { serviceName } from '../web/ds/story/structured.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  originalOf,
  originals,
  stories,
  tourRooms,
} from '../web/room-stories.js'
import {
  storyCover,
  storyFields,
  storyMedia,
  storyPhotos,
  storyPoster,
} from '../web/ds/story/photos.js'
import { contentCommands } from '../web/studio/commands/content.js'
import { entities } from '../web/studio/entities.js'
import { validate } from '../server/layout.mjs'

const photo = {
  id: 'edcbc83d-0e95-4d77-8def-9f4d37ce0872',
  width: 640,
  height: 800,
}
const id = 'mental-sauna'
const original = storyFields(originalOf(id))
const rooms = ['sauna', 'sports', 'office'].map((id) => ({ id }))
const base = () => ({ items: [], spots: [], pages: [] })
function setup(upload = async () => photo) {
  const layout = base()
  const errors = []
  const ctx = {
    layout,
    rooms,
    state: { refresh() {} },
    change: (edit) => edit(layout),
    notify() {},
    fail: (message) => errors.push(message),
    select() {},
    landing: () => [0, 1, 0],
    newId: () => 'other',
  }
  return { layout, errors, content: contentCommands(ctx, upload) }
}

test('내장 글의 첫 변경만 저장하고 기사와 방·클릭 연결을 복원 후에도 유지한다', () => {
  const { layout, content } = setup()
  assert.equal(stories(layout).length, 2)
  assert.equal(
    entities({ layout }).find({ type: 'page', id }).title,
    original.title,
  )
  assert.equal(content.verbs.page(id).remove, undefined)
  assert.match(original.body, /수상한 사우나/)
  assert.match(original.credits, /기획/)
  assert.equal(layout.pages.length, 0)
  content.addSpot('office', id)
  assert.equal(layout.pages.length, 0)
  content.patchPage(original, { title: '새 제목', body: '새 본문' })
  content.setArticle(original, 'date', '2026.12.03')
  content.setArticle(original, 'venue', '')
  assert.equal(layout.pages.length, 1)
  const [row] = layout.pages
  assert.deepEqual(Object.keys(row).sort(), [
    'article',
    'body',
    'id',
    'summary',
    'title',
    'url',
  ])
  const edited = content.page(id)
  assert.equal(edited.date, '2026.12.03')
  assert.equal(edited.venue, '')
  assert.equal(edited.room, 'sauna')
  assert.equal(edited.body, '새 본문')
  assert.equal(storyPhotos(edited).length, 6)
  content.setCard('office', 'page', id)
  assert.equal(
    tourRooms({ layout, rooms }, stories(layout)).find((r) => r.id === 'office')
      .pages[0].title,
    '새 제목',
  )
  content.restoreText(original)
  assert.equal(layout.pages.length, 0)
  assert.equal(layout.spots[0].action.page, id)
  assert.equal(layout.roomTours[0].page, id)
  assert.equal(content.page(id).title, original.title)
})

test('기존 미디어 순서와 동영상을 유지하고 사진을 원본으로 돌린다', async () => {
  for (const page of originals) {
    const { layout, content } = setup()
    const fields = storyFields(page)
    assert.equal(storyPhotos(page).length, page.id === id ? 6 : 16)
    for (const key of ['intro', 'gallery']) {
      const entries = storyMedia(page, key)
      const videos = (p) =>
        storyMedia(p, key)
          .filter((item) => item.media.type === 'video')
          .map((item) => item.ref)
      const index = entries.findIndex(({ media }) => media.type === 'image')
      await content.addPhoto(fields, key, {}, entries, index)
      const current = () => storyFields(content.page(page.id))
      assert.deepEqual(current().article[key][index], photo)
      assert.deepEqual(videos(current()), videos(page))
      content.removePhoto(current(), key, storyMedia(current(), key), index)
      assert.deepEqual(videos(current()), videos(page))
      assert.equal(storyPhotos(current()).length, storyPhotos(page).length - 1)
      await content.addPhoto(current(), key, {}, storyMedia(current(), key))
      assert.deepEqual(current().article[key].at(-1), photo)
      assert.deepEqual(videos(current()), videos(page))
      content.restoreText(fields)
      assert.deepEqual(current().article[key].at(-1), photo)
      assert.doesNotThrow(() => validate(layout, { rooms, items: [] }))
      content.resetPhotos(current(), key)
      assert.deepEqual(storyMedia(current(), key), entries)
    }
  }
})

test('일반 글과 포스터는 초안과 공개 파일 경로를 분리한다', async () => {
  const { layout, content } = setup()
  const page = {
    id: 'ordinary',
    title: '다른 글',
    summary: '',
    body: '',
    url: '',
  }
  layout.pages.push(page)
  await content.addPhoto(page, 'poster', {})
  await content.addPhoto(page, 'gallery', {})
  assert.equal(storyPoster(page), '/api/world/story-photos/' + photo.id)
  assert.equal(storyCover(page, { draft: true }), '/images/world.jpg')
  await content.addPhoto(page, 'cover', {})
  assert.equal(
    storyCover(page, { draft: true }),
    '/api/admin/story-photos/' + photo.id,
  )
  assert.equal(storyCover(page), '/api/world/story-photos/' + photo.id)
  content.resetPhotos(page, 'cover')
  assert.equal(storyCover(page), '/images/world.jpg')
  assert.equal(storyPoster(page), '/api/world/story-photos/' + photo.id)
  assert.equal(
    storyPhotos(page, { draft: true })[0].display,
    '/api/admin/story-photos/' + photo.id,
  )
  assert.ok(!JSON.stringify(layout).includes('/api/'))
  assert.doesNotThrow(() => validate(layout, { rooms, items: [] }))
  assert.ok(
    !storyPhotos({
      ...page,
      article: { gallery: [1, { ...photo, id: '../../invalid' }] },
    }).length,
  )
})

test('대표 이미지의 지정·교체·해제는 포스터, 영상, 글 연결과 첫 방 순서를 유지한다', async () => {
  for (const source of originals) {
    const fields = storyFields(source)
    const first = { ...photo, id: 'ace00517-293c-4aac-87e4-dd797c63a921' }
    const next = { ...photo, id: '0dcdfcd7-a46a-48d1-9f69-12035c684d1a' }
    const { content, layout } = setup(async (file) => file)
    content.setCard('office', 'page', source.id)
    content.moveCard(2, 0)
    const cards = structuredClone(layout.roomTours)
    const current = () => storyFields(content.page(source.id))
    const order = () => content.tour().map((room) => room.id)
    assert.deepEqual(order(), ['office', 'sauna', 'sports'])
    content.setArticle(fields, 'poster', photo)
    const media = storyMedia(current(), 'gallery')
    await content.addPhoto(
      current(),
      'gallery',
      photo,
      media,
      media.findIndex((entry) => entry.media.type === 'image'),
    )
    const gallery = storyMedia(current(), 'gallery')
    assert.equal(storyCover(current()), source.cover)
    await content.addPhoto(current(), 'cover', first)
    assert.equal(
      storyCover(current(), { draft: true }),
      '/api/admin/story-photos/' + first.id,
    )
    assert.equal(
      storyCover(content.tour()[0].pages[0]),
      '/api/world/story-photos/' + first.id,
    )
    await content.addPhoto(current(), 'cover', next)
    content.patchPage(current(), { title: '수정한 제목' })
    content.restoreText(fields)
    assert.equal(storyCover(current()), '/api/world/story-photos/' + next.id)
    assert.doesNotThrow(() => validate(layout, { rooms, items: [] }))
    content.resetPhotos(current(), 'cover')
    assert.equal(storyCover(current()), source.cover)
    assert.equal(storyPoster(current()), '/api/world/story-photos/' + photo.id)
    assert.deepEqual(storyMedia(current(), 'gallery'), gallery)
    assert.deepEqual(layout.roomTours, cards)
    assert.deepEqual(order(), ['office', 'sauna', 'sports'])
  }
})

test('실패하거나 올리는 동안 바뀐 사진 목록을 덮어쓰지 않는다', async () => {
  const failed = setup(async () => {
    throw Error('올리기 실패')
  })
  await failed.content.addPhoto(original, 'poster', {})
  assert.deepEqual(failed.errors, ['올리기 실패'])
  assert.deepEqual(failed.layout, base())
  assert.equal(failed.content.uploading, false)
  const { content, errors } = setup()
  const pending = content.addPhoto(
    original,
    'gallery',
    {},
    storyMedia(original, 'gallery'),
  )
  assert.ok(content.uploading)
  content.setArticle(original, 'gallery', [0, 1])
  await pending
  assert.equal(errors.length, 1)
  assert.deepEqual(content.page(id).article.gallery, [0, 1])
})

test('기사 입력은 일반 글자로 표시하며 외부 주소와 사진 경로를 검증한다', async () => {
  globalThis.matchMedia = () => ({ matches: false })
  try {
    const { renderArticle } = await import('../web/ds/story/article.js')
    const page = {
      ...original,
      title: '<img src=x onerror=alert(1)>',
      body: '<script>bad()</script>',
      url: 'javascript:alert(1)',
      article: { credits: '사진 | 이름 <style>', extraUrl: '', poster: photo },
    }
    const output = renderArticle(page)
    assert.doesNotMatch(
      output,
      /<script>|<style>|<img src=x|javascript:|\/api\/admin\//,
    )
    assert.match(output, /&lt;img src=x/)
    assert.match(output, /\/api\/world\/story-photos\//)
    assert.match(
      renderArticle(page, { draft: true }),
      /\/api\/admin\/story-photos\//,
    )
  } finally {
    delete globalThis.matchMedia
  }
})

test('행사 기록을 항목별로 편집하고 원문과 링크를 보존한다', () => {
  const { content, layout } = setup()
  content.editRecord(original, (r) => {
    r.intro = '소개'
    r.date = '2026.11.21–22'
    r.venue = '이태원'
  })
  const p = content.page(id)
  assert.equal(p.body, original.body)
  assert.equal(p.date, '2026.11.21–22')
  assert.equal(p.venue, '이태원')
  assert.equal(p.article.record.sources.length, 2)
  const people = p.article.record.people
  for (const name of ['@nnninnhl', '@kmsones']) {
    const rows = people.filter((person) => person.name === name)
    assert.ok(rows.length && rows.every((person) => person.url === ''))
  }
  assert.equal(
    people.find((person) => person.name === '@min_hyub').url,
    'https://www.instagram.com/min_hyub/',
  )
  validate(layout, { rooms, items: [] })
  p.article.record.people[0].url = 'javascript:alert(1)'
  assert.throws(() => validate(layout, { rooms, items: [] }))
})

test('행사별 사진은 자신이 속한 행사에만 저장하고 삭제한 행사에는 업로드하지 않는다', async () => {
  const { content, layout, errors } = setup()
  content.editRecord(original, (r) => {
    r.events = ['하나', '둘'].map((title) => ({
      ...emptyRecord(),
      title,
      photos: [],
    }))
  })
  await content.eventPhoto(content.page(id), 1, {})
  const p = content.page(id)
  assert.equal(p.article.record.events[0].photos.length, 0)
  assert.deepEqual(p.article.record.events[1].photos, [photo])
  assert.ok(photoIds(layout).has(photo.id))
  assert.equal(
    storyPhotos(p, { draft: true })[0].src,
    '/api/admin/story-photos/' + photo.id,
  )
  validate(layout, { rooms, items: [] })
  const pending = content.eventPhoto(p, 0, {})
  content.editRecord(p, (r) => r.events.splice(0, 1))
  await pending
  assert.equal(errors.length, 1)
  assert.deepEqual(content.page(id).article.record.events[0].photos, [photo])
  content.editRecord(p, (r) => r.events.splice(0, 1))
  assert.equal(photoIds(layout).size, 0)
})

test('출처 아이콘과 참여진 주소를 실제 도메인 기준으로 표시한다', () => {
  assert.equal(serviceName('www.instagram.com'), 'Instagram')
  assert.equal(serviceName('youtu.be'), 'YouTube')
  assert.equal(serviceName('blog.naver.com'), 'Naver')
  assert.notEqual(serviceName('exampleinstagram.com'), 'Instagram')
  assert.equal(
    profileUrl(' @livinglikeagiraffe_ '),
    'https://www.instagram.com/livinglikeagiraffe_/',
  )
  assert.equal(profileUrl('https://example.org/a'), 'https://example.org/a')
})

test('공개 8개 방으로 편집해도 원본 키와 글·사진을 유지하고 처음 열 때는 저장하지 않는다', () => {
  const ids = [
    'supporters',
    'sauna',
    'shop',
    'sports',
    'plaza',
    'rooftop',
    'construction',
    'release',
  ]
  const source = ids
    .slice(0, -1)
    .map((id) => ({ id: id === 'shop' ? 'vintage' : id }))
  const model = { rooms: ids.map((id) => ({ id })) }
  const layout = base()
  layout.roomTours = [
    { room: 'vintage', summary: '가게', page: 'mental-sauna' },
  ]
  layout.pages = [
    {
      id: 'sangil-ro',
      title: '상일로 릴리즈 파티',
      summary: '소개',
      body: '본문',
      url: '',
      article: { cover: photo },
    },
  ]
  const before = structuredClone(layout)
  const content = contentCommands({
    rooms: source,
    layout,
    publicCards: () => model,
    change: (fn) => fn(layout),
  })
  const tour = content.tour()
  assert.deepEqual(
    tour.map((r) => r.id),
    [
      'sauna',
      'sports',
      'supporters',
      'shop',
      'plaza',
      'rooftop',
      'construction',
      'release',
    ],
  )
  assert.equal(tour[3].pages[0].id, 'mental-sauna')
  assert.equal(tour[7].pages[0].id, 'sangil-ro')
  assert.deepEqual(layout, before)
  content.setCard('shop', 'title', '편집샵')
  content.moveCard(7, 0)
  assert.equal(content.tour()[0].id, 'release')
  assert.equal(content.card('shop').room, 'vintage')
  assert.equal(content.card('shop').page, 'mental-sauna')
  assert.equal(
    layout.roomTours.some((c) => c.room === 'shop'),
    false,
  )
  assert.deepEqual(layout.pages, before.pages)
  const catalog = { rooms: source, items: [] }
  assert.doesNotThrow(() => validate(layout, catalog))
  content.setCard('release', 'zoom', 1)
  assert.throws(() => validate(layout, catalog), /공간 카드/)
})
