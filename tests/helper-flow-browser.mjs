// The publish panel against a simulated helper in real Chrome. Every bridge
// port is intercepted, so a helper installed on this computer is never asked.
import {
  createDecipheriv,
  createHmac,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { copyPreparedWorld } from './prepared-world.mjs'
import {
  bridgeOrigin,
  bridgePort,
  olderBridgeOrigins,
  publisherVersion,
} from '../shared/helper-connection.mjs'

const shots = process.argv[2]
const root = fs.mkdtempSync(path.resolve('.world/browser-'))
copyPreparedWorld(root)
const key = randomUUID()
const server = spawn(process.execPath, ['server/start.mjs', '--production'], {
  env: { ...process.env, PORT: '0', RIRAGI_DATA: root, RIRAGI_ADMIN_KEY: key },
  stdio: ['ignore', 'pipe', 'inherit'],
})
// An exception inside a route handler skips `finally`; never leave the server.
process.on('exit', () => server.kill('SIGKILL'))
const limit = setTimeout(() => {
  console.error('75초 안에 끝나지 않았습니다.')
  process.exit(1)
}, 75000)
let browser
try {
  const [line] = await once(server.stdout, 'data')
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-swiftshader'],
  })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 850 },
  })
  const secret = randomBytes(32)
  const errors = []
  // `port` is where a helper listens; null means it is not running.
  const bridge = {
    port: null,
    version: publisherVersion,
    jobs: {},
    runs: [],
    asked: 0,
  }
  const cloud = { job: null, upload: false, published: 'live' }
  const ticket = () =>
    origin + '/api/helper/' + cloud.job.id + '#' + 'a'.repeat(64)

  const bridges = [bridgeOrigin, ...olderBridgeOrigins]
  await context.route((url) => bridges.includes(url.origin), async (route) => {
    const url = new URL(route.request().url())
    if (Number(url.port) !== bridge.port)
      return route.abort('connectionrefused')
    const data = route.request().postDataJSON()
    const reply = (body) =>
      route.fulfill({
        json: body,
        headers: { 'Access-Control-Allow-Origin': origin },
      })
    if (url.pathname === '/status') {
      bridge.asked++
      return reply({
        proof: createHmac('sha256', secret)
          .update(data.challenge)
          .digest('hex'),
        publisherVersion: bridge.version,
        update: data.version === bridge.version ? undefined : bridge.update,
        ...bridge.jobs[data.job],
      })
    }
    const sealed = Buffer.from(data.sealed, 'base64')
    const open = createDecipheriv('aes-256-gcm', secret, sealed.subarray(0, 12))
    open.setAuthTag(sealed.subarray(-16))
    const text =
      open.update(sealed.subarray(12, -16), null, 'utf8') + open.final('utf8')
    assert.equal(text, ticket())
    bridge.runs.push(data.retry)
    bridge.jobs[cloud.job.id] = {
      stage: '조명 굽기',
      bakePercent: 34,
      minutesLeft: 8,
    }
    cloud.job.status = '베이크'
    return reply({ stage: '조명 굽기' })
  })
  await context.route('**/api/admin/draft', async (route) => {
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const body = await response.json()
    return route.fulfill({ response, json: { ...body, publishing: 'helper' } })
  })
  await context.route('**/api/admin/status', (route) =>
    route.fulfill({
      json: {
        published: cloud.published,
        previous: false,
        job: cloud.upload ? null : cloud.job,
        helper:
          !cloud.upload &&
          cloud.job &&
          ['대기', '베이크'].includes(cloud.job.status)
            ? ticket()
            : null,
      },
    }),
  )
  const request = (revision) => {
    cloud.job = { id: randomUUID(), kind: 'review', revision, status: '대기' }
    return cloud.job.id
  }
  await context.route('**/api/admin/reviews', (route) =>
    route.fulfill({
      json: { job: request(route.request().postDataJSON().revision) },
    }),
  )
  await context.route('**/api/admin/reviews/cancel', (route) => {
    assert.equal(route.request().postDataJSON().job, cloud.job.id)
    cloud.job = null
    return route.fulfill({ json: { ok: true } })
  })
  await context.route('**/api/admin/upload-status', (route) =>
    route.fulfill({
      json: cloud.upload
        ? { id: cloud.job.id, status: cloud.job.status, helper: ticket() }
        : {},
    }),
  )
  await context.addInitScript(() => {
    const status = Object.assign(new EventTarget(), { state: 'granted' })
    const query = navigator.permissions.query.bind(navigator.permissions)
    navigator.permissions.query = (d) =>
      d.name === 'loopback-network' ? Promise.resolve(status) : query(d)
    window.setLoopback = (state) => {
      status.state = state
      status.dispatchEvent(new Event('change'))
    }
  })
  context.setDefaultTimeout(15000)
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  const launches = []
  const cdp = await context.newCDPSession(page)
  await cdp.send('Page.enable')
  cdp.on('Page.frameRequestedNavigation', ({ url }) => {
    if (url.startsWith('giraffe-studio:')) launches.push(url)
  })
  await page.goto(origin + '/studio')
  await page.getByLabel('관리자 키').fill(key)
  await page.getByRole('button', { name: '스튜디오 열기' }).click()
  const panel = page.getByRole('dialog', { name: '발행' })
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const sees = (text) =>
    panel
      .getByText(text)
      .first()
      .waitFor({ timeout: 9000 })
      .catch(async () => {
        const shown = await panel.innerText()
        assert.fail(text + ' 대신 보인 화면: ' + shown + JSON.stringify(bridge))
      })
  const prepare = button('비공개 미리보기 만들기')
  // Chrome asks before opening an app, and that dialog swallows real clicks.
  const press = (name) => button(name).dispatchEvent('click')
  let count = 0
  // One main action at a time, whatever the situation.
  async function look(name) {
    assert.ok((await panel.locator('.ui-button--primary').count()) <= 1, name)
    if (shots)
      await panel.screenshot({
        path: path.join(shots, ++count + '-' + name + '.png'),
      })
  }

  // One button from the start: asking for the preview installs what it needs,
  // and the request waits for the helper.
  await page.getByRole('button', { name: '발행', exact: true }).click()
  await sees(/처음 한 번만 도우미를 설치합니다/)
  await look('absent')
  const download = page.waitForEvent('download')
  await prepare.click()
  assert.match((await download).url(), /giraffe-publisher-mac\.zip/)
  await sees('도우미를 설치하세요')
  await sees('연결되면 바로 시작합니다.')
  await look('installing')

  // The launcher opens its own tab, which closes itself; the first one goes on.
  bridge.port = bridgePort
  const system = await browser.newBrowserCDPSession()
  const { targetInfo } = await cdp.send('Target.getTargetInfo')
  // A tab from outside the browser starts with this address, unlike newPage().
  const opened = context.waitForEvent('page')
  await system.send('Target.createTarget', {
    url: origin + '/studio#helper=' + secret.toString('hex'),
    browserContextId: targetInfo.browserContextId,
  })
  const second = await opened
  if (!second.isClosed()) await second.waitForEvent('close')
  await page.bringToFront()
  await sees('조명 굽기 · 34% · 약 8분 남음')
  assert.match(await page.title(), /^34% · /)
  assert.deepEqual(bridge.runs, [false])

  // Cancelling returns to the start without blaming an edit.
  page.once('dialog', (dialog) => dialog.accept())
  await button('만들기 취소').hover()
  await page.mouse.down()
  // The panel redraws every three seconds, also while a button is held.
  await page.waitForTimeout(3500)
  await page.mouse.up()
  await prepare.waitFor()
  assert.equal(await panel.getByText('취소되었습니다').count(), 0)
  await look('ready')
  bridge.runs = []

  // The same click also turns on a helper that is off.
  bridge.port = null
  const off = Date.now() + 9000
  while (bridge.asked && Date.now() < off) {
    bridge.asked = 0
    await page.waitForTimeout(3500)
  }
  await prepare.click()
  await sees('도우미를 켜는 중')
  assert.deepEqual(launches, ['giraffe-studio://start'])
  await look('starting')
  bridge.port = bridgePort
  await sees('조명 굽기 · 34%')
  assert.deepEqual(bridge.runs, [false])
  await look('baking')

  // The helper was closed midway: turning it on is enough to resume.
  bridge.port = null
  bridge.jobs = {}
  await sees('도우미가 꺼져 있습니다')
  await look('closed-midway')
  await press('도우미 켜기')
  bridge.port = bridgePort
  await sees('조명 굽기 · 34%')
  assert.deepEqual(bridge.runs, [false, true])

  // Reviewing needs no helper, so a stopped one is not mentioned. Someone in
  // another tab sees on this one that the result is ready.
  bridge.port = null
  const hide = (hidden) =>
    page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: hidden,
      })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
  await hide(true)
  cloud.job.status = '검토 가능'
  await page.waitForFunction(() => document.title.startsWith('✓ '))
  await hide(false)
  assert.equal(await page.title(), 'Living Like A Giraffe')
  await button('공개 전 미리보기').waitFor()
  assert.equal(await panel.getByRole('group', { name: '도우미' }).count(), 0)
  await look('review')

  // A job from another computer is offered, never taken silently.
  bridge.port = bridgePort
  const revision = cloud.job.revision
  request(revision)
  await sees('아직 처리하는 컴퓨터가 없습니다')
  await look('unclaimed')
  cloud.job.status = '베이크'
  await sees('다른 컴퓨터에서 처리하고 있습니다')
  assert.equal(bridge.runs.length, 2)
  await look('elsewhere')
  await press('멈췄다면 이 컴퓨터에서 이어서 처리')
  await sees('조명 굽기 · 34%')
  assert.deepEqual(bridge.runs, [false, true, true])

  // A helper from before v13 has to be replaced by hand once.
  cloud.job = null
  Object.assign(bridge, { port: 49732, version: '5' })
  await sees(/이번 한 번만 새로 설치합니다/)
  await look('outdated')

  // Later ones update themselves; a request made meanwhile just waits.
  Object.assign(bridge, {
    port: bridgePort,
    version: '12.5',
    update: { stage: 'Blender를 내려받는 중' },
    jobs: {},
    runs: [],
  })
  await panel.getByText(/이번 한 번만/).waitFor({ state: 'hidden' })
  await press('비공개 미리보기 만들기')
  await sees('도우미를 업데이트하는 중')
  await sees('Blender를 내려받는 중')
  await look('updating')
  bridge.update = { error: '인터넷 연결을 확인하세요.' }
  await sees('도우미를 업데이트하지 못했습니다')
  bridge.update = { stage: '설치를 확인하는 중' }
  await sees('설치를 확인하는 중')
  bridge.port = null
  await page.waitForTimeout(2500)
  await sees('도우미를 업데이트하는 중')
  Object.assign(bridge, { port: bridgePort, version: publisherVersion })
  await sees('조명 굽기 · 34% · 약 8분 남음')
  assert.deepEqual(bridge.runs, [false])

  cloud.job = null
  await prepare.waitFor()
  await page.evaluate(() => window.setLoopback('denied'))
  await sees('브라우저가 도우미 연결을 막고 있습니다')
  await look('blocked')
  await page.evaluate(() => window.setLoopback('granted'))
  await prepare.waitFor()

  if (shots) await page.screenshot({ path: path.join(shots, 'studio.png') })
  await page.close()

  // Chrome's own question appears only after the editor asks to connect.
  const fresh = await context.newPage()
  fresh.on('pageerror', (e) => errors.push(e.message))
  await fresh.addInitScript(() => window.setLoopback('prompt'))
  bridge.asked = 0
  await fresh.goto(origin + '/studio')
  await fresh.getByRole('button', { name: '발행', exact: true }).click()
  await fresh.getByText(/브라우저가 물으면 ‘허용’을 누르세요/).waitFor()
  assert.equal(bridge.asked, 0)
  bridge.runs = []
  await fresh.getByRole('button', { name: '비공개 미리보기 만들기' }).click()
  await fresh.getByText('약 8분 남음').waitFor()
  assert.deepEqual(bridge.runs, [false])
  cloud.job = null
  await fresh.keyboard.press('Escape')

  // The Blender dialog mentions the helper only once a file is waiting for it.
  await fresh.getByRole('button', { name: 'Blender 파일' }).click()
  const files = fresh.getByRole('dialog', { name: 'Blender 파일' })
  await files.getByText('수정한 파일 올리기').waitFor()
  assert.equal(await files.getByRole('group', { name: '도우미' }).count(), 0)
  bridge.runs = []
  request('upload')
  cloud.upload = true
  await files.getByRole('button', { name: '이 컴퓨터에서 처리' }).click()
  await files.getByText('약 8분 남음').waitFor()
  assert.deepEqual(bridge.runs, [false])
  if (shots) await files.screenshot({ path: path.join(shots, 'files.png') })

  assert.deepEqual(errors, [])
  console.log('도우미 설치·연결·자동 시작·취소·재개·인계·업데이트·권한 차단 확인')
} finally {
  clearTimeout(limit)
  await browser?.close()
  server.kill()
  await once(server, 'exit')
  fs.rmSync(root, { recursive: true, force: true })
}
