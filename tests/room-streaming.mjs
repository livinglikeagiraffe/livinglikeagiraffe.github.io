// node tests/room-streaming.mjs http://127.0.0.1:3000
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { tourRooms } from '../shared/room-stories.mjs'
import { checkTouchPan } from './visitor-camera-browser.mjs'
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
async function checkStreaming() {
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
  const count = await buttons.count()
  const rooms = tourRooms(data, [])
  assert.equal(count, rooms.length)
  assert.equal(await page.locator('.tour-overview').count(), 0)
  const canvas = page.locator('.stage canvas').first()
  const selected = '.ui-pin--place.ui-pin--selected'
  async function checkRoom(i) {
    await page.waitForFunction(
      ({ label, i, selected }) => {
        const pin = document.querySelector(selected)
        const dot = document.querySelectorAll('.tour-dots button')[i]
        const deck = document.querySelector('.tour-deck')
        return (
          pin?.textContent.trim() === label &&
          Math.abs(parseFloat(pin.style.left) - innerWidth / 2) < 2 &&
          parseFloat(pin.style.top) < deck.offsetTop &&
          dot.getAttribute('aria-current') === 'true'
        )
      },
      { label: rooms[i].label, i, selected },
    )
  }
  await checkRoom(0)
  // ZIP worlds draw directly in WebGL. There are no backdrop tiles to stream.
  if (data.webModel) {
    await checkTouchPan(page)
    for (let i = 1; i < count; i++) {
      await buttons.nth(i).tap()
      await checkRoom(i)
    }
    await canvas.press('Home')
    await checkRoom(0)
    assert.deepEqual(errors, [])
    console.log(origin, count, 'ZIP rooms, touch pan, rotation and Home OK')
    return
  }
  const plate = page.locator('.world-plate')
  const tiles = () => plate.evaluate((n) => Number(n.dataset.tiles))
  const matrix = () =>
    plate.evaluate((n) => {
      const m = n.getContext('2d').getTransform()
      return [m.a, m.b, m.c, m.d, m.e, m.f].map((v) => v / devicePixelRatio)
    })
  const ready = () =>
    page.waitForSelector('.world-plate[data-ready="true"]', {
      state: 'attached',
      timeout: 20000,
    })
  await ready()
  await page.waitForTimeout(400)
  const initial = await matrix()
  const buffer = await plate.elementHandle()
  const dimensions = () =>
    buffer.evaluate((n) => [
      n.width,
      n.height,
      n.isConnected,
      getComputedStyle(n).transform,
    ])
  assert.deepEqual(await dimensions(), [780, 1688, true, 'none'])
  const frames = await page.evaluate(async (count) => {
    const gaps = [],
      transforms = [],
      scales = new Set(),
      ctx = document.querySelector('.world-plate').getContext('2d'),
      dots = document.querySelectorAll('.tour-dots button')
    for (let i = 1; i <= count; i++) {
      const start = performance.now()
      dots[i % count].click()
      let last = start
      await new Promise((resolve) =>
        requestAnimationFrame(function frame(t) {
          if (t > last) gaps.push(t - last)
          last = t
          const m = ctx.getTransform()
          transforms.push(m.e + ',' + m.f)
          scales.add(m.a)
          if (t - start < 400) requestAnimationFrame(frame)
          else resolve()
        }),
      )
      await new Promise((r) => setTimeout(r, 400))
    }
    gaps.sort((a, b) => a - b)
    return {
      n: gaps.length,
      p95: gaps[Math.floor(gaps.length * 0.95)],
      max: gaps.at(-1),
      slow: gaps.filter((n) => n > 50).length,
      steps: new Set(transforms).size,
      scales: scales.size,
    }
  }, count)
  console.log(origin, count, frames)
  assert.ok(frames.steps > count * 2)
  assert.equal(frames.scales, 1)
  await ready()
  assert.deepEqual(await matrix(), initial)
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
  await pinch()
  await page.mouse.wheel(0, 700)
  await canvas.press('+')
  await page.waitForTimeout(400)
  assert.deepEqual(await matrix(), initial)
  for (let i = 0; i <= 12; i++)
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x: 120 + 9 * i, y: 300, id: 1 }],
    })
  await touch('touchEnd')
  await page.waitForTimeout(700)
  assert.notEqual((await matrix())[4], initial[4])
  assert.deepEqual((await matrix()).slice(0, 4), initial.slice(0, 4))
  const refused = []
  await page.route(model.href + '?room=tile-*', (route) => {
    refused.push(route.request().url())
    return route.abort()
  })
  await buttons.last().tap()
  await page.waitForTimeout(800)
  assert.ok(refused.length)
  // Without its tiles the preview still fills the view.
  assert.equal(await tiles(), 0)
  assert.ok(
    await plate.evaluate((n) => {
      const { data } = n.getContext('2d').getImageData(0, 0, n.width, 400)
      return new Set(new Uint32Array(data.buffer)).size > 100
    }),
  )
  // Dragging does not repeat what just failed, and once the site answers the
  // tiles come by themselves.
  refused.length = 0
  for (let i = 0; i <= 40; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: i ? 'touchMove' : 'touchStart',
      touchPoints: [{ x: 160 + 30 * Math.sin(i / 3), y: 300, id: 1 }],
    })
    await page.waitForTimeout(16)
  }
  await touch('touchEnd')
  const most = Math.max(
    0,
    ...refused.map((url) => refused.filter((other) => other === url).length),
  )
  assert.ok(most <= 2, `one tile was asked for ${most} times`)
  await page.unroute(model.href + '?room=tile-*')
  await ready()
  await buttons.first().tap()
  await page.waitForTimeout(800)
  await ready()
  assert.deepEqual(await matrix(), initial)
  // A tap and a click each center the chosen point above the card.
  const centerY = await page
    .locator('.tour-deck')
    .evaluate(
      (n) => (innerHeight - Math.min(innerHeight * 0.35, n.offsetHeight)) / 2,
    )
  for (const input of [page.touchscreen, page.mouse]) {
    const before = await matrix()
    const x = 290,
      y = 245
    assert.ok(
      await canvas.evaluate(
        (c, [x, y]) => document.elementFromPoint(x, y) === c,
        [x, y],
      ),
    )
    if (input === page.mouse) await input.click(x, y)
    else await input.tap(x, y)
    await page.waitForTimeout(500)
    const after = await matrix()
    assert.equal(after[0], initial[0])
    if (await page.locator(selected).count()) {
      // Tapping a room selects its centre, not the arbitrary floor point.
      const active = await buttons.evaluateAll((nodes) =>
        nodes.findIndex((n) => n.getAttribute('aria-current') === 'true'),
      )
      await checkRoom(active)
    } else {
      assert.ok(Math.abs(after[4] - before[4] - (195 - x)) <= 1)
      assert.ok(Math.abs(after[5] - before[5] - (centerY - y)) <= 1)
    }
    await canvas.press('Home')
    await checkRoom(0)
    await ready()
    assert.deepEqual(await matrix(), initial)
  }
  // Repeated room changes must keep loading just the visible crop.
  await page.evaluate(() => {
    const plate = document.querySelector('.world-plate')
    window.peakTiles = 0
    new MutationObserver(() => {
      window.peakTiles = Math.max(
        window.peakTiles,
        Number(plate.dataset.tiles),
      )
    }).observe(plate, { attributeFilter: ['data-tiles'] })
  })
  // The same canvas must survive consecutive transitions without being
  // replaced by a page reload, resized, or promoted to a scaled layer.
  for (let step = 1; step <= count * 2; step++) {
    const i = step % count
    await buttons.nth(i).tap()
    await checkRoom(i)
    await ready()
    assert.deepEqual(await dimensions(), [780, 1688, true, 'none'])
    assert.equal((await matrix())[0], initial[0])
  }
  const peak = await page.evaluate(() => window.peakTiles)
  // A denser plate has more tiles in one view, but never half of the map.
  const base = await (await fetch(model.href + '?base=1')).arrayBuffer()
  const json = new TextDecoder().decode(
    new Uint8Array(base, 20, new DataView(base).getUint32(12, true)),
  )
  const { width, height, size } = JSON.parse(json).nodes.find(
    (n) => n.extras?.plate,
  ).extras.plate
  const total = Math.ceil(width / size) * Math.ceil(height / size)
  assert.ok(peak > 0 && peak <= total / 2, `${peak} of ${total} tiles`)
  console.log('tap, click, Home and room selection OK', { peak })
  assert.ok(
    await canvas.evaluate((e) => !e.getContext('webgl2').isContextLost()),
  )
  assert.deepEqual(errors, [])
  console.log(
    'fixed scale, touch pan, failed tile, next room, WebGL context OK',
  )

  // Leaving rooms whose tiles are still on their way must not use up the
  // requests a desktop may have out, or every later room stays a preview.
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await desktop.goto(origin)
  const sharp = () =>
    desktop.waitForSelector('.world-plate[data-ready="true"]', {
      state: 'attached',
      timeout: 20000,
    })
  await sharp()
  const network = await desktop.context().newCDPSession(desktop)
  const slow = (latency, throughput) =>
    network.send('Network.emulateNetworkConditions', {
      offline: false,
      latency,
      downloadThroughput: throughput,
      uploadThroughput: throughput,
    })
  await network.send('Network.enable')
  await slow(350, 1.5e6)
  for (let i = 0; i < 14; i++) {
    await desktop.keyboard.press('ArrowRight')
    await desktop.waitForTimeout(250)
  }
  await slow(0, -1)
  for (const key of ['ArrowLeft', 'ArrowRight']) {
    await desktop.keyboard.press(key)
    await desktop.waitForTimeout(750)
    await sharp()
  }
  console.log('desktop recovers from rooms left while loading OK')
}
try {
  await checkStreaming()
} finally {
  await browser.close()
}
