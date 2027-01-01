import { checkRoomDeck } from './room-deck-browser.mjs'
import { studioPage } from './studio-page.mjs'
import { checkVersionHistory } from './version-history-browser.mjs'
import {
  checkCharacterRoute,
  checkPublishedRoute,
  checkRouteTerrain,
} from './character-route-browser.mjs'
import { checkLightHandles, turnLightHandle } from './light-handles.mjs'
import {
  checkArticleNavigation,
  checkPan,
  checkTouchPan,
  checkVisitorCamera,
} from './visitor-camera-browser.mjs'
import { copyPreparedWorld } from './prepared-world.mjs'
import { chromium, devices } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = fs.mkdtempSync(path.resolve('.world/browser-'))
copyPreparedWorld(root)
const key = randomUUID()
const server = spawn(process.execPath, ['server/start.mjs', '--production'], {
  env: { ...process.env, PORT: '0', RIRAGI_DATA: root, RIRAGI_ADMIN_KEY: key },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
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
  const errors = []
  const desktop = await browser.newContext({
    viewport: { width: 1280, height: 850 },
  })
  const page = await desktop.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  for (const [method, route] of [
    ['PUT', 'draft'],
    ['GET', 'studio-guide.pdf'],
    ['GET', 'versions'],
    ['POST', 'versions'],
    ['GET', 'versions/test'],
    ['POST', 'versions/test/restore'],
    ['POST', 'publish'],
    ['POST', 'reviews'],
    ['POST', 'lighting'],
    ['GET', 'lighting/' + '0'.repeat(64)],
    ['GET', 'reviews/unknown/asset'],
    ['POST', 'reviews/unknown/publish'],
    ['GET', 'download/draft'],
  ]) {
    assert.equal(
      (await fetch(origin + '/api/admin/' + route, { method })).status,
      401,
    )
  }
  const before = await (await fetch(origin + '/api/world')).json()
  const bakes = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url() === origin + '/api/admin/lighting')
      bakes.push(r.url())
  })
  await page.goto(origin + '/studio')
  await page.getByLabel('관리자 키').fill(key)
  await page.getByRole('button', { name: '스튜디오 열기' }).click()
  await page.getByRole('tab', { name: '공개 화면', selected: true }).waitFor()
  assert.equal(await page.locator('iframe[title="현재 공개된 방문자 화면"]').getAttribute('src'), origin + '/')
  assert.equal(await page.getByRole('button', { name: '발행', exact: true }).count(), 0)
  await page.getByRole('button', { name: '사용 가이드' }).click()
  await page.getByRole('dialog', { name: '스튜디오 사용 가이드' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '원본 편집' }).click()
  const saved = () => page.locator('[data-save-state="saved"]').waitFor()
  const studio = studioPage(page)
  const tree = studio.row
  await page.waitForFunction(
    () => performance.getEntriesByName('riragi-world-ready').length,
  )
  assert.equal(await page.locator('.studio-viewport .stage canvas').count(), 1)
  assert.equal(
    (await page.request.get(origin + '/api/admin/status').then((r) => r.json()))
      .job,
    null,
  )
  assert.equal(
    (await page.request.get(origin + '/api/world').then((r) => r.json())).id,
    before.id,
  )
  // The inspector's title says what is being worked on.
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  async function expectWorld() {
    await heading('월드 전체').waitFor()
    await heading('방').waitFor()
  }
  const expectRoom = (name) =>
    page
      .locator('.studio-inspector')
      .getByRole('heading', { name, exact: true })
      .waitFor()
  await expectWorld()
  await studio.area('자료실')
  await studio.shelf('모델')
  await page.getByRole('button', { name: '최적화 확인 및 실행' }).click()
  await page.getByText('최적화 확인 완료', { exact: true }).waitFor()
  await page.getByRole('button', { name: '리라지 점토 기린', exact: true }).waitFor()
  await studio.area('원본 편집')
  await expectWorld()
  // The list starts with the rooms; choosing something inside one opens it.
  assert.equal(await tree('나무 벤치').count(), 0)
  const draftId = async () =>
    (await (await page.request.get(origin + '/api/admin/draft')).json()).id
  await checkVersionHistory(page, origin)
  const initialId = await draftId()
  const pins = page.locator('.stage__markers .ui-pin--event')
  const pinPositions = () =>
    pins.evaluateAll((nodes) => nodes.map((n) => [n.style.left, n.style.top]))
  await studio.find('나무 벤치')
  await page.getByLabel('이름', { exact: true }).waitFor()
  const benchView = await pinPositions()
  assert.ok(benchView.some(([x, y]) => x && y))
  // Escape steps out: to the room, then to the world. The view stays.
  await page.keyboard.press('Escape')
  await expectRoom('멘탈 사우나')
  assert.deepEqual(await pinPositions(), benchView)
  await page.keyboard.press('Escape')
  await expectWorld()
  assert.deepEqual(await pinPositions(), benchView)
  await studio.find('나무 벤치')
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  // So does pressing the ground beside the rooms.
  const ground = page.locator('.studio-viewport .stage canvas')
  await ground.click({ position: { x: 8, y: 8 } })
  await expectRoom('멘탈 사우나')
  await page.waitForTimeout(400)
  await ground.click({ position: { x: 8, y: 8 } })
  await expectWorld()
  assert.equal(await draftId(), initialId)
  const boil = page.getByRole('button', { name: '꿈틀거림', exact: true })
  const amount = page.getByRole('slider', { name: '꿈틀거림 전체 강도' })
  assert.equal(await boil.getAttribute('aria-pressed'), 'false')
  await boil.click()
  await amount.press('End')
  await boil.click()
  await saved()
  const motionDraft = await page.request
    .get(origin + '/api/admin/draft')
    .then((r) => r.json())
  assert.deepEqual(motionDraft.layout.defaults.clayMotion, {
    enabled: false,
    strength: 100,
    style: 'surface',
    hatch: 0,
  })
  await boil.click()
  assert.equal(await amount.inputValue(), '100')
  // Restore the seed before the remaining publication checks.
  const undoMotion = page.getByRole('button', { name: '되돌리기', exact: true })
  for (let i = 0; i < 4; i++) await undoMotion.click()
  await saved()
  const portrait = page.getByRole('img', { name: '선택 모델 미리보기' })
  const pixelsChanged = (before) =>
    page.waitForFunction(
      (image) =>
        document.querySelector('.ui-object-preview--panel').toDataURL() !== image,
      before,
    )
  async function checkOrbit() {
    await saved()
    const draft = () =>
      page.request.get(origin + '/api/admin/draft').then((r) => r.json())
    const before = await draft()
    const image = () => portrait.evaluate((c) => c.toDataURL())
    const initial = await image()
    const box = await portrait.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * 0.72, box.y + box.height * 0.6, {
      steps: 4,
    })
    await page.mouse.up()
    await pixelsChanged(initial)
    const turned = await image()
    await portrait.press('ArrowRight')
    await pixelsChanged(turned)
    assert.equal(
      await page.locator('[data-save-state]').getAttribute('data-save-state'),
      'saved',
    )
    assert.equal((await draft()).id, before.id)
  }
  // Adding from the library replaces the stand-in as soon as the rig loads.
  await studio.add('캐릭터', '리라지 점토 기린')
  // A new character opens 캐릭터 편집 first; its body is shaped there.
  await page.getByRole('tab', { name: '생김새' }).click()
  await page.getByRole('slider', { name: '목 길이' }).waitFor()
  await page.getByRole('button', { name: '장면에 배치' }).click()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '캐릭터 편집' }).waitFor()
  await tree('나무 벤치').click()
  await tree('리라지 점토 기린').click()
  await portrait.waitFor()
  const hasModel = () =>
    page.waitForFunction(() => {
      const c = document.querySelector('.ui-object-preview--panel')
      const pixels = c
        .getContext('2d')
        .getImageData(0, 0, c.width, c.height).data
      return pixels.some((v, i) => i % 4 === 0 && Math.abs(v - pixels[0]) > 20)
    })
  await hasModel()
  await checkOrbit()
  // Turning the placed giraffe can change its lighting, but the portrait
  // should still show the same silhouette from the chosen orbit angle.
  const silhouette = () =>
    portrait.evaluate((c) => {
      const rgb = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
      let mask = ''
      for (let i = 0; i < rgb.length; i += 4) {
        const contrast = Math.max(
          Math.abs(rgb[i] - rgb[0]),
          Math.abs(rgb[i + 1] - rgb[1]),
          Math.abs(rgb[i + 2] - rgb[2]),
        )
        mask += contrast > 12 ? '1' : '0'
      }
      return mask
    })
  const beforeYaw = await silhouette()
  await page.getByRole('slider', { name: '캐릭터 방향' }).press('End')
  await saved()
  const turnedDraft = await page.request
    .get(origin + '/api/admin/draft')
    .then((r) => r.json())
  assert.equal(Math.abs(turnedDraft.layout.characters[0].yaw), 180)
  const afterYaw = await silhouette()
  let changedArea = 0,
    modelArea = 0
  for (let i = 0; i < beforeYaw.length; i++) {
    if (beforeYaw[i] !== afterYaw[i]) changedArea++
    if (beforeYaw[i] === '1') modelArea++
  }
  assert.ok(
    changedArea < modelArea * 0.035,
    '배치 방향을 바꿔도 같은 면이 보여야 합니다',
  )
  // The look is shaped on the 캐릭터 만들기 stage, which shows the change.
  await page.getByRole('button', { name: '캐릭터 편집' }).click()
  await page.getByRole('tab', { name: '생김새' }).click()
  const stagePreview = page.getByRole('img', { name: '만드는 캐릭터 미리보기' })
  await page.waitForFunction(() => {
    const c = document.querySelector('.ui-object-preview--stage')
    const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    return px.some((v, i) => i % 4 === 0 && Math.abs(v - px[0]) > 20)
  })
  const beforeShape = await stagePreview.evaluate((c) => c.toDataURL())
  await page.getByRole('slider', { name: '목 길이' }).press('End')
  await page.waitForFunction(
    (image) =>
      document.querySelector('.ui-object-preview--stage').toDataURL() !== image,
    beforeShape,
  )
  await page.getByRole('button', { name: '완료' }).click()
  // What is deleted leaves the operator in its room.
  await page.getByRole('button', { name: '캐릭터 삭제' }).click()
  await expectRoom('멘탈 사우나')
  await saved()
  await checkCharacterRoute(page, origin)
  await checkRouteTerrain(page, origin)
  await studio.world()
  // Light pins stay hidden until a light is chosen in the outline.
  assert.equal(await page.locator('.studio-light-pin').count(), 0)
  // Lights from Blender have readable names here; the file's name finds them.
  const softbox = await studio.find('Large_softbox')
  assert.match(softbox, /^기본 면광원 \d+$/)
  await page.getByText('Blender 이름 Large_softbox').waitFor()
  await checkLightHandles(page, origin, softbox, true)
  await studio.find(softbox)
  const output = page.getByLabel('정확한 조명 출력')
  assert.ok(Number(await output.inputValue()) > 10000)
  await output.fill('17300')
  await output.press('Tab')
  await page.getByLabel('조명 위치 Y').fill('18')
  await page.getByLabel('조명 위치 Y').press('Tab')
  await saved()
  const nativeDraft = await page.request
    .get(origin + '/api/admin/draft')
    .then((r) => r.json())
  const native = nativeDraft.sourceLights.find(
    (l) => l.label === 'Large_softbox',
  )
  assert.equal(nativeDraft.layout.sourceLights[0].id, native.id)
  assert.equal(nativeDraft.layout.sourceLights[0].position[1], 18)
  assert.equal(nativeDraft.layout.sourceLights[0].energy, 17300)
  const canvasBox = await page.locator('.studio-viewport .stage canvas').boundingBox()
  for (const action of ['위치 지정', '비출 곳 지정']) {
    await page.getByRole('button', { name: action, exact: true }).click()
    await page.getByRole('button', { name: '지정 취소' }).waitFor()
    // Aim beside the new position: the original softbox already points straight down.
    const offsets =
      action === '위치 지정' ? [0, -60, 60, -110, 110] : [85, -85, 140, -140]
    for (const offset of offsets) {
      await page.mouse.click(
        canvasBox.x + canvasBox.width / 2 + offset,
        canvasBox.y + canvasBox.height / 2,
      )
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      )
      if (!(await page.getByRole('button', { name: '지정 취소' }).count()))
        break
    }
    await page
      .getByRole('button', { name: '지정 취소' })
      .waitFor({ state: 'detached' })
    await saved()
  }
  const moved = (
    await page.request.get(origin + '/api/admin/draft').then((r) => r.json())
  ).layout.sourceLights[0]
  assert.equal(moved.position[1], 18)
  assert.notEqual(moved.position[0], native.position[0])
  assert.equal(moved.rotation.length, 4)
  await page.getByRole('button', { name: '원본값 복원' }).click()
  await saved()
  assert.equal(
    (await page.request.get(origin + '/api/admin/draft').then((r) => r.json()))
      .layout.sourceLights,
    undefined,
  )
  await studio.world()
  const addLight = async (kind) => {
    await studio.add('조명', kind)
    await page.getByLabel('조명 이름').waitFor()
  }
  await addLight('면광원')
  // Width then height through Tab: the second commit comes from a panel a
  // frame old and must not undo the first.
  const width = page.getByLabel('면광원 폭')
  await width.fill('2.5')
  await width.press('Tab')
  const height = page.getByLabel('면광원 높이')
  await height.fill('3.5')
  await height.press('Tab')
  await page.getByRole('button', { name: '조명 켜기' }).click()
  await saved()
  let authored = await (
    await page.request.get(origin + '/api/admin/draft')
  ).json()
  assert.equal(authored.layout.lights[0].shape.width, 2.5)
  assert.equal(authored.layout.lights[0].shape.height, 3.5)
  assert.equal(authored.layout.lights[0].enabled, false)
  await page.getByRole('button', { name: '조명 삭제' }).click()
  await addLight('스포트라이트')
  await saved()
  const spotBefore = (
    await page.request.get(origin + '/api/admin/draft').then((r) => r.json())
  ).layout
  await turnLightHandle(
    page,
    page.getByRole('button', { name: '조명 · 스포트라이트 1', exact: true }),
  )
  await saved()
  const spotTurned = (
    await page.request.get(origin + '/api/admin/draft').then((r) => r.json())
  ).layout
  assert.notDeepEqual(
    spotTurned.lights[0].shape.rotation,
    spotBefore.lights[0].shape.rotation,
  )
  assert.deepEqual(spotTurned.lights[0].position, spotBefore.lights[0].position)
  await page.locator('button[aria-label="되돌리기"]').click()
  await saved()
  await page.getByRole('button', { name: '비출 곳 지정' }).click()
  await page.getByRole('button', { name: '지정 취소' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '비출 곳 지정' }).click()
  const stage = page.locator('.studio-viewport .stage canvas')
  const rect = await stage.boundingBox()
  await page.mouse.click(
    rect.x + rect.width * 0.58,
    rect.y + rect.height * 0.58,
  )
  await page
    .getByRole('button', { name: '지정 취소' })
    .waitFor({ state: 'detached' })
  await saved()
  authored = await (await page.request.get(origin + '/api/admin/draft')).json()
  assert.ok(
    Math.abs(authored.layout.lights[0].shape.rotation[0] + Math.SQRT1_2) >
      0.001,
  )
  await page.getByRole('button', { name: '조명 삭제' }).click()
  await addLight('점광원')
  await saved()
  // With one light chosen, pins show the lights of its room and no others.
  await page
    .locator('.studio-light-pin[aria-label="조명 · 점광원 1"]')
    .waitFor({ state: 'attached' })
  assert.equal(
    await page
      .locator(`.studio-light-pin[aria-label="조명 · ${softbox}"]`)
      .count(),
    0,
  )
  await checkLightHandles(page, origin, '점광원 1', false)
  await page.getByLabel('조명 이름').waitFor()
  const energy = page.getByRole('slider', { name: '조명 출력' })
  await energy.evaluate((input) => {
    for (const value of [450, 420, 360]) {
      input.value = String(value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
  })
  const priorRequests = bakes.length
  await page.waitForTimeout(1300)
  assert.equal(bakes.length, priorRequests)
  await energy.dispatchEvent('change')
  await page.getByLabel('직접 고른 조명 색').fill('#ffccaa')
  await saved()
  const edited = await page.request
    .get(origin + '/api/admin/draft')
    .then((r) => r.json())
  assert.equal(edited.layout.lights[0].color, '#ffccaa')
  assert.equal(edited.layout.lights[0].energy, 360)
  await page.waitForTimeout(1300)
  assert.deepEqual(bakes, [])
  assert.equal(await page.getByLabel('조명 이름').inputValue(), '점광원 1')
  assert.equal(
    (await page.request.get(origin + '/api/world').then((r) => r.json())).id,
    before.id,
  )
  await page.getByRole('button', { name: '조명 삭제' }).click()
  await tree('나무 벤치').click()
  await page.getByLabel('이름', { exact: true }).waitFor()
  await saved()
  // Pick an exposed part of the framed bench using the same grab affordance
  // as the editor. Its anchor can be behind a pin or between the two tiers.
  const viewport = page.locator('.studio-viewport .stage canvas')
  const bounds = await viewport.boundingBox()
  let grabbed
  for (const dx of [0, 16, -16, 32, -32, 48, -48]) {
    for (const dy of [0, -8, 8, -18, 18]) {
      const x = bounds.x + bounds.width / 2 + dx
      const y = bounds.y + bounds.height / 2 + dy
      await page.mouse.move(x, y)
      if (
        await viewport.evaluate(async (c) => {
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          )
          return c.style.cursor === 'grab'
        })
      ) {
        grabbed = { x, y }
        break
      }
    }
    if (grabbed) break
  }
  assert.ok(grabbed, '선택한 벤치를 장면에서 잡을 수 있어야 합니다')
  const thumbnail = page.getByRole('img', { name: '선택 모델 미리보기' })
  const initialPortrait = await thumbnail.evaluate((c) => c.toDataURL())
  const draftBeforeDrag = await (
    await page.request.get(origin + '/api/admin/draft')
  ).json()
  await page.mouse.down()
  await page.mouse.move(grabbed.x + 90, grabbed.y + 30, { steps: 6 })
  await page.waitForFunction(
    (initial) =>
      document.querySelector('.ui-object-preview--panel').toDataURL() !== initial,
    initialPortrait,
  )
  assert.equal(
    (await (await page.request.get(origin + '/api/admin/draft')).json()).id,
    draftBeforeDrag.id,
  )
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForFunction(
    (initial) =>
      document.querySelector('.ui-object-preview--panel').toDataURL() === initial,
    initialPortrait,
  )
  // Height: the handle beside the bench, the keys and the inspector agree, and
  // each is one step to undo.
  const lift = page.getByLabel('높이', { exact: true })
  const rested = await lift.inputValue()
  const handle = page.getByRole('button', { name: '높이 조절' })
  const undone = async () => {
    await page.locator('button[aria-label="되돌리기"]').click()
    await page.waitForFunction(
      (v) => document.querySelector('[data-key="y"]')?.value === v,
      rested,
    )
  }
  const pull = async () => {
    const grip = await handle.boundingBox()
    const x = grip.x + grip.width / 2,
      y = grip.y + grip.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x, y - 60, { steps: 6 })
    await page.getByText(/^높이 [\d.]+m$/).waitFor()
  }
  await pull()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await lift.inputValue(), rested)
  await pull()
  await page.mouse.up()
  await page.waitForFunction(
    (v) => Number(document.querySelector('[data-key="y"]')?.value) > Number(v),
    rested,
  )
  await undone()
  await page.locator('.studio-viewport .stage canvas').focus()
  await page.keyboard.press('Alt+ArrowUp')
  await page.waitForFunction(
    (v) => Number(document.querySelector('[data-key="y"]')?.value) > Number(v),
    rested,
  )
  await undone()
  // Selecting from the list opens the inspector; ⌘/Ctrl+D duplicates.
  await page.keyboard.press('ControlOrMeta+d')
  // The inspector re-renders on the next frame; act on the duplicate only.
  const inspecting = (label) =>
    page.waitForFunction(
      (l) => document.querySelector('[data-key="label"]')?.value === l,
      label,
    )
  await inspecting('나무 벤치 2')
  await portrait.waitFor()
  await hasModel()
  await checkOrbit()
  const originalPortrait = await portrait.evaluate((c) => c.toDataURL())
  // A missing session must not discard the current selection or pending edits.
  await saved()
  await page.context().clearCookies()
  await page.getByLabel('이름', { exact: true }).fill('파란 벤치')
  await page.getByLabel('이름', { exact: true }).press('Tab')
  await inspecting('파란 벤치')
  const resume = page.getByRole('button', { name: '다시 로그인하고 저장' })
  await resume.waitFor()
  const unload = await page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return [
      event.defaultPrevented,
      document.querySelector('[data-save-state]').dataset.saveState,
    ]
  })
  assert.deepEqual(unload, [true, 'unauthorized'])
  await page.getByLabel('직접 고른 색').fill('#113355')
  await page.waitForFunction(
    (before) =>
      document.querySelector('.ui-object-preview--panel').toDataURL() !== before,
    originalPortrait,
  )
  await resume.click()
  const login = page.getByRole('dialog', { name: '다시 로그인' })
  await login.getByLabel('관리자 키').fill('incorrect')
  await login.getByRole('button', { name: '로그인하고 저장' }).click()
  await login.getByText('관리자 키가 맞지 않습니다.').waitFor()
  await login.getByLabel('관리자 키').fill(key)
  await login.getByRole('button', { name: '로그인하고 저장' }).click()
  await saved()
  const resumed = await (
    await page.request.get(origin + '/api/admin/draft')
  ).json()
  assert.equal(
    resumed.layout.items.find((i) => i.label === '파란 벤치').color,
    '#113355',
  )
  assert.equal(
    (await (await fetch(origin + '/api/world')).json()).id,
    before.id,
  )
  await page.getByRole('radio', { name: '무광' }).click()
  await page
    .locator('[role="radio"][aria-checked="true"]', { hasText: '무광' })
    .waitFor()
  await page
    .getByRole('button', { name: '오른쪽으로 15° 회전', exact: true })
    .click()
  await page
    .getByRole('button', { name: '오른쪽으로 15° 회전', exact: true })
    .click()
  await page.getByText('축별 크기').click()
  for (const [field, value] of [
    ['위치 X', '4'],
    ['크기 X', '1.4'],
  ]) {
    const control = page.getByLabel(field, { exact: true })
    await control.fill(value)
    await control.press('Tab')
    // The inspector re-renders after each edit and keeps the next field focused.
    await page.waitForFunction(
      (f) => document.activeElement?.getAttribute('aria-label') !== f,
      field,
    )
  }
  await saved()
  assert.equal(
    (await (await page.request.get(origin + '/api/admin/draft')).json()).layout
      .items.length,
    2,
  )
  // The same authenticated draft opens in a narrow desktop pane and a new tab.
  await page.setViewportSize({ width: 579, height: 850 })
  const reloadDraft = page.waitForResponse(origin + '/api/admin/draft')
  await page.reload()
  await page.getByRole('tab', { name: '원본 편집' }).click()
  const stored = await (await reloadDraft).json()
  await studio.find('파란 벤치')
  const canvasBounds = await viewport.boundingBox()
  const outlineBounds = await page.getByLabel('원본 편집 목록').boundingBox()
  assert.ok(canvasBounds.width > 500 && canvasBounds.height > 100)
  assert.ok(outlineBounds.y >= canvasBounds.y + canvasBounds.height - 1)
  const sibling = await desktop.newPage()
  const newTabDraft = sibling.waitForResponse(origin + '/api/admin/draft')
  await sibling.goto(origin + '/studio')
  assert.equal((await (await newTabDraft).json()).id, stored.id)
  await sibling.close()
  await page.setViewportSize({ width: 1280, height: 850 })
  await inspecting('파란 벤치')
  assert.equal(await page.getByLabel('직접 고른 색').inputValue(), '#113355')
  assert.equal(
    await page
      .getByRole('radio', { name: '무광' })
      .getAttribute('aria-checked'),
    'true',
  )
  assert.equal(
    await page.getByLabel('방향', { exact: true }).inputValue(),
    '30',
  )
  assert.equal(
    await page.getByLabel('위치 X', { exact: true }).inputValue(),
    '4',
  )
  assert.equal(
    await page.getByLabel('크기 X', { exact: true }).inputValue(),
    '1.4',
  )
  // Deleting is undoable from the notice.
  await page.keyboard.press('Delete')
  await page
    .locator('.ui-toaster')
    .getByRole('button', { name: '되돌리기', exact: true })
    .click()
  await tree('파란 벤치').waitFor()
  await studio.area('콘텐츠')
  await page.getByRole('button', { name: '새 페이지', exact: true }).click()
  await page.getByLabel('제목', { exact: true }).fill('벤치 이야기')
  await page.getByLabel('제목', { exact: true }).press('Tab')
  // Publish the article before the scene can link to it.
  await page.getByRole('button', { name: '글·사진 발행', exact: true }).click()
  await page.getByRole('button', { name: '글·사진 공개하기', exact: true }).click()
  await page.getByText('글과 사진을 공개했습니다.', {exact:false}).waitFor()
  await page.keyboard.press('Escape')
  await studio.area('원본 편집')
  await tree('파란 벤치').click()
  await page
    .getByRole('button', { name: '클릭 영역 추가', exact: true })
    .click()
  await page.getByLabel('표시 이름').fill('새 안내')
  await page.getByLabel('표시 이름').press('Tab')
  await page
    .getByLabel('연결 대상', { exact: true })
    .selectOption({ label: '페이지 · 벤치 이야기' })
  // An invalid external address is explained and never reaches the draft.
  await page.getByLabel('연결 대상', { exact: true }).selectOption('__url')
  await page.getByLabel('외부 주소').fill('instagram')
  await page.getByLabel('외부 주소').press('Enter')
  await page.getByText('http:// 또는 https://로 시작하는 주소').waitFor()
  await saved()
  const linked = (
    await (await page.request.get(origin + '/api/admin/draft')).json()
  ).layout.spots.find((s) => s.label === '새 안내')
  assert.equal(linked.action.type, 'page')
  await page.getByRole('button', { name: '미리보기', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '배치 미리보기' })
  // The preview shows the layout from the visitor's fixed direction.
  await checkPan(preview)
  await preview
    .getByRole('button', { name: '멘탈 사우나', exact: true })
    .click()
  await preview.getByRole('button', { name: '새 안내', exact: true }).click()
  await preview.getByRole('button', { name: '닫기' }).click()
  assert.deepEqual(bakes, [])
  assert.equal(
    (await (await fetch(origin + '/api/world')).json()).id,
    before.id,
  )
  await page.getByRole('button', { name: '발행', exact: true }).click()
  await page
    .getByRole('button', { name: '공개 전 미리보기 만들기', exact: true })
    .click()
  // Editing the draft while the result is prepared cancels that result and
  // the publish popover asks for a fresh one.
  await page
    .getByText(/만드는 중…|공개 전 미리보기 열기/)
    .first()
    .waitFor()
  await tree('새 안내').click()
  await page.getByLabel('클릭 범위 W', { exact: true }).fill('2.5')
  await page.getByLabel('클릭 범위 W', { exact: true }).press('Enter')
  await page.getByRole('button', { name: '발행', exact: false }).click()
  await page.getByText('만든 미리보기가 취소되었습니다').waitFor()
  await page
    .getByRole('button', { name: '공개 전 미리보기 만들기', exact: true })
    .click()
  const openReview = page.getByRole('button', { name: '공개 전 미리보기 열기' })
  // The plate is baked at visitor density, 24 megapixels for this world.
  await openReview.waitFor({ timeout: 480000 })
  const status = await (
    await page.request.get(origin + '/api/admin/status')
  ).json()
  const reviewUrl = origin + '/api/admin/reviews/' + status.job.id
  const privateView = await (await page.request.get(reviewUrl)).json()
  assert.equal(privateView.render, 'visitor')
  const privateBytes = await (
    await page.request.get(origin + privateView.asset)
  ).body()
  assert.equal((await fetch(origin + privateView.asset)).status, 401)
  const { assetKey } = await import('../server/visitor-asset.mjs')
  const asset = assetKey({ model: 'initial', layout: privateView.layout })
  assert.equal((await fetch(origin + '/api/world/' + asset)).status, 404)
  assert.equal(
    (await (await fetch(origin + '/api/world')).json()).id,
    before.id,
  )
  assert.equal(
    (
      await page.request.post(origin + '/api/admin/publish', {
        data: { revision: privateView.id },
      })
    ).status(),
    409,
  )
  await openReview.click()
  const review = page.getByRole('dialog', { name: '공개 전 미리보기' })
  await review.getByRole('button', { name: '멘탈 사우나', exact: true }).click()
  await review.getByRole('button', { name: '새 안내', exact: true }).click()
  await review.getByRole('button', { name: '이 결과 공개' }).click()
  await review.waitFor({ state: 'detached' })
  const promoted = await (await fetch(origin + '/api/world')).json()
  assert.equal(promoted.id, privateView.id)
  assert.deepEqual(promoted.layout, privateView.layout)
  assert.deepEqual(
    Buffer.from(await (await fetch(origin + promoted.asset)).arrayBuffer()),
    privateBytes,
  )
  const originalDraft = await (
    await page.request.get(origin + '/api/admin/draft')
  ).json()
  // A giraffe that walks a route goes public with this draft.
  const walker = {
    id: 'walker',
    room: 'sports',
    label: '걷는 기린',
    model: 'riragi-biped',
    position: [0, 0, 0],
    yaw: 0,
    scale: 1,
    route: {
      points: [
        { at: [0, 0] },
        { at: [3, 0], stop: { motion: 'riragi-biped/두 발 걷기', wait: 1 } },
        { at: [3, 3] },
      ],
      mode: 'pingpong',
      walk: 'riragi-biped/두 발 걷기',
    },
  }
  const external = {
    ...before.layout.spots[0],
    id: 'external',
    anchor: 'sports',
    label: '행사 원문',
    action: { type: 'url', url: 'https://www.instagram.com/p/Db5UwdEEaVs/' },
  }
  const updated = {
    ...before.layout,
    spots: [...before.layout.spots, external],
    characters: [walker],
  }
  const invalid = await page.request.put(origin + '/api/admin/draft', {
    data: {
      revision: originalDraft.id,
      layout: { ...updated, spots: [{ ...external, anchor: 'missing' }] },
    },
  })
  assert.equal(invalid.status(), 400)
  const publishable = await (
    await page.request.put(origin + '/api/admin/draft', {
      data: { revision: originalDraft.id, layout: updated },
    })
  ).json()
  await page.request.post(origin + '/api/admin/publish', {
    data: { revision: publishable.id },
  })
  // waitForFunction does not wait for an async predicate.
  const published = async () =>
    (await (await page.request.get(origin + '/api/world')).json()).id
  for (let i = 0; i < 600 && (await published()) !== publishable.id; i++)
    await page.waitForTimeout(100)
  assert.equal(await published(), publishable.id)
  for (const device of ['iPhone 13', 'Pixel 7']) {
    const mobile = await browser.newPage({ ...devices[device] })
    mobile.on('pageerror', (e) => errors.push(e.message))
    const scripts = []
    mobile.on('request', (r) => scripts.push(r.url()))
    await mobile.goto(origin + '/studio')
    assert.equal(await mobile.locator('.tour-overview').count(), 0)
    await mobile.locator('.tour-card[data-room="sauna"]:not([inert])').waitFor()
    await mobile.locator('.ui-pin--event').first().tap()
    await mobile.getByRole('button', { name: '행사 자세히 보기' }).tap()
    assert.equal(await mobile.locator('#detail[open] .poster-caption strong').innerText(), '멘탈 사우나')
    // The editing bundle stays off phones. The character layer is shared
    // with the visitor scene, which shows the published walking giraffe.
    assert.ok(!scripts.some((u) => /\/assets\/studio-(?!characters-)/.test(u)))
    await mobile.goto(origin)
    await mobile.locator('.ui-pin--place.ui-pin--selected').waitFor({ state: 'attached' })
    await mobile.locator('.stage canvas').first().press('Home')
    await checkTouchPan(mobile)
    await mobile.locator('.tour-dots button[aria-label*="운동회"]').tap()
    await mobile.locator('.tour-card[data-room="sports"]:not([inert])').waitFor()
    await mobile.getByRole('button', { name: '행사 원문', exact: true }).tap()
    assert.equal(
      await mobile
        .getByRole('link', { name: '링크 열기' })
        .getAttribute('href'),
      external.action.url,
    )
    const { width, height } = mobile.viewportSize()
    await mobile.setViewportSize({ width: height, height: width })
    await mobile.getByRole('button', { name: '닫기', exact: true }).tap()
    assert.equal(await mobile.locator('.tour-overview').count(), 0)
    assert.equal(await mobile.getByRole('button', { name: '전체 공간' }).count(), 0)
    assert.equal(await mobile.getByRole('button', { name: /^(확대|축소)$/ }).count(), 0)
    await mobile.route('**/api/world/*', (r) => r.abort())
    await mobile.goto(origin + '/events')
    assert.equal(await mobile.locator('.event-card').count(), 2)
    await mobile.close()
  }
  // The Studio seed overrides the two rich articles with editable text.
  // Exercise the public reader with the originals, leaving Studio untouched.
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 820 }]) {
    const reader = await browser.newPage({ viewport, hasTouch: viewport.width < 760 })
    reader.on('pageerror', (e) => errors.push(e.message))
    await reader.route('**/api/world', async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      json.layout.pages = []
      json.layout.spots = []
      await route.fulfill({ response, json })
    })
    await reader.goto(origin + '/events/sports-day')
    await checkArticleNavigation(reader)
    await reader.goto(origin)
    await checkRoomDeck(reader)
    await reader.close()
  }
  await checkVisitorCamera(browser, origin, errors)
  await checkPublishedRoute(browser, origin, errors)
  assert.deepEqual(errors, [])
  console.log(
    'PC 복제·옵션·자동 저장·재접속·미리보기·발행, 모바일 행사 탐색, 접근 권한 확인',
  )
} finally {
  await browser?.close()
  if (server.exitCode === null && server.signalCode === null) {
    const ended = once(server, 'exit')
    server.kill()
    await ended
  }
  fs.rmSync(root, { recursive: true, force: true })
}
