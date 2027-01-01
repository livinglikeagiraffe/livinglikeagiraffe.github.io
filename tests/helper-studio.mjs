import { studioPage } from './studio-page.mjs'
// The studio in real Chrome against a simulated helper and publishing server.
// Every bridge port is intercepted, so a helper installed on this computer is
// never asked.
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
  olderBridgeOrigins,
  publisherVersion,
} from '../shared/helper-connection.mjs'

export async function helperStudio() {
  const root = fs.mkdtempSync(path.resolve('.world/browser-'))
  copyPreparedWorld(root)
  const key = randomUUID()
  const server = spawn(process.execPath, ['server/start.mjs', '--production'], {
    env: {
      ...process.env,
      PORT: '0',
      RIRAGI_DATA: root,
      RIRAGI_ADMIN_KEY: key,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  // An exception inside a route handler skips `finally`; never leave the server.
  process.on('exit', () => server.kill('SIGKILL'))
  const limit = setTimeout(() => {
    console.error('90초 안에 끝나지 않았습니다.')
    process.exit(1)
  }, 90000)
  const [line] = await once(server.stdout, 'data')
  const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0]
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-swiftshader'],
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
    approved: null,
  }
  const cloud = {
    job: null,
    characters: null,
    upload: false,
    published: 'live',
    signedOut: false,
  }
  const ticketOf = (job) =>
    origin + '/api/helper/' + job.id + '#' + 'a'.repeat(64)
  const ticket = () => ticketOf(cloud.job)
  const request = (revision) => {
    cloud.job = { id: randomUUID(), kind: 'review', revision, status: '대기' }
    return cloud.job.id
  }

  async function newContext(options) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 850 },
      ...options,
    })
    context.setDefaultTimeout(15000)
    context.on('page', (page) =>
      page.on('pageerror', (e) => errors.push(e.message)),
    )
    const bridges = [bridgeOrigin, ...olderBridgeOrigins]
    await context.route(
      (url) => bridges.includes(url.origin),
      async (route) => {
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
        if (url.pathname === '/pair') {
          const known = bridge.approved && data.code === bridge.approved
          return reply(known ? { key: secret.toString('hex') } : {})
        }
        const sealed = Buffer.from(data.sealed, 'base64')
        const open = createDecipheriv(
          'aes-256-gcm',
          secret,
          sealed.subarray(0, 12),
        )
        open.setAuthTag(sealed.subarray(-16))
        const text =
          open.update(sealed.subarray(12, -16), null, 'utf8') +
          open.final('utf8')
        const job = [cloud.job, cloud.characters].find(
          (job) => job && ticketOf(job) === text,
        )
        assert.ok(job, '모르는 작업을 맡겼습니다: ' + text)
        bridge.runs.push(data.retry)
        const baking = job === cloud.job
        bridge.jobs[job.id] = baking
          ? { stage: '조명 굽기', bakePercent: 34, minutesLeft: 8 }
          : { stage: '캐릭터 최적화' }
        job.status = baking ? '베이크' : '최적화'
        return reply({ stage: bridge.jobs[job.id].stage })
      },
    )
    // Later routes run first: a session that ended answers nothing else.
    const serve = (path, answer) =>
      context.route('**/api/admin/' + path, async (route) =>
        cloud.signedOut
          ? route.fulfill({
              status: 401,
              json: { error: '스튜디오 로그인이 필요합니다.' },
            })
          : answer(route),
      )
    await serve('draft', async (route) => {
      const response = await route.fetch()
      if (!response.ok()) return route.fulfill({ response })
      const body = await response.json()
      return route.fulfill({
        response,
        json: { ...body, publishing: 'helper' },
      })
    })
    await serve('status', (route) => {
      const running = ['대기', '베이크'].includes(cloud.job?.status)
      return route.fulfill({
        json: {
          published: cloud.published,
          previous: false,
          job: cloud.upload ? null : cloud.job,
          characterBuild: cloud.characters,
          helper: !cloud.upload && running ? ticket() : null,
        },
      })
    })
    await serve('reviews', (route) =>
      route.fulfill({
        json: { job: request(route.request().postDataJSON().revision) },
      }),
    )
    await serve('reviews/cancel', (route) => {
      assert.equal(route.request().postDataJSON().job, cloud.job.id)
      cloud.job.status = '취소'
      return route.fulfill({ json: { ok: true } })
    })
    await serve('characters/prepare', (route) =>
      route.fulfill({
        json: cloud.characters
          ? { ...cloud.characters, ticket: ticketOf(cloud.characters) }
          : { ready: true },
      }),
    )
    await serve('upload-status', (route) =>
      route.fulfill({
        json: cloud.upload
          ? {
              id: cloud.job.id,
              status: cloud.job.status,
              helper: cloud.job.status === '검토 가능' ? null : ticket(),
            }
          : {},
      }),
    )
    await serve('compare/*', (route) =>
      route.fulfill({ status: 400, json: { error: '비교할 수 없는 파일' } }),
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
    return context
  }

  async function signIn(page) {
    await page.goto(origin + '/studio')
    await page.getByLabel('관리자 키').fill(key)
    await page.getByRole('button', { name: '스튜디오 열기' }).click()
    await studioPage(page).area('원본 편집')
  }

  // The links that would open the installed app.
  async function launchesOf(page) {
    const launches = []
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Page.enable')
    cdp.on('Page.frameRequestedNavigation', ({ url }) => {
      if (url.startsWith('giraffe-studio:')) launches.push(url)
    })
    return { launches, cdp }
  }

  function publishPanel(page) {
    const panel = page.getByRole('dialog', { name: '발행' })
    const button = (name) => panel.getByRole('button', { name, exact: true })
    return {
      panel,
      button,
      // Chrome asks before opening an app, and that dialog swallows real clicks.
      press: (name) => button(name).dispatchEvent('click'),
      sees: (text) =>
        panel
          .getByText(text)
          .first()
          .waitFor({ timeout: 9000 })
          .catch(async () => {
            const shown = await panel.innerText()
            assert.fail(
              text + ' 대신 보인 화면: ' + shown + JSON.stringify(bridge),
            )
          }),
    }
  }

  async function close() {
    clearTimeout(limit)
    await browser.close()
    server.kill()
    await once(server, 'exit')
    fs.rmSync(root, { recursive: true, force: true })
  }

  return {
    origin,
    key,
    secret,
    browser,
    errors,
    bridge,
    cloud,
    request,
    newContext,
    signIn,
    launchesOf,
    publishPanel,
    close,
  }
}
