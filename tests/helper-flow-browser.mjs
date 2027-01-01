// The publish panel from the first installation to review and update.
import path from 'node:path'
import assert from 'node:assert/strict'
import { bridgePort, publisherVersion } from '../shared/helper-connection.mjs'
import { helperStudio } from './helper-studio.mjs'
import { studioPage } from './studio-page.mjs'

const shots = process.argv[2]
const studio = await helperStudio()
const { origin, secret, browser, errors, bridge, cloud, request } = studio
try {
  const context = await studio.newContext()
  const page = await context.newPage()
  const { launches, cdp } = await studio.launchesOf(page)
  await studio.signIn(page)
  const { panel, button, press, sees } = studio.publishPanel(page)
  const prepare = button('공개 전 미리보기 만들기')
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
  await button('만들기 취소').hover()
  await page.mouse.down()
  // The panel redraws every three seconds, also while a button is held.
  await page.waitForTimeout(3500)
  await page.mouse.up()
  await page
    .getByRole('dialog', { name: '결과 만들기를 취소할까요?' })
    .getByRole('button', { name: '만들기 취소' })
    .click()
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
  await button('공개 전 미리보기 열기').waitFor()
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
  await press('공개 전 미리보기 만들기')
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
  await fresh.addInitScript(() => window.setLoopback('prompt'))
  bridge.asked = 0
  await fresh.goto(origin + '/studio')
  await fresh.getByRole('tab', { name: '원본 편집' }).click()
  await fresh.getByRole('button', { name: '발행', exact: true }).click()
  await fresh.getByText(/브라우저가 물으면 ‘허용’을 누르세요/).waitFor()
  assert.equal(bridge.asked, 0)
  bridge.runs = []
  await fresh.getByRole('button', { name: '공개 전 미리보기 만들기' }).click()
  await fresh.getByText('약 8분 남음').waitFor()
  assert.deepEqual(bridge.runs, [false])
  cloud.job = null
  await fresh.keyboard.press('Escape')

  // The Blender dialog mentions the helper only once a file is waiting for it.
  await studioPage(fresh).more('Blender 파일')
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
  console.log(
    '도우미 설치·연결·자동 시작·취소·재개·인계·업데이트·권한 차단 확인',
  )
} finally {
  await studio.close()
}
