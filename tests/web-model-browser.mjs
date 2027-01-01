import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { storyPublicationBrowser } from './story-publication-browser.mjs'
import { verifyProducerGuide } from './web-model-producer-browser.mjs'
import { webModelWorld } from './web-model-world.mjs'

// Usage after npm run build: node tests/web-model-browser.mjs <web ZIP>
const zip = process.argv[2]
if (!zip || !fs.statSync(zip).isFile())
  throw Error('검증용 웹 ZIP 경로를 지정하세요.')
fs.mkdirSync('.world', { recursive: true })
const root = fs.mkdtempSync(path.resolve('.world/web-browser-'))
const key = randomUUID()
const { bytes, model, state } = webModelWorld()
process.env.RIRAGI_DATA = root
const { put, modelDir, buildDir, writeAtomic } =
  await import('../server/world-files.mjs')
const { studioFile } = await import('../server/studio-asset.mjs')
put(path.join(root, 'state.json'), state)
put(path.join(modelDir('initial'), 'catalog.json'), model)
writeAtomic(path.join(modelDir('initial'), 'source.blend'), '')
// This visitor fixture lacks the editor's lighting table. Add a neutral
// placeholder only to the mock editor file, preserving published bytes.
const lut = await sharp({
  create: { width: 1, height: 1, channels: 3, background: '#ffffff' },
})
  .png()
  .toBuffer()
const end = 20 + bytes.readUInt32LE(12)
const doc = JSON.parse(bytes.subarray(20, end))
doc.nodes.find((node) => node.extras?.roomId).extras.studioLighting =
  JSON.stringify({
    lut: lut.toString('base64'),
    areas: [],
    field: {},
    ambientField: {},
  })
const encoded = Buffer.from(JSON.stringify(doc))
const chunk = Buffer.concat([
  encoded,
  Buffer.alloc((4 - (encoded.length % 4)) % 4, 32),
])
const editor = Buffer.concat([
  bytes.subarray(0, 20),
  chunk,
  bytes.subarray(end),
])
editor.writeUInt32LE(editor.length, 8)
editor.writeUInt32LE(chunk.length, 12)
writeAtomic(studioFile('initial'), editor)
writeAtomic(path.join(buildDir('initial'), 'world.glb'), bytes)
const server = spawn(process.execPath, ['server/start.mjs', '--production'], {
  env: {
    ...process.env,
    PORT: '0',
    RIRAGI_HOST: '127.0.0.1',
    RIRAGI_ADMIN_KEY: key,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
console.log('검증 경로', root)
try {
  const [line] = await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('서버 시작 실패')
    }),
  ])
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const admin = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  })
  const visitor = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  })
  const errors = []
  for (const page of [admin, visitor]) {
    page.setDefaultTimeout(60000)
    page.on('pageerror', (e) => {
      console.error(e)
      errors.push(e.message)
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.error(msg.text().slice(0, 300))
    })
    page.on('response', (r) => {
      if (r.status() >= 400 && r.status() !== 401)
        console.log(r.status(), r.url())
    })
  }
  const shot = async (page, name) =>
    page.screenshot({ path: path.join(root, name + '.jpg'), quality: 85 })
  const button = (name) => admin.getByRole('button', { name, exact: true })
  const get = async (url) => (await fetch(origin + url)).json()
  const world = () => get('/api/world')
  const before = await world()
  const status = async () =>
    (await admin.request.get(origin + '/api/admin/web-model')).json()
  const checkReady = (page) =>
    page.waitForFunction(
      () => performance.getEntriesByName('riragi-world-ready').length,
    )
  try {
    await admin.goto(origin + '/studio')
    await admin.getByLabel('관리자 키').fill(key)
    await button('스튜디오 열기').click()
    await checkReady(admin)
    await button('웹 모델 교체').click()
    const input = admin.locator('input[accept=".zip"]')
    await input.waitFor({ state: 'attached' })
    await admin
      .locator('dialog[open]')
      .evaluate((node) =>
        Promise.all(node.getAnimations().map((a) => a.finished)),
      )
    await shot(admin, '1-start')
    await verifyProducerGuide(admin)
    await input.setInputFiles({
      name: 'broken.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('broken'),
    })
    await button('다시 시도').waitFor()
    assert.deepEqual(await world(), before)
    console.log('손상 파일 거절')
    await input.setInputFiles(zip)
    await admin.getByText('모바일 화면도 열어 보세요').waitFor()
    const review = (await status()).review
    assert.equal(review.rooms.length, 8)
    assert.equal(review.cameraCount, 10)
    assert.equal(
      review.rooms.find((r) => r.id === 'shop').stories[0],
      '빈티지 숍의 기록',
    )
    assert.deepEqual(review.rooms.find((r) => r.id === 'release').stories, [])
    assert.equal(
      (await fetch(origin + '/api/admin/web-model/' + review.id + '/asset'))
        .status,
      401,
    )
    assert.equal(
      (await fetch(origin + '/api/world/web-' + review.id)).status,
      404,
    )
    assert.deepEqual(await world(), before)
    assert.ok(await button('공개하기').isDisabled())
    const preview = () =>
      admin.frames().find((f) => f.url().includes('?webPreview='))
    const desktop = preview()
    assert.equal(await desktop.evaluate(() => innerWidth), 1280)
    await shot(admin, '2-desktop')
    await desktop
      .locator('.tour-card:not([inert])')
      .getByRole('button', { name: '글 읽기', exact: true })
      .click()
    await desktop.locator('#detail[open] .article-hero').waitFor()
    console.log(
      '비공개 데스크톱',
      review.rooms.map((r) => r.name),
    )
    await admin.getByRole('radio', { name: '모바일' }).click()
    const confirm = button('방과 행사 연결을 확인했습니다')
    await confirm.waitFor()
    assert.equal(await preview().evaluate(() => innerWidth), 390)
    await shot(admin, '3-mobile')
    console.log('비공개 모바일')
    await confirm.click()
    await button('공개하기').click()
    await admin.getByText('웹 모델을 공개했습니다.', { exact: false }).waitFor()
    const after = await world()
    assert.equal(after.id, review.id)
    assert.deepEqual(after.layout.pages, before.layout.pages)
    assert.equal(after.layout.roomTours[0].room, 'shop')
    assert.equal(
      (
        await admin.request
          .get(origin + '/api/admin/draft')
          .then((r) => r.json())
      ).id,
      state.draft.id,
    )
    await visitor.goto(origin)
    await checkReady(visitor)
    const card = visitor.locator('.tour-card:not([inert])')
    await card.locator('.tour-thumb img').evaluate((img) => img.decode())
    await shot(visitor, '4-public')
    await card.getByRole('button', { name: '글 읽기', exact: true }).click()
    await visitor.locator('#detail[open] .article-hero').waitFor()
    assert.match(
      await visitor.locator('#detail .poster-caption').innerText(),
      /연희예술극장/,
    )
    await shot(visitor, '5-article')
    await visitor.goto(origin + '/events/vintage-story')
    await visitor.getByText(state.draft.layout.pages[0].body).waitFor()
    assert.equal(
      await visitor
        .getByRole('link', { name: /원문 보기/ })
        .getAttribute('href'),
      state.draft.layout.pages[0].url,
    )
    console.log('공개 모델과 사진·본문·공유 주소 확인')
    await admin.keyboard.press('Escape')
    await storyPublicationBrowser({
      page: admin,
      context: admin.context(),
      base: origin,
    })
    await button('웹 모델 교체').click()
    await button('직전 공개본 복원').click()
    await admin
      .getByRole('dialog', { name: '직전 공개본으로 되돌릴까요?' })
      .getByRole('button', { name: '직전 공개본 복원' })
      .click()
    await admin
      .getByText('직전 공개본을 복원했습니다.', { exact: false })
      .waitFor()
    assert.deepEqual(await world(), before)
    await visitor.goto(origin)
    await checkReady(visitor)
    await shot(visitor, '6-restored')
    assert.deepEqual(errors, [])
    console.log('직전 장면 복원 완료')
    // Use a file input only as a source of a real disk-backed File for the
    // drop event. This avoids serializing an entire ZIP through the test driver.
    const picker = await admin.evaluateHandle(() => {
      const node = document.createElement('input')
      node.type = 'file'
      node.hidden = true
      document.body.append(node)
      return node
    })
    await picker.setInputFiles(zip)
    await input.evaluate((node, source) => {
      const transfer = new DataTransfer()
      transfer.items.add(source.files[0])
      node.parentElement.dispatchEvent(
        new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        }),
      )
      source.remove()
    }, picker)
    await button('교체 취소').waitFor()
    const cancelled = (await status()).review.id
    await button('교체 취소').click()
    await admin
      .getByRole('dialog', { name: '교체를 취소할까요?' })
      .getByRole('button', { name: '교체 취소' })
      .click()
    await admin.getByText('교체를 취소했습니다.', { exact: false }).waitFor()
    assert.equal((await status()).review, null)
    assert.equal(fs.existsSync(buildDir('web-' + cancelled)), false)
    assert.deepEqual(await world(), before)
    assert.deepEqual(errors, [])
    console.log('끌어놓기와 교체 취소 확인')
  } catch (e) {
    console.log((await admin.locator('body').innerText()).slice(-780))
    await shot(admin, 'error')
    await shot(visitor, 'visitor-error')
    throw e
  }
} finally {
  await browser?.close()
  server.kill()
}
