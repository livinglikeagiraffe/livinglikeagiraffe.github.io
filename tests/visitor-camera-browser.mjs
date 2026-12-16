import assert from 'node:assert/strict'

// Room pins are projected from fixed world points every frame, so their
// screen places show how the camera moved. A pin at the side of the canvas
// is held inside it, so `free` leaves out pins near the left and right edge.
async function pins(scope) {
  const all = await scope.locator('.ui-pin--place').evaluateAll((nodes) =>
    nodes
      .filter((n) => !n.hidden)
      .map((n) => ({
        label: n.textContent.trim(),
        x: parseFloat(n.style.left),
        y: parseFloat(n.style.top),
        edge:
          parseFloat(n.style.left) < n.offsetWidth / 2 + 10 ||
          parseFloat(n.style.left) >
            n.parentElement.clientWidth - n.offsetWidth / 2 - 10,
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
  return compared >= 2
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

// The bounded legacy camera also yaws on horizontal drags. Room pins
// at different depths should travel in the drag direction by different amounts.
const turned = (before) => (now) => {
  const dx = [...before].flatMap(([key, a]) => {
    const b = now.get(key)
    return !b || a.edge || b.edge ? [] : [b.x - a.x]
  })
  return (
    dx.length >= 2 &&
    Math.min(...dx) > 3 &&
    Math.max(...dx) - Math.min(...dx) > 0.3
  )
}
export async function checkPanAndYaw(scope) {
  const page = scope.page()
  const canvas = scope.locator('canvas').first()
  const start = await openPoint(canvas, [
    [0.5, 0.82],
    [0.3, 0.82],
    [0.7, 0.2],
  ])
  const before = await settled(scope, (now) => now.size >= 2, '방 표시가 없음')
  await mouseDrag(page, start, 70, -40)
  await settled(scope, turned(before), '끌어도 시점이 바뀌지 않았습니다')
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
  await page.goto(origin)
  const stage = page.locator('.stage').first()
  const canvas = stage.locator('canvas').first()
  const selected = stage.locator('.ui-pin--place.ui-pin--selected')
  assert.equal(await page.getByRole('button', { name: '전체 공간' }).count(), 0)
  await selected.waitFor()
  await page.getByRole('button', { name: '전체 보기', exact: true }).click()
  await selected.waitFor({ state: 'detached' })
  await page.waitForTimeout(650)
  const home = await settled(stage, (now) => now.size >= 2, '방 표시가 없음')
  await checkPanAndYaw(stage)

  // A press under the tap threshold still opens the room.
  const box = await canvas.boundingBox()
  const anchor = [...home.values()].find((p) => !p.edge)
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
  await selected.waitFor()
  await page.waitForTimeout(650)

  // Starting directly on a label should also drag instead of re-selecting.
  const label = (await selected.textContent()).trim()
  const center = await selected.boundingBox()
  await mouseDrag(
    page,
    {
      x: center.x + center.width / 2,
      y: center.y + center.height / 2,
    },
    -90,
    0,
  )
  await settled(
    stage,
    (now) => now.get(label)?.x < box.width / 2 - 20,
    '선택한 라벨에서 시작한 드래그가 방을 다시 선택했습니다',
  )

  // Back in the overview the world is seen from the same direction.
  await page.mouse.wheel(0, 12000)
  await settled(
    stage,
    shifted(home, 0, 0),
    '방을 다녀온 뒤 보는 방향이나 자리가 달라졌습니다',
  )

  await selected.waitFor({ state: 'detached' })

  // The same press dragged past the threshold pans and opens nothing.
  await mouseDrag(page, onRoom, 40, 0)
  await settled(stage, turned(home), '방 위에서 끌어도 이동하지 않음')
  assert.ok(await selected.isHidden(), '끌었는데 방이 열렸습니다')
  await canvas.press('Home')
  await settled(stage, shifted(home, 0, 0), '처음 구도로 돌아오지 않음')

  // Dragging one way stops when the edge of the world reaches the middle
  // of the screen, and the same limit holds after zooming.
  const from = { x: box.x + box.width / 2, y: box.y + box.height * 0.25 }
  const travel = box.height * 0.5
  const moves = []
  for (let i = 0; i < 10; i++) {
    const a = await pins(stage)
    await mouseDrag(page, from, 0, travel)
    await page.waitForTimeout(900)
    const b = await pins(stage)
    // The original tap target can leave the viewport on a long drag.
    // Measure the remaining landmarks instead of assuming one stays visible.
    const deltas = [...a].flatMap(([id, pin]) =>
      b.has(id) ? [b.get(id).y - pin.y] : [],
    )
    assert.ok(deltas.length, '이동 전후에 공통으로 보이는 방이 없습니다')
    moves.push(
      deltas.reduce((max, dy) => (Math.abs(dy) > Math.abs(max) ? dy : max)),
    )
    if (Math.abs(moves.at(-1)) < 1) break
  }
  assert.ok(moves[0] > 50, '끌어도 화면이 이동하지 않았습니다 ' + moves)
  assert.ok(
    Math.abs(moves.at(-1)) < 1,
    '한 방향으로 계속 끌면 월드가 화면 밖으로 나갑니다 ' + moves,
  )
  // Low-frame-rate software renderers can still be zooming after 900 ms.
  const limit = await pins(stage)
  await canvas.press('=')
  let last = limit,
    unchanged = 0
  const zoomed = await settled(
    stage,
    (now) => {
      unchanged =
        !shifted(limit, 0, 0)(now) && shifted(last, 0, 0)(now)
          ? unchanged + 1
          : 0
      last = now
      return unchanged >= 6
    },
    '확대 후 카메라가 멈추지 않았습니다',
  )
  await mouseDrag(page, from, 0, travel)
  await page.waitForTimeout(900)
  const after = await pins(stage)
  assert.ok(
    shifted(zoomed, 0, 0)(after),
    '확대한 뒤에는 이동 범위를 넘어갑니다',
  )
  await page.close()
}

/** One finger dragged across a phone's screen moves the view with it. */
export async function checkTouchPan(page) {
  const stage = page.locator('.stage').first()
  const canvas = stage.locator('canvas').first()
  const before = await settled(stage, (now) => now.size >= 2, '방 표시가 없음')
  const start = await openPoint(canvas, [
    [0.5, 0.8],
    [0.5, 0.7],
    [0.3, 0.8],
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
