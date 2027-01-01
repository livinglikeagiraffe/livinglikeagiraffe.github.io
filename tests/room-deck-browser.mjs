import assert from 'node:assert/strict'
import { visitorMobileQuery } from '../web/exploration.js'

// Compare the text itself against its card, independent of its rail position.
function textOffsets(info) {
  const box = info.closest('.tour-card').getBoundingClientRect()
  return ['strong', '.tour-description'].map((selector) => {
    const line = info.querySelector(selector).getBoundingClientRect()
    return [Math.round(line.left - box.left), Math.round(line.top - box.top)]
  })
}

export async function checkRoomDeck(page) {
  assert.equal(await page.locator('a[href="/studio"]').count(), 0)
  if (
    !(await page.evaluate(
      (query) => matchMedia(query).matches,
      visitorMobileQuery,
    ))
  )
    return checkIndex(page, page.locator('#detail'))
  const deck = page.locator('.tour-deck')
  const active = deck.locator('.tour-card:not([inert])')
  const panel = page.locator('#detail')
  const level = (n) =>
    page.locator('#detail[open][data-level="' + n + '"]').waitFor()
  const close = () => panel.waitFor({ state: 'hidden' })
  await active.locator('.tour-meta').waitFor()
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const offsets = await active.locator('.tour-info').evaluate(textOffsets)
  for (const info of await deck.locator('.tour-rail .tour-info').all())
    assert.deepEqual(await info.evaluate(textOffsets), offsets)
  // Missing copy must not pull the date up into the empty line.
  const rows = await active.locator('.tour-info').evaluate((info) => {
    const clone = info.cloneNode(true)
    clone.style.position = 'absolute'
    clone.style.visibility = 'hidden'
    info.parentElement.append(clone)
    const meta = clone.querySelector('.tour-meta')
    const top = meta.offsetTop
    clone.querySelector('.tour-description').textContent = ''
    clone.querySelector('strong').textContent = ''
    const emptyTop = meta.offsetTop
    clone.remove()
    return [top, emptyTop]
  })
  assert.equal(rows[0], rows[1])
  assert.equal(await active.getByRole('button', { name: /글 읽기/ }).count(), 0)
  const dots = panel.locator('.reader-photo-dots > button')
  assert.equal(await active.locator('.tour-thumb').isVisible(), false)
  assert.doesNotMatch(await active.innerText(), /사진 6/)
  if (page.viewportSize().width === 390 && page.viewportSize().height === 844)
    await checkSheetDrag(page, active, panel, offsets)
  const box = await deck.boundingBox()
  assert.ok(Math.abs(box.x + box.width / 2 - page.viewportSize().width / 2) < 2)
  assert.match(await active.innerText(), /2026\.05\.11\s+연희예술극장/)
  await active.locator('.tour-info').tap()
  await level(1)
  await panel.locator('.reader-strip img').first().waitFor()
  assert.equal(await panel.locator('.reader-strip img').count(), 6)
  assert.equal(await dots.count(), 5)
  await dots.nth(1).tap()
  await panel
    .locator('.reader-photo-dots > button:nth-child(2)[aria-current="true"]')
    .waitFor()
  assert.equal(await panel.getAttribute('data-level'), '1')
  assert.match(await panel.locator('.tour-meta').innerText(), /연희예술극장/)
  const chosen = await panel
    .locator('.reader-strip img')
    .nth(1)
    .evaluate((n) => n.src)
  await panel.locator('.reader-summary .tour-info').tap()
  await level(2)
  await page.waitForFunction(() => {
    const sheet = document.querySelector('#detail')
    const box = sheet.getBoundingClientRect()
    return (
      box.x === 0 &&
      box.y === 0 &&
      box.width === innerWidth &&
      box.height === innerHeight &&
      parseFloat(getComputedStyle(sheet).borderTopLeftRadius) === 0
    )
  })
  await panel.locator('.article-cover').evaluate((image) => image.decode())
  assert.equal(
    await panel.locator('.article-cover').evaluate((n) => n.src),
    chosen,
  )
  assert.equal(await panel.locator('.reader-transfer').count(), 0)
  assert.match(
    await panel.locator('.poster-caption').innerText(),
    /연희예술극장/,
  )
  await page.keyboard.press('Escape')
  await level(1)
  await panel.locator('.reader-strip button').first().click()
  await page.locator('.media-viewer[open]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.media-viewer[open]').waitFor({ state: 'hidden' })
  await level(1)
  await page.keyboard.press('Escape')
  await close()
  await page.keyboard.press('ArrowRight')
  await active.filter({ hasText: '운동회' }).waitFor()
  assert.match(await active.innerText(), /2026\.08\.22\s+누부크/)
  assert.equal(await active.locator('.tour-thumb').textContent(), '사진 16')
  await page.waitForFunction(() => {
    const rail = document.querySelector('.tour-rail')
    const step =
      (rail.scrollWidth - rail.clientWidth) / (rail.children.length - 1)
    return Math.abs(rail.scrollLeft - step) < 1
  })
  assert.equal(
    await page.locator('.tour-rail').evaluate((n) => n.style.scrollSnapType),
    '',
  )
  await active.locator('.tour-info').tap()
  await level(1)
  assert.equal(await dots.count(), 5)
  const marker = panel.locator('.reader-photo-dots')
  const bounds = await marker.boundingBox()
  assert.ok(
    Math.abs(bounds.x + bounds.width / 2 - page.viewportSize().width / 2) < 1,
  )
  assert.ok(bounds.width < page.viewportSize().width / 2)
  await dots.last().tap()
  await marker
    .locator('[aria-current][aria-label="사진 5 / 16 보기"]')
    .waitFor()
  await dots.nth(2).press('End')
  await marker
    .locator('[aria-current][aria-label="사진 16 / 16 보기"]')
    .waitFor()
  await dots.last().press('Home')
  await marker
    .locator('[aria-current][aria-label="사진 1 / 16 보기"]')
    .waitFor()
  assert.equal(await panel.locator('.reader-more').count(), 0)
  await panel.locator('.reader-summary .tour-info').tap()
  await level(2)
  await panel.locator('.article-cover').evaluate((image) => image.decode())
  assert.match(await panel.locator('.poster-caption').innerText(), /누부크/)
  await panel.getByRole('button', { name: '글 닫기', exact: true }).tap()
  await close()
  await active.filter({ hasText: '운동회' }).waitFor()
}

async function checkSheetDrag(page, active, panel, offsets) {
  const session = await page.context().newCDPSession(page)
  const touch = (type, y, x = 130) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    })
  // A 281px floating preview sits 20px above the bottom edge.
  async function drag(top, delta, target) {
    const y = top + 55
    await touch('touchStart', y)
    for (const t of [0.15, 0.5, 1]) {
      await touch('touchMove', y + delta * t)
      await page.waitForFunction(
        (expected) => {
          const sheet = document.querySelector('#detail[open]')
          return (
            sheet && Math.abs(sheet.getBoundingClientRect().top - expected) < 2
          )
        },
        delta < 0 ? Math.max(target, top + delta * t) : top + delta * t,
      )
    }
    const photoBox = await panel.evaluate((n) => {
      const photo = n.querySelector('.reader-transfer')
      return photo?.getBoundingClientRect().toJSON()
    })
    await touch('touchEnd')
    if (target === null) await panel.waitFor({ state: 'hidden' })
    else
      await page.waitForFunction(
        (expected) =>
          Math.abs(
            document.querySelector('#detail').getBoundingClientRect().top -
              expected,
          ) < 1,
        target,
      )
    return photoBox
  }
  try {
    const card = (await active.boundingBox()).y
    const preview = 844 - 301,
      article = 0
    // Even a pull far past the middle must stop at the photos.
    await drag(card, -510, preview)
    await panel.locator('.reader-strip img').first().waitFor()
    const before = (await panel.locator('.reader-photos').boundingBox()).height
    const previewBox = await panel.boundingBox()
    assert.ok(Math.abs(previewBox.width - 348) < 2)
    assert.ok(Math.abs(previewBox.height - 281) < 1)
    assert.equal(before, 170)
    assert.equal(
      (await panel.locator('.reader-strip').boundingBox()).height,
      154,
    )
    await panel
      .locator('.reader-strip img')
      .first()
      .evaluate((img) => img.decode())
    await page.waitForFunction(
      () =>
        document.querySelector('#detail').getBoundingClientRect().top === 543,
    )
    const up = await drag(preview, -175, article)
    // The drag helper stops within one pixel. Wait for the exact final pose.
    await page.waitForFunction(
      () =>
        document.querySelector('#detail').style.getPropertyValue('--story') ===
        '1',
    )
    assert.equal((await panel.boundingBox()).width, 390)
    const after = (await panel.locator('.article-cover').boundingBox()).height
    // Reverse mid-drag and cancel, retaining the selected slide.
    const hero = panel.locator('.article-cover')
    const src = await hero.evaluate((img) => img.src)
    await touch('touchStart', 115)
    for (const dy of [75, 244, 88, 12]) {
      await touch('touchMove', 115 + dy)
      await page.waitForFunction(
        (delta) =>
          Math.abs(
            document.querySelector('#detail').getBoundingClientRect().y - delta,
          ) < 2,
        dy,
      )
      assert.equal(
        await panel.locator('.reader-transfer').evaluate((img) => img.src),
        src,
      )
      assert.equal(await hero.evaluate((img) => img.src), src)
    }
    await touch('touchEnd')
    await page.waitForFunction(
      () =>
        document.querySelector('#detail').style.getPropertyValue('--story') ===
        '1',
    )
    assert.equal(await panel.getAttribute('data-level'), '2')
    assert.equal(await hero.evaluate((img) => img.src), src)
    // At the same sheet height, both directions must have the same frame.
    const down = await drag(article, preview - 175, preview)
    await panel.locator('.reader-transfer').waitFor({ state: 'detached' })
    const restored = panel.locator('.reader-strip img').first()
    assert.equal(await restored.evaluate((img) => img.src), src)
    assert.ok(await restored.isVisible())
    assert.ok(up.height > 154 && up.height < after)
    for (const axis of ['x', 'y', 'width', 'height'])
      assert.ok(Math.abs(up[axis] - down[axis]) < 1, axis)
    assert.equal(
      (await panel.locator('.reader-photos').boundingBox()).height,
      before,
    )
    await drag(preview, 112, null)
    // Keep the finger down across the midpoint. Neither the marker nor the
    // active room should wait for the finger to lift.
    const y = card + 55
    // When a baked map is present, its camera must already be moving before
    // the card crosses the midpoint, even with the finger held still.
    const camera = () =>
      document
        .querySelector('canvas.world-plate')
        ?.getContext('2d')
        ?.getTransform()
        .toString()
    const initialCamera = await page.evaluate(camera)
    await touch('touchStart', y, 325)
    for (const x of [200, 65]) {
      await touch('touchMove', y, x)
      await page.waitForFunction((afterMidpoint) => {
        const rail = document.querySelector('.tour-rail')
        const dots = document.querySelector('.tour-dots')
        const step = dots.firstElementChild.offsetWidth
        const progress =
          (rail.scrollLeft * (dots.childElementCount - 1)) /
          (rail.scrollWidth - rail.clientWidth)
        const marker =
          new DOMMatrix(getComputedStyle(dots, '::after').transform).m41 / step
        return (
          progress > 0 &&
          progress < 1 &&
          progress > 0.5 === afterMidpoint &&
          Math.abs(progress - marker) < 0.01 &&
          dots.children[Math.round(progress)].getAttribute('aria-current') ===
            'true'
        )
      }, x === 65)
      if (initialCamera && x === 200) {
        await page.waitForFunction(
          (before) =>
            document
              .querySelector('canvas.world-plate')
              .getContext('2d')
              .getTransform()
              .toString() !== before,
          initialCamera,
        )
      }
    }
    await active.filter({ hasText: '운동회' }).waitFor()
    await touch('touchEnd')
    await page.waitForFunction(
      () =>
        Math.abs(
          Number(
            document
              .querySelector('.tour-dots')
              .style.getPropertyValue('--page'),
          ) - 1,
        ) < 0.01,
    )
    async function returnToStart() {
      await page.locator('.tour-dots button').first().tap()
      await page.waitForFunction(
        () => document.querySelector('.tour-rail').scrollLeft < 1,
      )
    }
    await returnToStart()
    // Short diagonal swipes from the title should work in both directions
    // without crossing the midpoint or triggering a tap.
    for (const direction of [-1, 1]) {
      await touch('touchStart', y, 180)
      for (const delta of [22, 46, 70])
        await touch('touchMove', y - delta / 4, 180 + direction * delta)
      await touch('touchEnd')
      await page.waitForFunction(
        (target) => {
          const rail = document.querySelector('.tour-rail')
          const step =
            (rail.scrollWidth - rail.clientWidth) / (rail.children.length - 1)
          return Math.abs(rail.scrollLeft - step * target) < 1
        },
        direction === -1 ? 1 : 0,
      )
      assert.equal(await panel.isVisible(), false)
      assert.match(
        await active.innerText(),
        direction === -1 ? /운동회/ : /사우나/,
      )
    }
    const rooms = await page
      .locator('.tour-rail > .tour-card')
      .evaluateAll((nodes) => nodes.map((node) => node.dataset.room))
    for (const dir of [1, -1]) {
      await touch('touchStart', y, 180)
      for (const dx of [25, 68, 126])
        await touch('touchMove', y, 180 + dx * dir)
      await page.locator('.tour-edge').waitFor()
      await touch('touchEnd')
      await page.locator('.tour-edge').waitFor({ state: 'detached' })
      assert.equal(
        await active.getAttribute('data-room'),
        dir === 1 ? rooms.at(-1) : rooms[0],
      )
    }
    // Horizontal intent belongs to the row on which the gesture starts.
    await active.locator('.tour-info').tap()
    await page.waitForFunction(
      (y) =>
        Math.abs(
          document.querySelector('#detail').getBoundingClientRect().top - y,
        ) < 1,
      preview,
    )
    await panel.locator('.reader-strip img').first().waitFor()
    async function swipeLeft(y) {
      await touch('touchStart', y, 239)
      for (const x of [204, 139, 54]) await touch('touchMove', y, x)
      await touch('touchEnd')
    }
    await swipeLeft(preview + 145)
    await page.waitForFunction(
      () => document.querySelector('.reader-strip').scrollLeft > 10,
    )
    assert.equal(await panel.getAttribute('data-level'), '1')
    assert.equal(
      await page.locator('.tour-rail').evaluate((n) => n.scrollLeft),
      0,
    )
    const historyLength = await page.evaluate(() => history.length)
    async function atPreview(room) {
      await page.waitForFunction((room) => {
        const sheet = document.querySelector('#detail[open][data-level="1"]')
        return (
          sheet?.querySelectorAll('.reader-intro').length === 1 &&
          sheet.querySelector('.reader-summary .tour-card')?.dataset.room ===
            room &&
          history.state?.room === room
        )
      }, room)
      assert.equal(await page.evaluate(() => history.length), historyLength)
      assert.equal((await panel.boundingBox()).height, previewBox.height)
      assert.deepEqual(
        await panel.locator('.reader-summary .tour-info').evaluate(textOffsets),
        offsets,
      )
    }
    // The two rounded cards, including each handle and close button, move
    // as one track. A translated photo/title inside a fixed sheet must fail.
    const handle = panel.locator(':scope > .reader-head .reader-handle')
    const initialHandle = await handle.boundingBox()
    await touch('touchStart', preview + 54, 239)
    for (const x of [204, 139, 54]) await touch('touchMove', preview + 54, x)
    const other = panel.locator('.reader-neighbor')
    await page.waitForFunction(
      (x) =>
        Math.abs(
          document.querySelector('#detail').getBoundingClientRect().left - x,
        ) < 1,
      previewBox.x - 185,
    )
    const current = await panel.boundingBox()
    const incoming = await other.boundingBox()
    assert.ok(Math.abs(current.x - previewBox.x + 185) < 1)
    assert.ok(
      Math.abs((await handle.boundingBox()).x - initialHandle.x + 185) < 1,
    )
    assert.ok(Math.abs(incoming.x - current.x - current.width - 10) < 1)
    assert.equal(incoming.height, previewBox.height)
    assert.equal(incoming.y, previewBox.y)
    assert.ok(await other.locator('.reader-head .ui-icon-button').isVisible())
    await touch('touchEnd')
    await atPreview('sports')
    assert.equal(await panel.locator('.reader-photo-dots button').count(), 5)
    assert.equal(await panel.locator('.reader-strip img').count(), 16)
    await swipeLeft(preview + 12)
    await atPreview('supporters')
    // The default fixture has no supporters story. The local archive does.
    const reverse = ['sports']
    if (await panel.locator('.reader-strip').count()) {
      await swipeLeft(preview + 54)
      await atPreview('shop')
      reverse.unshift('supporters')
    }
    assert.equal(await panel.locator('.reader-no-photos').count(), 1)
    for (const room of reverse) {
      await touch('touchStart', preview + 54, 130)
      for (const x of [160, 190, 222]) await touch('touchMove', preview + 54, x)
      await touch('touchEnd')
      await atPreview(room)
    }
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await active.filter({ hasText: '운동회' }).waitFor()
    // Pulling the smallest card down leaves the room and camera selected.
    await touch('touchStart', card + 30)
    await touch('touchMove', card + 95)
    await touch('touchEnd')
    assert.equal(await panel.isVisible(), false)
    assert.match(await active.innerText(), /운동회/)
    await returnToStart()
  } finally {
    await session.detach()
  }
}

async function checkIndex(page, panel) {
  const story = page.locator('.visitor-entry[data-story="mental-sauna"]')
  const search = page.locator('.visitor-search input')
  const selected = page.locator('.visitor-current')
  const visible = page.locator('.visitor-entry:visible')
  const arrows = page.locator('.visitor-arrows')
  assert.equal(await arrows.isVisible(), false)
  assert.equal(await page.locator('.tour-overview').count(), 0)
  await page.evaluate(() => document.fonts.ready.then(() => true))
  const layouts = await visible.evaluateAll((entries) => {
    function measure(entry) {
      const box = entry.getBoundingClientRect()
      const lines = ['img', 'h2', 'p', '.visitor-entry-copy > span']
      return [
        box.height,
        ...lines.map((selector) => {
          const line = entry.querySelector(selector).getBoundingClientRect()
          return [line.x - box.x, line.y - box.y, line.height]
        }),
      ]
    }
    const results = entries.map(measure)
    const sample = entries[0].cloneNode(true)
    sample.style.visibility = 'hidden'
    entries[0].after(sample)
    try {
      for (const value of ['', '긴 내용 '.repeat(30)]) {
        for (const line of sample.querySelectorAll('.visitor-entry-copy > *'))
          line.textContent = value
        results.push(measure(sample))
      }
    } finally {
      sample.remove()
    }
    return results
  })
  for (const layout of layouts) assert.deepEqual(layout, layouts[0])
  await story.locator('img').evaluate((img) => img.decode())
  if (await page.locator('div.world-plate').count()) {
    // The layer has no intrinsic size. Its positioned image tiles do.
    await page
      .locator('div.world-plate[data-ready="true"] img')
      .first()
      .waitFor()
    await checkSportsZoom(page, panel)
  }
  await search.fill('연희')
  assert.equal(await visible.count(), 1)
  await story.hover()
  assert.equal(await selected.isVisible(), false)
  await story.click()
  await panel.locator('.article-hero .article-cover').waitFor()
  assert.equal(
    await panel.locator('.article-hero .article-cover').getAttribute('src'),
    await story.locator('img').getAttribute('src'),
  )
  assert.match(
    await panel.locator('.poster-caption').innerText(),
    /연희예술극장/,
  )
  assert.equal(new URL(page.url()).pathname, '/events/mental-sauna')
  await arrows.waitFor()
  const box = await arrows.boundingBox()
  const left = await panel.boundingBox()
  assert.ok(
    Math.abs(
      box.x + box.width / 2 - (left.width + page.viewportSize().width) / 2,
    ) < 2,
  )
  assert.ok(box.y > page.viewportSize().height * 0.75)
  const next = page.getByRole('button', { name: '다음 방', exact: true })
  await next.click()
  assert.ok(await next.evaluate((n) => n === document.activeElement))
  await panel.locator('.poster-caption').filter({ hasText: '누부크' }).waitFor()
  assert.equal(new URL(page.url()).pathname, '/events/sports-day')
  await panel.locator('.article-cover').evaluate((img) => img.decode())
  await next.click()
  // The minimal fixture has no story in the supporters' room.
  if (
    await page.locator('.visitor-entry[data-story="kimjang-partners"]').count()
  ) {
    await panel
      .locator('.poster-caption')
      .filter({ hasText: '후원과 협력' })
      .waitFor()
    assert.equal(new URL(page.url()).pathname, '/events/kimjang-partners')
  } else {
    await panel.locator('.story-empty-room').waitFor()
    assert.ok(new URL(page.url()).searchParams.has('room'))
  }
  await page.keyboard.press('ArrowLeft')
  await panel.locator('.poster-caption').filter({ hasText: '운동회' }).waitFor()
  await panel.locator('.reader-back').click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await arrows.isVisible(), false)
  assert.equal(await search.inputValue(), '연희')
  await page.locator('.visitor-search button').first().click()
  assert.ok((await visible.count()) >= 2)
  await story.focus()
  await page.keyboard.press('ArrowRight')
  await selected.filter({ hasText: '멘탈 사우나' }).waitFor()
  await selected.locator('button').click()
  await panel.locator('.poster-caption').waitFor()
  await panel.locator('.article-cover').evaluate((img) => img.decode())
  await panel.locator('.visitor-flying-cover').waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await panel.locator('.visitor-flying-cover').count(), 0)
  assert.equal(new URL(page.url()).pathname, '/')
  assert.equal(await selected.isVisible(), false)
  // Chrome can keep focus on the hidden back button until the next frame.
  await page.waitForFunction(() => !document.activeElement.closest('dialog'))
  await page.keyboard.press('ArrowRight')
  await selected.filter({ hasText: '멘탈 사우나' }).waitFor()
  assert.equal(await panel.isVisible(), false)
}

// The wide track used to overshoot its final zoom when the reader opened.
export async function checkSportsZoom(page, panel) {
  const entry = page.locator('.visitor-entry[data-story="sports-day"]')
  const scales = await entry.evaluate((button) => {
    const plate = document.querySelector('.world-plate')
    const scale = () => new DOMMatrix(getComputedStyle(plate).transform).a
    const values = [scale()]
    button.click()
    const start = performance.now()
    return new Promise((resolve) => {
      function sample(now) {
        values.push(scale())
        if (now - start < 650) requestAnimationFrame(sample)
        else resolve(values)
      }
      requestAnimationFrame(sample)
    })
  })
  await panel.locator('.poster-caption').filter({ hasText: '운동회' }).waitFor()
  const direction = Math.sign(scales.at(-1) - scales[0])
  for (let i = 1; i < scales.length; i++) {
    const delta = scales[i] - scales[i - 1]
    assert.ok(
      (direction ? direction * delta : -Math.abs(delta)) >= -0.00005,
      '운동회로 이동 중 줌 방향이 바뀌었습니다. ' + scales.join(' → '),
    )
  }
  await panel.locator('.reader-back').click()
  await panel.waitFor({ state: 'hidden' })
}
