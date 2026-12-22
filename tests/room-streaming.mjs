// node tests/room-streaming.mjs http://127.0.0.1:3000
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const origin = new URL(process.argv[2]).origin
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: [
    '--enable-unsafe-swiftshader',
    ...(process.platform === 'darwin'
      ? ['--enable-gpu', '--use-angle=metal']
      : []),
  ],
})
try {
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  })
  const cdp = await page.context().newCDPSession(page)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const manifest = page.waitForResponse(
    (r) => r.url() === origin + '/api/world',
  )
  await page.goto(origin)
  const data = await (await manifest).json()
  const model = new URL(data.asset, origin)
  await page.waitForFunction(
    () => performance.getEntriesByName('riragi-world-ready').length,
    null,
    { timeout: 60000 },
  )
  const buttons = page.locator('.tour-dots button')
  const first = await buttons.first().getAttribute('aria-label')
  const ordered = await buttons.evaluateAll((nodes) =>
    nodes.map((n) => n.ariaLabel),
  )
  const id = (label) => data.rooms.find((r) => label === r.label + ' 선택').id
  async function ready(key) {
    await page.waitForFunction(
      (key) => performance.getEntriesByName('riragi-room-ready-' + key).length,
      key,
      { timeout: 30000 },
    )
  }
  await ready(id(first))
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const deltas = (window.frameGaps = [])
    let last
    requestAnimationFrame(function tick(t) {
      if (last) deltas.push(t - last)
      last = t
      requestAnimationFrame(tick)
    })
  })
  for (let i = 1; i < ordered.length; i++) {
    await buttons.nth(i).tap()
    await ready(id(ordered[i]))
    await page.waitForTimeout(390)
  }
  const metrics = await page.evaluate(() => {
    const d = window.frameGaps.sort((a, b) => a - b)
    return {
      frames: d.length,
      p95: d[Math.floor(d.length * 0.95)],
      max: d.at(-1),
      over50: d.filter((v) => v > 50).length,
    }
  })
  console.log(origin, ordered.length, 'rooms', metrics)
  // Pinch twice at the centre, with a missing layer on the way back.
  const touch = (type, r) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: r
        ? [
            { x: 190 - r, y: 280, id: 1 },
            { x: 190 + r, y: 280, id: 2 },
          ]
        : [],
    })
  async function pinch() {
    await touch('touchStart', 28)
    for (let r = 33; r <= 128; r += 5) {
      await touch('touchMove', r)
      await page.waitForTimeout(18)
    }
    await touch('touchEnd')
    await page.waitForTimeout(700)
  }
  const canvas = page.locator('.stage canvas').first()
  const before = await canvas.screenshot()
  await pinch()
  const after = await canvas.screenshot()
  assert.ok(!before.equals(after))
  const failed = id(first)
  let intercepted = false
  await page.route(model.href + '?room=' + failed, (route) => {
    intercepted = true
    return route.abort()
  })
  await buttons.first().tap()
  await page.waitForTimeout(980)
  assert.ok(intercepted)
  await pinch()
  const card = page.locator('.tour-card:not([inert])').first()
  assert.ok(
    (await card.innerText()).includes(
      data.rooms.find((r) => r.id === failed).label,
    ),
  )
  await buttons.nth(1).tap()
  await page.waitForTimeout(900)
  assert.ok(
    (await card.innerText()).includes(
      data.rooms.find((r) => r.id === id(ordered[1])).label,
    ),
  )
  assert.ok(
    await canvas.evaluate((e) => !e.getContext('webgl2').isContextLost()),
  )
  assert.deepEqual(errors, [])
  console.log('pinch, failed layer, next room, WebGL context OK')
} finally {
  await browser.close()
}
