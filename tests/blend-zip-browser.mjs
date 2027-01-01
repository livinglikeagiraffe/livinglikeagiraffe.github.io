import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import { chromium } from 'playwright'
import { webModelWorld } from './web-model-world.mjs'

// Run with a prepared test service and the v32 source archive:
// node tests/blend-zip-browser.mjs <source ZIP>
// The child inherits RIRAGI_DIST and BLEND_ZIP_PYTHON. Use a clean store,
// random admin key and OS-assigned port, independent of any open studio.
const zip = process.argv[2]
if (!zip || !fs.statSync(zip).isFile())
  throw Error('검증용 원본 ZIP 경로를 지정하세요.')
fs.mkdirSync('.world', { recursive: true })
const root = fs.mkdtempSync(path.resolve('.world/blend-browser-'))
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
    args: [
      '--enable-unsafe-swiftshader',
      '--disable-background-timer-throttling',
    ],
  })
  const admin = await browser.newPage({
    viewport: { width: 1440, height: 920 },
  })
  const visitor = await browser.newPage({
    viewport: { width: 1280, height: 850 },
  })
  const errors = []
  for (const page of [admin, visitor]) {
    page.setDefaultTimeout(150_000)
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
    await shot(admin, '01-select')
    await input.setInputFiles({
      name: 'damaged.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from('broken'),
    })
    await button('다시 시도').waitFor()
    assert.deepEqual(await world(), before)
    const upload = admin.waitForResponse(
      (r) =>
        r.url().startsWith(origin + '/api/admin/blend-zip?') &&
        r.request().method() === 'POST',
    )
    await input.setInputFiles(zip)
    const response = await upload
    // Chrome may evict the intercepted XHR body on a large upload.
    assert.ok(response.ok(), String(response.status()))
    const first = await status()
    assert.ok(first.bake?.id)
    assert.equal(
      response.request().headers()['content-type'],
      'application/octet-stream',
    )
    await button('나중에 확인').waitFor()
    await shot(admin, '02-working')
    await button('나중에 확인').click()
    await admin
      .getByRole('dialog', { name: '웹 모델 교체' })
      .waitFor({ state: 'hidden' })
    assert.deepEqual(await world(), before)
    await button('웹 모델 교체').click()
    await button('작업 취소').click()
    await admin
      .getByRole('dialog', { name: '원본 작업을 취소할까요?' })
      .getByRole('button', { name: '계속 만들기' })
      .click()
    await button('나중에 확인').waitFor()
    assert.equal((await status()).bake?.id, first.bake.id)
    assert.equal(await input.count(), 0)
    console.log('원본 ZIP 전송, 작업 재접속 및 취소 철회 확인')
    // Wait for the UI to discover readiness. Never publish through the API.
    const done = admin.getByText('모바일 화면도 열어 보세요')
    await done
      .or(button('파일 다시 선택'))
      .or(button('최신 상태 확인'))
      .or(button('미리보기 다시 시도'))
      .first()
      .waitFor({ timeout: 90 * 60_000 })
    assert.ok(
      await done.isVisible(),
      (await admin.locator('body').innerText()).slice(-700),
    )
    const { review, bake } = await status()
    assert.ok(!bake)
    assert.ok(review.baked)
    assert.equal(review.rooms.length, 8)
    assert.equal(review.cameraCount, 1)
    assert.ok(
      review.rooms
        .find((r) => r.id === 'shop')
        .stories.includes('빈티지 숍의 기록'),
    )
    assert.deepEqual(review.rooms.find((r) => r.id === 'release').stories, [])
    assert.equal(
      (await fetch(origin + '/api/admin/web-model/' + review.id + '/asset'))
        .status,
      401,
    )
    assert.deepEqual(await world(), before)
    const preview = () =>
      admin.frames().find((f) => f.url().includes('?webPreview='))
    assert.equal(await preview().evaluate(() => innerWidth), 1280)
    await shot(admin, '03-desktop')
    assert.ok(await button('공개하기').isDisabled())
    const desktop = preview()
    await desktop
      .locator('.tour-card:not([inert])')
      .getByRole('button', { name: '글 읽기', exact: true })
      .click()
    await desktop.locator('#detail[open] .article-hero').waitFor()
    await admin.getByRole('radio', { name: '모바일' }).click()
    const confirm = button('방과 행사 연결을 확인했습니다')
    await confirm.waitFor()
    assert.equal(await preview().evaluate(() => innerWidth), 390)
    await shot(admin, '04-mobile')
    assert.ok(await button('공개하기').isDisabled())
    await confirm.click()
    assert.deepEqual(await world(), before)
    await button('공개하기').click()
    await admin.getByText('웹 모델을 공개했습니다.', { exact: false }).waitFor()
    const after = await world()
    assert.equal(after.id, review.id)
    assert.deepEqual(after.layout.pages, before.layout.pages)
    assert.equal(
      (await (await admin.request.get(origin + '/api/admin/draft')).json()).id,
      state.draft.id,
    )
    await visitor.goto(origin)
    await checkReady(visitor)
    await shot(visitor, '05-public')
    await visitor
      .locator('.tour-card:not([inert])')
      .getByRole('button', { name: '글 읽기', exact: true })
      .click()
    await visitor.locator('#detail[open] .article-hero').waitFor()
    await visitor.goto(origin + '/events/vintage-story')
    await visitor.getByText(before.layout.pages[0].body).waitFor()
    console.log(
      'v32 고정 배경 미리보기 두 화면, 연결 확인, 공개, 방문자 글 확인',
    )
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
    await shot(visitor, '06-restored')
    assert.deepEqual(errors, [])
    console.log('이전 모델과 행사 복원 완료')
  } catch (error) {
    console.error((await admin.locator('body').innerText()).slice(-900))
    await shot(admin, 'error')
    throw error
  }
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, 'exit')
    server.kill()
    await stopped
  }
}
