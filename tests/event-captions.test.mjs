import assert from 'node:assert/strict'
import test from 'node:test'
import posts from '../web/ds/story/posts.json' with { type: 'json' }
import { originalOf } from '../shared/room-stories.mjs'
import { storyFields } from '../web/ds/story/photos.js'

for (const [id, key] of [
  ['mental-sauna', 'sauna-bts'],
  ['sports-day', 'sports-photos'],
]) {
  const page = originalOf(id)
  const intro = posts[page.room + '-intro']
  const gallery = posts[key]
  test(id + '의 기본 카드와 글, 크레딧은 소개 게시물에서 가져온다', () => {
    const story = storyFields(page)
    assert.equal(story.summary, intro.caption.split('\n')[0])
    assert.equal(story.body + '\n\n' + story.credits, intro.caption)
    assert.equal(story.url, intro.post)
    assert.equal(story.extraUrl, gallery.post)
  })

  test(id + '의 사진 캡션과 출처는 일치하는 원문에만 표시한다', async (t) => {
    globalThis.matchMedia = () => ({ matches: false })
    t.after(() => { delete globalThis.matchMedia })
    const { renderArticle } = await import('../web/ds/story/article.js')
    const html = renderArticle(page)
    assert.ok(html.includes('href="' + gallery.post + '"'))
    assert.equal(html.split('원문 보기 · @' + gallery.account + '</a>').length - 1, 2)
    for (const paragraph of gallery.caption.split('\n\n')) {
      assert.ok(html.includes('<p>' + paragraph + '</p>'))
    }
    for (const url of ['', 'https://example.com/new']) {
      const edited = renderArticle({
        ...page,
        url,
        body: '새 제목\n\n수정한 글',
        article: { extraUrl: url, credits: '' },
      })
      assert.doesNotMatch(edited, /album-caption|@moa\.lnp/)
      assert.ok(!edited.includes(gallery.caption.split('\n')[0]))
      assert.ok(edited.includes('수정한 글'))
      assert.equal(edited.includes('href="' + url + '"'), !!url)
    }
  })
}
