import { studioPage } from './studio-page.mjs'
// What the studio does when something changed behind its back: another browser,
// an older tab, an ended session, a helper that stopped.
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import assert from 'node:assert/strict'
import { bridgePort, publisherVersion } from '../shared/helper-connection.mjs'
import { helperStudio } from './helper-studio.mjs'

const shots = process.argv[2]
const studio = await helperStudio()
const { origin, key, errors, bridge, cloud, request } = studio
try {
  const context = await studio.newContext()
  const page = await context.newPage()
  const { launches } = await studio.launchesOf(page)
  await studio.signIn(page)
  const { panel, button, press, sees } = studio.publishPanel(page)
  const prepare = '공개 전 미리보기 만들기'
  const shoot = (name) =>
    shots && page.screenshot({ path: path.join(shots, name + '.png') })
  const publish = page.getByRole('button', { name: /^발행/ })

  const openPanel = async () =>
    (await panel.isVisible()) || publish.dispatchEvent('click')

  // Reloading during the installation keeps its instructions.
  await openPanel()
  const download = page.waitForEvent('download')
  await button(prepare).click()
  await download
  await sees('도우미를 설치하세요')
  await page.reload()
  await studioPage(page).area('원본 편집')
  await openPanel()
  await sees('도우미를 설치하세요')

  // The app handed its key to another browser: this tab asks for its own.
  bridge.port = bridgePort
  await page.waitForTimeout(11000)
  await sees('이 브라우저를 도우미에 연결하세요')
  await shoot('unpaired')
  await press('연결')
  await sees('도우미를 여는 중')
  const [, code] = /^giraffe-studio:\/\/pair\/([0-9a-f]{64})$/.exec(
    launches.at(-1),
  )
  assert.deepEqual(bridge.runs, [])
  bridge.approved = code
  await sees('조명 굽기 · 34% · 약 8분 남음')
  assert.deepEqual(bridge.runs, [false])

  // The panel redraws with every percent and keeps the keyboard's place.
  await button('만들기 취소').focus()
  bridge.jobs[cloud.job.id].bakePercent = 35
  await sees('조명 굽기 · 35%')
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    '만들기 취소',
  )

  // An ended session never leaves progress standing, and continues by itself.
  cloud.signedOut = true
  await sees('로그인이 만료되었습니다')
  await shoot('signed-out')
  assert.doesNotMatch(await page.title(), /%/)
  const dialog = page.getByRole('dialog', { name: '다시 로그인' })
  async function answer() {
    await dialog.getByLabel('관리자 키').fill(key)
    cloud.signedOut = false
    await dialog
      .getByRole('button', { name: '로그인', exact: true })
      .dispatchEvent('click')
    await dialog.waitFor({ state: 'detached' })
  }
  // Signing in from another tab is enough.
  const topBar = page.locator('.save-status')
  await topBar.getByText('다시 로그인').waitFor()
  cloud.signedOut = false
  await sees('조명 굽기 · 35%')
  await topBar.getByText('저장됨').waitFor()
  cloud.signedOut = true
  await sees('로그인이 만료되었습니다')
  await press('다시 로그인')
  await answer()
  await openPanel()
  await sees('조명 굽기 · 35%')

  // A helper that will be replaced still reports the job it is finishing.
  Object.assign(bridge, {
    version: 'older',
    update: { stage: '하던 작업을 마치는 대로 업데이트합니다' },
  })
  bridge.jobs[cloud.job.id].bakePercent = 36
  await sees('조명 굽기 · 36%')
  assert.equal(await panel.getByText('업데이트').count(), 0)
  Object.assign(bridge, { version: publisherVersion, update: undefined })

  // Someone else cancelled: nobody blames an edit.
  cloud.job.status = '취소'
  await button(prepare).waitFor()
  assert.equal(await panel.getByText('초안이 바뀌어').count(), 0)

  // What was asked for during the ended session happens after signing in.
  cloud.signedOut = true
  await press(prepare)
  await answer()
  await page.waitForTimeout(500)
  await openPanel()
  await sees('조명 굽기 · 34%')

  // Ready: also said outside the panel.
  await publish.dispatchEvent('click')
  await panel.waitFor({ state: 'hidden' })
  cloud.job.status = '검토 가능'
  await page.getByText('공개 전 미리보기가 준비되었습니다.').waitFor()
  await shoot('ready')

  // Character files resume in the same way as a bake.
  Object.assign(bridge, { runs: [], jobs: {} })
  cloud.characters = { id: randomUUID(), status: '대기' }
  await page
    .getByRole('tab', { name: '자료실', exact: true })
    .dispatchEvent('click')
  const helper = page
    .getByLabel('자료실 목록')
    .getByRole('group', { name: '도우미' })
  await helper.getByText('캐릭터 최적화').waitFor()
  assert.deepEqual(bridge.runs, [false])
  bridge.port = null
  bridge.jobs = {}
  await helper.getByText('도우미가 꺼져 있습니다').waitFor()
  await shoot('characters-off')
  bridge.port = bridgePort
  await helper.getByText('캐릭터 최적화').waitFor()
  assert.deepEqual(bridge.runs, [false, true])
  cloud.characters = null

  // The Blender dialog neither stands still nor hides that the session ended.
  request('upload')
  cloud.upload = true
  await page
    .getByRole('button', { name: '더보기', exact: true })
    .dispatchEvent('click')
  await page
    .getByRole('menuitem', { name: 'Blender 파일' })
    .dispatchEvent('click')
  const files = page.getByRole('dialog', { name: 'Blender 파일' })
  await files
    .getByRole('button', { name: '이 컴퓨터에서 처리' })
    .dispatchEvent('click')
  await files.getByText('조명 굽기 · 34%').waitFor()
  cloud.signedOut = true
  await files.getByText('로그인이 만료되었습니다').waitFor()
  await shoot('files-signed-out')
  bridge.jobs[cloud.job.id].bakePercent = 80
  cloud.signedOut = false
  await files.getByText('조명 굽기 · 80%').waitFor()
  // A file that cannot be compared says so instead of standing at 80%.
  cloud.job.status = '검토 가능'
  await files.getByText('비교할 수 없는 파일').waitFor()
  assert.equal(await files.getByText('조명 굽기').count(), 0)
  await files.getByRole('button', { name: '닫기' }).dispatchEvent('click')
  cloud.upload = false

  // A newer studio was released while this tab stayed open.
  Object.assign(bridge, { version: '99', update: { studioChanged: true } })
  cloud.job = null
  await openPanel()
  await sees('스튜디오가 업데이트되었습니다')
  await shoot('stale')
  const reloaded = page.waitForEvent('load')
  await press('새로 고침')
  await reloaded
  Object.assign(bridge, { version: publisherVersion, update: undefined })
  await page.close()

  // Safari cannot reach the helper, so it never starts what would not end.
  const safari = await studio.newContext({
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  })
  // Only Chromium has this; its emulation reports an Intel Mac.
  await safari.addInitScript(() =>
    Object.defineProperty(navigator, 'userAgentData', { value: undefined }),
  )
  const other = await safari.newPage()
  request('x')
  cloud.job = null
  await studio.signIn(other)
  await other.getByRole('button', { name: /^발행/ }).click()
  const there = studio.publishPanel(other)
  await there.sees('Safari에서는 도우미에 연결할 수 없습니다')
  assert.equal(await there.button(prepare).count(), 0)
  assert.equal(await there.button('다시 만들기').count(), 0)
  await there.button('스튜디오 주소 복사').waitFor()

  assert.deepEqual(errors, [])
  console.log('다른 브라우저·옛 탭·로그인 만료·초점·캐릭터 재개·Safari 확인')
} finally {
  await studio.close()
}
