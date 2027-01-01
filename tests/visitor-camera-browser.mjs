import assert from 'node:assert/strict'

// Room pins are projected from fixed world points every frame, so their
// screen places show how the camera moved. A pin at the side of the canvas
// is held inside it. Keep the projected positions of on-screen hover labels
// as well as visible pins. Off-screen labels have no horizontal position.
async function pins(scope) {
  const all = await scope.locator('.ui-pin--place').evaluateAll((nodes) =>
    nodes
      .filter((n) => n.style.left && n.style.top)
      .map((n) => ({
        label: n.textContent.trim(),
        x: parseFloat(n.style.left),
        y: parseFloat(n.style.top),
        edge:
          parseFloat(n.style.left) < (n.offsetWidth || 124) / 2 + 10 ||
          parseFloat(n.style.left) >
            n.parentElement.clientWidth - (n.offsetWidth || 124) / 2 - 10,
      })),
  )
  return new Map(all.map((p) => [p.label, p]))
}

/** Reads the pins until `check(pins)` holds; fails with `what` otherwise. */
async function settled(scope, check, what) {
  let last
  for (let i = 0; i < 100; i++) {
    last = await pins(scope)
    if (check(last)) return last
    await scope.page().waitForTimeout(50)
  }
  assert.fail(what + ' ' + JSON.stringify([...last.values()]))
}

const shifted = (before, dx, dy) => (now) => {
  let compared = 0
  for (const [label, a] of before) {
    const b = now.get(label)
    if (!b) return false
    if (Math.abs(b.y - a.y - dy) > 1.5) return false
    if (a.edge || b.edge) continue
    if (Math.abs(b.x - a.x - dx) > 1.5) return false
    compared++
  }
  return compared >= Math.min(2, before.size) && compared > 0
}

/** A point of the canvas that nothing covers, as page coordinates. */
async function openPoint(canvas, candidates) {
  const box = await canvas.boundingBox()
  for (const [fx, fy] of candidates) {
    const point = { x: box.x + box.width * fx, y: box.y + box.height * fy }
    if (
      await canvas.evaluate(
        (node, p) => document.elementFromPoint(p.x, p.y) === node,
        point,
      )
    )
      return point
  }
  assert.fail('캔버스에서 가려지지 않은 자리를 찾지 못했습니다')
}

async function mouseDrag(page, from, dx, dy) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 })
  await page.mouse.up()
}

// A single translation keeps the relative separation of interior pins.
const translated = (before) => (now) => {
  const dx = [...before].flatMap(([key, a]) => {
    const b = now.get(key)
    return !b || a.edge || b.edge ? [] : [b.x - a.x]
  })
  return (
    dx.length >= 2 &&
    Math.min(...dx) > 3 &&
    Math.max(...dx) - Math.min(...dx) < 0.25
  )
}
export async function checkPan(scope) {
  const page = scope.page()
  const canvas = scope.locator('canvas').first()
  const start = await openPoint(canvas, [
    [0.5, 0.82],
    [0.3, 0.82],
    [0.7, 0.2],
  ])
  const before = await settled(scope, (now) => now.size >= 2, '방 표시가 없음')
  await mouseDrag(page, start, 70, -40)
  await settled(scope, translated(before), '끌어도 시점이 바뀌지 않았습니다')
  await canvas.press('Home')
  await settled(
    scope,
    shifted(before, 0, 0),
    'Home을 눌러도 처음 구도로 돌아오지 않았습니다',
  )
}

export async function checkVisitorCamera(browser, origin, errors) {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 760 },
  })
  page.on('pageerror', (e) => errors.push(e.message))
  try {
    await page.goto(origin)
    const stage = page.locator('.stage').first()
    const canvas = stage.locator('canvas').first()
    const selected = stage.locator('.ui-pin--place.ui-pin--selected')
    const visible = stage.locator('.ui-pin--place:visible')
    await page.waitForFunction(
      () => performance.getEntriesByName('riragi-world-ready').length,
      null,
      { timeout: 50000 },
    )
    const home = await settled(stage, (now) => now.size >= 2, '방 표시가 없음')
    assert.equal(await stage.locator('.tour-overview').count(), 0)
    assert.equal(await selected.count(), 0)
    assert.equal(await visible.count(), 0)
    await checkPan(stage)

    // A shuffled first record need not be in the visible crop. Hovering
    // the list leaves the camera stationary. Press an interior room on the
    // actual floor using its projected position, even when labels are hidden.
    await stage.locator('.visitor-entry').first().hover()
    assert.ok(shifted(home, 0, 0)(await pins(stage)))
    assert.ok((await visible.count()) <= 1)
    const box = await canvas.boundingBox()
    const sidebar = await stage.locator('.visitor-index').boundingBox()
    const center = (box.width + sidebar.width) / 2
    const distance = (p) => Math.hypot(p.x - center, p.y - box.height / 2)
    const anchor = [...home.values()]
      .filter((p) => !p.edge && p.x > sidebar.width && p.y < box.height - 80)
      .sort((a, b) => distance(a) - distance(b))[0]
    assert.ok(anchor, '목록 옆에 누를 수 있는 방이 없습니다')
    const { label } = anchor
    await page.mouse.move(box.x + box.width - 10, box.y + 95)
    const onRoom = await openPoint(
      canvas,
      [14, 24, 40, 60].map((below) => [
        anchor.x / box.width,
        (anchor.y + below) / box.height,
      ]),
    )
    await page.mouse.move(onRoom.x, onRoom.y)
    await page.mouse.down()
    await page.mouse.move(onRoom.x + 3, onRoom.y + 2)
    await page.mouse.up()
    await selected.waitFor({ state: 'attached' })
    assert.equal((await selected.textContent()).trim(), label)
    assert.ok(await page.locator('#detail').isHidden())
    const focused = await settled(
      stage,
      (now) => Math.abs(now.get(label)?.x - center) < 2,
      '선택한 방이 목록 옆 공간 중앙에 없습니다',
    )
    const room = focused.get(label)

    // Drag in the selected room. The drag moves the camera without opening
    // the reader. Neither wheel nor +/- may change the visitor zoom.
    const start = await openPoint(canvas, [
      [room.x / box.width, 0.6],
      [0.7, 0.7],
      [0.6, 0.4],
    ])
    await mouseDrag(page, start, -70, 0)
    await settled(
      stage,
      (now) => now.get(label)?.x < room.x - 20,
      '방 안에서 끌어도 시점이 바뀌지 않았습니다',
    )
    await page.waitForTimeout(900)
    const dragged = await pins(stage)
    await page.mouse.wheel(0, 12000)
    await canvas.press('+')
    await page.waitForTimeout(250)
    assert.ok(
      shifted(dragged, 0, 0)(await pins(stage)),
      '휠이나 + 키로 화면이 움직였습니다',
    )
    await canvas.press('Home')
    await settled(
      stage,
      shifted(home, 0, 0),
      '방을 다녀온 뒤 보는 방향이나 자리가 달라졌습니다',
    )
    await selected.waitFor({ state: 'detached' })
    await mouseDrag(page, onRoom, 40, 0)
    await settled(stage, translated(home), '방 위에서 끌어도 이동하지 않음')
    assert.equal(await selected.count(), 0, '끌었는데 방이 열렸습니다')
    await canvas.press('Home')
    await settled(stage, shifted(home, 0, 0), '처음 구도로 돌아오지 않음')
  } finally {
    await page.close()
  }
}

export async function checkTouchPan(page) {
  const stage = page.locator('.stage').first()
  const canvas = stage.locator('canvas').first()
  const selected = stage.locator('.ui-pin--place.ui-pin--selected')
  await selected.waitFor({ state: 'attached' })
  const label = (await selected.textContent()).trim()
  const deck = stage.locator('.tour-deck')
  async function checkRoom() {
    await deck.waitFor()
    assert.equal(await stage.locator('.tour-overview').count(), 0)
    assert.equal(await stage.locator('.ui-pin--place:visible').count(), 0)
    await selected.waitFor({ state: 'attached' })
    assert.equal((await selected.textContent()).trim(), label)
    const { width, height } = await canvas.boundingBox()
    const card = await deck.boundingBox()
    return settled(
      stage,
      (now) => {
        const pos = now.get(label)
        return (
          pos &&
          Math.abs(pos.x - width / 2) < 2 &&
          pos.y > 0 &&
          pos.y < Math.min(height / 2, card.y)
        )
      },
      '활성 방이 모바일 카드 위 중앙에 없습니다',
    )
  }
  const before = await checkRoom()
  const start = await openPoint(canvas, [
    [0.5, 0.8],
    [0.5, 0.7],
    [0.3, 0.8],
    // The card covers the lower part of a short phone, and pins may stand
    // anywhere above it.
    [0.3, 0.6],
    [0.7, 0.6],
    [0.5, 0.5],
    [0.3, 0.45],
  ])
  const session = await page.context().newCDPSession(page)
  const touch = (type, x, y) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    })
  await touch('touchStart', start.x, start.y)
  for (let i = 1; i <= 6; i++)
    await touch('touchMove', start.x - 10 * i, start.y - 5 * i)
  await touch('touchEnd')
  await settled(
    stage,
    (now) => [...before].some(([label, a]) => now.get(label)?.y < a.y - 4),
    '한 손가락으로 끌어도 화면이 이동하지 않았습니다',
  )
  await session.detach()
  await canvas.press('Home')
  await checkRoom()
  const portrait = page.viewportSize()
  await page.setViewportSize({ width: portrait.height, height: portrait.width })
  await checkRoom()
  await canvas.press('Home')
  await checkRoom()
  await page.setViewportSize(portrait)
  await checkRoom()
}

/** The reader owns the scroll position. Check the heading and hit target
 * together so a sticky bar underneath the sheet handle cannot pass. */
export async function checkArticleNavigation(page) {
  const reader = page.locator('#detail-content')
  const toc = reader.locator('.article-toc')
  await toc.waitFor()
  await reader.evaluate((el) => {
    el.scrollTop = el.querySelector('#project-intro').offsetTop + 100
  })
  for (const index of [1, 2, 0]) {
    const link = toc.locator('a').nth(index)
    await link.click()
    await page.waitForFunction(
      (i) => {
        const nav = document.querySelector('#detail-content .article-toc')
        const active = nav?.querySelectorAll('a')[i]
        if (active?.getAttribute('aria-current') !== 'location') return false
        const root = document.querySelector('#detail-content')
        const header = nav.getBoundingClientRect()
        const section = root.querySelector(active.hash).getBoundingClientRect()
        const last = root.scrollHeight - root.clientHeight - root.scrollTop < 2
        const gap = section.top - header.bottom
        return (
          Math.abs(header.top - root.getBoundingClientRect().top) < 1 &&
          gap >= 0 &&
          (gap < 20 ||
            (last && section.top < root.getBoundingClientRect().bottom))
        )
      },
      index,
      { timeout: 10000 },
    )
  }
}
