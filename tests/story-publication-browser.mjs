import { studioPage } from './studio-page.mjs'
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { coverOf } from '../web/room-stories.js'

const button = (page, name) => page.getByRole('button', { name, exact: true })
const saved = (page) => page.locator('[data-save-state="saved"]').waitFor()
const ready = (page) =>
  page.waitForFunction(
    () => performance.getEntriesByName('riragi-world-ready').length,
  )
const content = (page) =>
  page.getByRole('tab', { name: '콘텐츠', exact: true }).click()
const select = (page, id) =>
  page.locator('[data-key="page:' + id + '"]').click()
const field = (page, name) =>
  page.locator('.studio-inspector').getByRole('textbox', { name, exact: true })
const draft = async (page, base) =>
  (await page.request.get(base + '/api/admin/draft')).json()
const world = async (base) => (await fetch(base + '/api/world')).json()
const title = '멘탈 사우나 · 새 기록'
const copy = '새롭게 적은 소개\n\n함께한 사람들의 이야기입니다.'

async function edit(page, label, value) {
  await field(page, label).fill(value)
  await field(page, label).press('Tab')
  await saved(page)
}
async function openTab(page, label) {
  const [next] = await Promise.all([
    page.context().waitForEvent('page'),
    (label === '글·사진 미리보기'
      ? page.getByRole('link', { name: label, exact: true })
      : button(page, label)
    ).click(),
  ])
  next.setDefaultTimeout(45000)
  return next
}
async function photo(page, label, background = '#38664f') {
  const width = label === '현장 사진 1 교체' ? 2750 : 320
  const file = await sharp({
    create: { width, height: width / 2, channels: 3, background },
  })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()
  const input = page
    .locator('.ui-file-button')
    .filter({ has: button(page, label) })
    .locator('input')
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/admin/story-photos') &&
        r.request().method() === 'POST',
    ),
    input.setInputFiles({
      name: 'sample.jpg',
      mimeType: 'image/jpeg',
      buffer: file,
    }),
  ])
  assert.ok(response.ok(), await response.text())
  const result = await response.json()
  assert.equal(result.width, Math.min(width / 2, 1200))
  assert.equal(result.height, Math.min(width, 2400))
  await page
    .locator('.studio-story-photo img[src$="/' + result.id + '"]')
    .waitFor({ state: 'attached' })
  await saved(page)
  return result
}

const photoPath = (item, draft = true) =>
  (draft ? '/api/admin/story-photos/' : '/api/world/story-photos/') + item.id
const coverImage = (page) =>
  page.locator('.studio-story-photo img[alt="대표 이미지"]')
async function archiveCover(page, base, path) {
  await page.goto(base + '/events')
  const image = page.locator('.event-card[href="/events/mental-sauna"] img')
  await image.scrollIntoViewIfNeeded()
  await image.evaluate((node) => node.decode())
  assert.equal(await image.getAttribute('src'), path)
}

async function read(page, { poster, gallery, cover }, draft = true) {
  const paper = page.locator('#detail-content')
  await paper.locator('.article-hero').waitFor()
  assert.equal(
    await paper.locator('.article-cover').getAttribute('src'),
    photoPath(cover, draft),
  )
  assert.equal(await paper.locator('.poster-caption strong').innerText(), title)
  assert.equal(
    await paper.locator('.media-preview').last().getAttribute('data-display'),
    photoPath(poster, draft),
  )
  assert.equal(await paper.locator('#project-intro p').textContent(), copy)
  assert.equal(await paper.locator('.media-gallery').count(), 1)
  assert.equal(await paper.locator('#project-media .media-slide').count(), 26)
  const image = paper.locator('#project-media img.media-preview').first()
  await image.scrollIntoViewIfNeeded()
  await image.evaluate((node) => node.decode().catch(() => {}))
  await image.locator('..').click()
  const zoom = page.locator('.media-viewer[open] .viewer-stage img')
  await zoom.evaluate((node) => node.decode())
  assert.equal(
    await zoom.evaluate((node) => new URL(node.src).pathname),
    photoPath(gallery[0], draft),
  )
  await button(page, '확대 보기 닫기').click()
}

export async function checkStoryEditing(page, base) {
  await page.goto(base + '/studio')
  await studioPage(page).area('원본 편집')
  await ready(page)
  const before = await draft(page, base)
  await content(page)
  await page
    .locator('[data-key="card:sauna"]')
    .getByText('시작 방', { exact: true })
    .waitFor()
  for (const [room, id, size] of [
    ['sports', 'sports-day', 34],
    ['sauna', 'mental-sauna', 25],
  ]) {
    await page.locator('[data-key="card:' + room + '"]').click()
    await page
      .locator(
        '.studio-reader--card .tour-card[data-room="' +
          room +
          '"]:not([inert])',
      )
      .getByRole('button', { name: /글 읽기/ })
      .click()
    await field(page, '소개 글').waitFor()
    assert.ok((await field(page, '소개 글').inputValue()).length > 0)
    await page
      .locator('.studio-inspector')
      .getByText('참여진', { exact: true })
      .click()
    assert.equal(await field(page, '역할').first().inputValue(), '기획')
    const preview = await openTab(page, '초안으로 새 창에서 보기')
    try {
      await preview.locator('.article-hero').waitFor()
      assert.equal(preview.url(), base + '/events/' + id + '?draft')
      assert.equal(await preview.locator('.media-slide').count(), size)
    } finally {
      await preview.close()
    }
  }
  assert.equal(
    (await draft(page, base)).id,
    before.id,
    '열기만 해서는 내장 글을 저장하지 않는다',
  )
  await edit(page, '제목', title)
  await edit(page, '소개 글', copy)
  await page
    .locator('.studio-inspector')
    .getByText('현장 사진', { exact: true })
    .click()
  const replacement = await photo(page, '현장 사진 1 교체')
  const poster = await photo(page, '포스터 교체', '#efda3f')
  const fallback = coverOf('mental-sauna')
  assert.equal(await coverImage(page).getAttribute('src'), fallback)
  await photo(page, '대표 이미지 지정', '#893755')
  await button(page, '대표 이미지 해제').click()
  await button(page, '대표 이미지 지정').waitFor()
  await saved(page)
  assert.equal(await coverImage(page).getAttribute('src'), fallback)
  const original = await photo(page, '대표 이미지 지정', '#f0a774')
  const cover = await photo(page, '대표 이미지 교체', '#194faf')
  assert.notEqual(original.id, cover.id)
  for (const item of [replacement, poster, cover]) {
    assert.equal((await fetch(base + photoPath(item))).status, 401)
    assert.equal((await fetch(base + photoPath(item, false))).status, 404)
  }
  const latest = await draft(page, base)
  assert.deepEqual(latest.layout.roomTours, before.layout.roomTours)
  const stored = latest.layout.pages.find((p) => p.id === 'mental-sauna')
  assert.deepEqual(stored.article.cover, cover)
  assert.deepEqual(stored.article.poster, poster)
  assert.deepEqual(stored.article.gallery, [
    replacement,
    ...Array.from({ length: 15 }, (_, i) => i + 1),
  ])
  assert.equal(stored.article.record.intro, copy)
  await page.reload()
  await studioPage(page).area('원본 편집')
  await ready(page)
  await content(page)
  await select(page, 'mental-sauna')
  assert.equal(await field(page, '제목').inputValue(), title)
  assert.equal(await coverImage(page).getAttribute('src'), photoPath(cover))
  await read(page, stored.article)
  const preview = await openTab(page, '초안으로 새 창에서 보기')
  try {
    await read(preview, stored.article)
  } finally {
    await preview.close()
  }
  console.log(
    '두 원본 글, 초안 저장과 다시 열기, 사진 방향·크기·비공개 주소·확대 확인',
  )
  return stored.article
}

// Keep the existing ZIP review and its browser state independent. The
// caller may own a single-page context, so open a separate signed-in context.
export async function storyPublicationBrowser({ page, context, base }) {
  const before = await world(base)
  const browser = page.context().browser()
  const studio = await browser.newContext({
    storageState: await (context ?? page.context()).storageState(),
    viewport: { width: 1440, height: 920 },
  })
  const admin = await studio.newPage()
  admin.setDefaultTimeout(45000)
  const guest = await browser.newPage()
  const errors = []
  for (const tab of [admin, guest])
    tab.on('pageerror', (error) => errors.push(error.message))
  try {
    const article = await checkStoryEditing(admin, base)
    const fallback = coverOf('mental-sauna')
    await archiveCover(guest, base, fallback)
    assert.deepEqual(await world(base), before)
    await button(admin, '글·사진 발행').click()
    const preview = await openTab(admin, '글·사진 미리보기')
    try {
      await ready(preview)
      const entry = preview.locator('.visitor-entry[data-story="mental-sauna"]')
      assert.equal(
        await entry.locator('img').getAttribute('src'),
        photoPath(article.cover),
      )
      await entry.click()
      await read(preview, article)
    } finally {
      await preview.close()
    }
    assert.deepEqual(await world(base), before)
    await Promise.all([
      admin.waitForResponse(
        (r) => r.url().endsWith('/api/admin/stories/publish') && r.ok(),
      ),
      button(admin, '글·사진 공개하기').click(),
    ])
    const after = await world(base)
    assert.equal(after.id, before.id)
    assert.equal(after.asset, before.asset)
    assert.equal(
      after.layout.pages.find((p) => p.id === 'mental-sauna').article.record
        .intro,
      copy,
    )
    assert.deepEqual(
      after.layout.pages.find((p) => p.id === 'mental-sauna').article,
      article,
    )
    assert.deepEqual(after.layout.roomTours, before.layout.roomTours)
    await archiveCover(guest, base, photoPath(article.cover, false))
    await guest.goto(base + '/events/mental-sauna')
    await ready(guest)
    await read(guest, article, false)
    await button(admin, '직전 글·사진 복원').click()
    await Promise.all([
      admin.waitForResponse(
        (r) => r.url().endsWith('/api/admin/stories/restore') && r.ok(),
      ),
      admin
        .getByRole('dialog', { name: '직전 글과 사진으로 되돌릴까요?' })
        .getByRole('button', { name: '직전 글·사진 복원' })
        .click(),
    ])
    assert.deepEqual(await world(base), before)
    await archiveCover(guest, base, fallback)
    for (const item of [article.cover, article.poster, article.gallery[0]])
      assert.equal((await fetch(base + photoPath(item, false))).status, 404)
    assert.deepEqual(errors, [])
    console.log(
      '공개 모델·방 순서 유지, 대표 이미지와 포스터·갤러리 개별 수정, 글·사진 공개·복원 확인',
    )
  } catch (error) {
    console.error((await admin.locator('body').innerText()).slice(-950))
    throw error
  } finally {
    await guest.close()
    await studio.close()
  }
}
