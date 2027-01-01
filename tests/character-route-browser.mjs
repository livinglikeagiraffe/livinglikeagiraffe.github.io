import assert from 'node:assert/strict'
import { studioPage } from './studio-page.mjs'

// Draws a route for a walking giraffe in the studio, turns a point into a
// stop with a motion, plays it and opens the visitor preview with it.
export async function checkCharacterRoute(page, origin) {
  const saved = () => page.locator('[data-save-state="saved"]').waitFor()
  const character = async () =>
    (await (await page.request.get(origin + '/api/admin/draft')).json()).layout
      .characters?.[0]
  const studio = studioPage(page)
  await studio.add('캐릭터', '두발 점토 기린')
  await page.getByRole('button', { name: '장면에 배치' }).waitFor()
  // Escape leaves the new character in its room.
  await page.keyboard.press('Escape')
  const draw = page.getByRole('button', { name: '경로 그리기' })
  await draw.waitFor()
  await saved()
  assert.equal((await character()).route, undefined)

  // The new character is framed, so the floor around the middle of the
  // scene belongs to its room.
  const box = await page.locator('.studio-viewport .stage canvas').boundingBox()
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await draw.click()
  await page.getByText('방 바닥을 눌러 지점을 더하세요').waitFor()
  await page.mouse.move(center.x + 60, center.y + 30)
  await page.mouse.click(center.x + 60, center.y + 30)
  await page.mouse.move(center.x - 20, center.y + 70)
  await page.mouse.click(center.x - 20, center.y + 70)
  // Escape drops the points; the draft never saw them.
  await page.keyboard.press('Escape')
  await draw.waitFor()
  assert.equal((await character()).route, undefined)
  // So does opening another area: no drawing goes on behind it.
  await draw.click()
  await page.mouse.click(center.x + 60, center.y + 30)
  await studio.area('콘텐츠')
  await page.getByRole('button', { name: '그리기 마치기' }).waitFor({
    state: 'detached',
  })
  await studio.area('원본 편집')
  await draw.waitFor()
  assert.equal((await character()).route, undefined)

  await draw.click()
  await page.mouse.click(center.x + 60, center.y + 30)
  await page.mouse.click(center.x - 20, center.y + 70)
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: '경로 재생' }).waitFor()
  await saved()
  const drawn = (await character()).route
  assert.equal(drawn.points.length, 3)
  assert.deepEqual(drawn.points[0], { at: [0, 0] })
  assert.equal(drawn.walk, 'riragi-biped/두 발 걷기')
  assert.ok(drawn.points.slice(1).every((p) => Math.hypot(...p.at) > 0.2))
  // The walk's own pace: no speed is stored until the operator sets one.
  assert.equal(drawn.speed, undefined)
  await page.getByText(/지점 3개 · 한 바퀴 [\d.]+초/).waitFor()

  // Point 2 stops, plays a motion twice and leaves at once.
  const kind = page.getByRole('radiogroup', { name: '2번 지점에서 할 일' })
  await kind.getByRole('radio', { name: '멈추기' }).click()
  await saved()
  assert.deepEqual((await character()).route.points[1].stop, { wait: 1 })
  await page.getByRole('button', { name: '동작 추가', exact: true }).click()
  const motionMenu = page.getByRole('dialog', { name: '동작 고르기' })
  await motionMenu.getByRole('searchbox', {name:'동작 검색'}).fill('두 발 걷기')
  const previous = await character()
  await motionMenu.getByRole('button', { name: /두 발 걷기/ }).click()
  assert.deepEqual(await character(), previous, 'preview never changes the draft')
  await motionMenu.getByRole('button', { name: '적용', exact: true }).click()
  const stopMotion = page.getByLabel('2번 지점 1번째 동작', { exact: true })
  await stopMotion.waitFor()
  assert.ok(await stopMotion.locator('optgroup').count() > 0)
  const repeat = page.getByLabel('2번 지점 동작 반복 횟수')
  await repeat.fill('2')
  await repeat.press('Tab')
  const wait = page.getByLabel('2번 지점 대기 시간')
  await wait.fill('0')
  await wait.press('Tab')
  await saved()
  assert.deepEqual((await character()).route.points[1].stop, {
    motion: 'riragi-biped/두 발 걷기',
    repeat: 2,
  })
  await page.getByText('2번 지점 · 멈추기 · 두 발 걷기 ×2').waitFor()
  await page
    .getByRole('radiogroup', { name: '경로 반복 방식' })
    .getByRole('radio', { name: '왕복' })
    .click()
  await saved()
  assert.equal((await character()).route.mode, 'pingpong')

  // Selected, it stands at its first point; playing walks it and the
  // portrait follows the moving pose.
  const portrait = () =>
    page.evaluate(() =>
      document.querySelector('.ui-object-preview--panel').toDataURL(),
    )
  const still = await portrait()
  await page.waitForTimeout(400)
  assert.equal(await portrait(), still)
  await page.getByRole('button', { name: '경로 재생' }).click()
  await page.getByRole('button', { name: '처음으로' }).waitFor()
  await page.waitForFunction(
    (image) =>
      document.querySelector('.ui-object-preview--panel').toDataURL() !== image,
    still,
  )
  await page.getByRole('button', { name: '처음으로' }).click()
  await page.getByRole('button', { name: '경로 재생' }).waitFor()

  // Removing a point keeps the route; undo brings the point back.
  const undo = () =>
    page
      .locator('.studio-bar')
      .getByRole('button', { name: '되돌리기', exact: true })
      .click()
  await page.getByRole('button', { name: '3번 지점 삭제' }).click()
  await saved()
  assert.equal((await character()).route.points.length, 2)
  await undo()
  await saved()
  assert.equal((await character()).route.points.length, 3)

  // Dragging point 3 by its handle above point 2 walks it second; the stop
  // goes with point 2. ↑ on a handle moves a point one place. Undo may
  // reach the draft after the save badge already reads saved, so the order
  // is read until it settles.
  const stops = async () =>
    (await character()).route.points.map((p) => !!p.stop)
  const order = async (want) => {
    for (let i = 0; i < 40; i++) {
      if (JSON.stringify(await stops()) === JSON.stringify(want)) return
      await page.waitForTimeout(100)
    }
    assert.deepEqual(await stops(), want)
  }
  const handle = page.getByRole('button', { name: '3번 지점 순서 옮기기' })
  const from = await handle.boundingBox()
  const above = await page
    .getByRole('button', { name: '2번 지점 순서 옮기기' })
    .boundingBox()
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(from.x + from.width / 2, above.y - 4, { steps: 8 })
  await page.mouse.up()
  await order([false, false, true])
  await undo()
  await order([false, true, false])
  await page.getByRole('button', { name: '3번 지점 순서 옮기기' }).focus()
  await page.keyboard.press('ArrowUp')
  await order([false, false, true])
  await page
    .getByRole('button', { name: '2번 지점 순서 옮기기' })
    .and(page.locator(':focus'))
    .waitFor()
  await undo()
  await order([false, true, false])
  await saved()

  // The visitor preview reads the route's clips and walks it.
  await page.getByRole('button', { name: '미리보기', exact: true }).click()
  const preview = page.getByRole('dialog', { name: '배치 미리보기' })
  await preview.waitFor()
  await page.waitForTimeout(1500)
  await preview.getByRole('button', { name: '닫기' }).click()

  await page.getByRole('button', { name: '경로 지우기' }).click()
  await saved()
  assert.equal((await character()).route, undefined)
  await page.getByRole('button', { name: '캐릭터 삭제' }).click()
  await saved()
}

// The published world shows the walking giraffe to visitors: the scene keeps
// drawing while the giraffe is on screen and sleeps while the visitor looks
// at a room it cannot be seen from.
export async function checkPublishedRoute(browser, origin, errors) {
  const world = await (await fetch(origin + '/api/world')).json()
  const walker = world.layout.characters[0]
  assert.equal(walker.route.points.length, 3)
  const model = world.characters.models[walker.model ?? world.characters.fallback].file
  const motion = walker.route.walk.split('/')[0]
  const clip = world.characters.motionFiles?.[motion] ?? motion
  const files = new Set([model, clip])
  assert.deepEqual(new Set(world.characters.files), files)
  const page = await browser.newPage({ viewport: { width: 1100, height: 760 } })
  page.on('pageerror', (e) => errors.push(e.message))
  const requests = []
  page.on('request', (r) => {
    if (r.url().includes('/api/world/characters/')) requests.push(r.url())
  })
  const ready = Promise.all(
    [...files].map((file) =>
      page.waitForResponse((r) =>
        r.url().endsWith('/api/world/characters/' + file + '.glb'),
      ),
    ),
  )
  await page.goto(origin)
  for (const response of await ready) assert.equal(response.status(), 200)
  const canvas = page.locator('canvas').first()
  // Visitor navigation follows the Studio tour without an overview.
  const room = async (name) => {
    const active = page.locator('.ui-pin--place.ui-pin--selected')
    for (let i = 0; i < world.rooms.length; i++) {
      await canvas.press('ArrowRight')
      if ((await active.textContent())?.trim() === name) return
    }
    assert.fail('방 순서에서 찾지 못했습니다. ' + name)
  }
  // Frames keep changing while the giraffe walks and settle when it stops.
  const changing = async () => {
    const before = await canvas.screenshot()
    await page.waitForTimeout(400)
    return !before.equals(await canvas.screenshot())
  }
  const until = async (moving, what) => {
    for (let i = 0; i < 25; i++) if ((await changing()) === moving) return
    assert.fail(what)
  }
  await room('운동회')
  await until(true, '공개한 캐릭터가 자기 방에서 경로를 걷지 않습니다')
  await canvas.press('Home')
  await room('멘탈 사우나')
  await until(false, '캐릭터가 화면 밖인데도 장면을 계속 그립니다')
  await canvas.press('Home')
  await room('운동회')
  await until(true, '방으로 돌아와도 캐릭터가 다시 걷지 않습니다')
  assert.equal(requests.length, files.size, '방 전환이 모델·동작 파일을 다시 요청했습니다')
  await page.close()
}

// A route across the sauna's bench goes round it. Opening the studio plans
// a route saved without a plan, the avoid toggle and moving the bench plan
// it again, and one undo takes the bench and the plan back together.
export async function checkRouteTerrain(page, origin) {
  const { row: tree, find } = studioPage(page)
  const saved = () => page.locator('[data-save-state="saved"]').waitFor()
  const draft = async () =>
    (await page.request.get(origin + '/api/admin/draft')).json()
  const route = async () => (await draft()).layout.characters[0].route
  const before = await draft()
  const bench = before.layout.items.find((i) => i.id === 'sauna-bench')
  // From one end of the bench to the other, straight along it.
  const walker = {
    id: 'bench-walker',
    room: 'sauna',
    label: '벤치 돌기',
    model: 'riragi-biped',
    position: [bench.position[0], 0, bench.position[2] - 3.9],
    yaw: 0,
    scale: 0.5,
    route: {
      points: [{ at: [0, 0] }, { at: [0, 8] }],
      mode: 'pingpong',
      walk: 'riragi-biped/두 발 걷기',
    },
  }
  const put = await page.request.put(origin + '/api/admin/draft', {
    data: {
      revision: before.id,
      layout: { ...before.layout, characters: [walker] },
    },
  })
  assert.equal(put.status(), 200)
  await page.goto(origin + '/studio')
  await page.getByRole('tab', { name: '원본 편집' }).click()
  await page.waitForFunction(
    () => performance.getEntriesByName('riragi-world-ready').length,
  )
  await page
    .getByText('경로 1개를 지금 월드에 맞춰 다시 계산했습니다.')
    .waitFor()
  await saved()
  const planned = (await route()).path
  assert.ok(planned.legs[0].length > 0, '벤치를 돌아가지 않습니다')
  assert.deepEqual(planned.y, [0, 0])
  // Opening again finds the plan up to date and records nothing.
  await page.goto(origin + '/studio')
  await page.getByRole('tab', { name: '원본 편집' }).click()
  await page.waitForFunction(
    () => performance.getEntriesByName('riragi-world-ready').length,
  )
  await page.waitForTimeout(1000)
  assert.equal(await page.getByText(/경로 \d+개를 지금 월드에/).count(), 0)
  assert.deepEqual((await route()).path, planned)

  await find('벤치 돌기')
  const avoid = page.getByRole('button', { name: '가구와 벽 피하기' })
  await avoid.click()
  await page.getByText('1번 → 2번 구간이 가구나 벽을 지나갑니다.').waitFor()
  await saved()
  assert.equal((await route()).avoid, false)
  assert.deepEqual((await route()).path.legs, [[]])
  await avoid.click()
  await saved()
  assert.deepEqual((await route()).path, planned)
  assert.equal(await page.getByText('막힌 곳을 지나는 경로').count(), 0)

  // Moving the bench plans the route again; undo restores both in one step.
  await tree('나무 벤치').click()
  // The character's own fields stay up for a frame after the click.
  await page.getByLabel('이름', { exact: true }).waitFor()
  const x = page.getByLabel('위치 X')
  await x.fill(String(bench.position[0] + 5))
  await x.press('Enter')
  // 'saved' may still describe the save before this edit.
  const replanned = async () =>
    JSON.stringify((await route()).path) !== JSON.stringify(planned)
  for (let i = 0; i < 50 && !(await replanned()); i++)
    await page.waitForTimeout(100)
  assert.ok(await replanned(), '벤치를 옮겨도 경로가 그대로입니다')
  await saved()
  await page
    .locator('.studio-bar')
    .getByRole('button', { name: '되돌리기', exact: true })
    .click()
  await saved()
  const back = await draft()
  assert.deepEqual(
    back.layout.items.find((i) => i.id === 'sauna-bench').position,
    bench.position,
  )
  assert.deepEqual(back.layout.characters[0].route.path, planned)

  await find('벤치 돌기')
  await page.getByRole('button', { name: '캐릭터 삭제' }).click()
  await saved()
}
