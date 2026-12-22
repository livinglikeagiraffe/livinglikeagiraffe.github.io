import assert from 'node:assert/strict'

export async function checkRoomDeck(page) {
  const desktop = page.viewportSize().width > 760
  const deck = page.locator('.tour-deck')
  const active = deck.locator('.tour-card:not([inert])')
  const panel = page.locator('#detail')
  const level = (n) =>
    page.locator('#detail[open][data-level="' + n + '"]').waitFor()
  const close = () => panel.waitFor({ state: 'hidden' })
  await active.locator('.tour-meta').waitFor()
  const shortcut = active.getByRole('button', { name: '글 읽기', exact: true })
  await shortcut.waitFor()
  if (desktop) {
    await active.locator('.tour-thumb img').waitFor()
    assert.equal(await active.locator('.tour-thumb').innerText(), '사진 6')
    assert.ok(
      await active
        .locator('.tour-thumb img')
        .evaluate((img) => img.decode().then(() => img.naturalWidth > 0)),
    )
  } else {
    assert.equal(await active.locator('.tour-thumb').isVisible(), false)
    assert.doesNotMatch(await active.innerText(), /사진 6/)
  }
  if (page.viewportSize().width === 390 && page.viewportSize().height === 844)
    await checkSheetDrag(page, active, panel)
  const box = await deck.boundingBox()
  assert.ok(Math.abs(box.x + box.width / 2 - page.viewportSize().width / 2) < 2)
  assert.match(await active.innerText(), /2026\.05\.11\s+연희예술극장/)
  if (desktop) await page.keyboard.press('e')
  else await active.locator('.tour-info').tap()
  await level(1)
  await panel.locator('.reader-strip img').first().waitFor()
  assert.equal(await panel.locator('.reader-strip img').count(), 6)
  assert.match(await panel.locator('.tour-meta').innerText(), /연희예술극장/)
  if (desktop) {
    await page.keyboard.press('ArrowRight')
    await page.waitForFunction(() =>
      document
        .querySelector('.reader-photos output')
        .textContent.startsWith('02'),
    )
    await page.keyboard.press('e')
  } else await panel.locator('.reader-more').tap()
  await level(2)
  await panel.locator('.article-hero').waitFor()
  assert.match(
    await panel.locator('.poster-caption').innerText(),
    /연희예술극장/,
  )
  await page.keyboard.press('Escape')
  await level(1)
  if (desktop) {
    await page.waitForFunction(
      () => document.querySelector('.reader-strip').scrollLeft > 10,
    )
    await panel.locator('.reader-photo-nav button').first().click()
    await page.waitForFunction(
      () => document.querySelector('.reader-strip').scrollLeft < 2,
    )
  }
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
  if (!desktop) {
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
  }
  await shortcut.click()
  await level(2)
  await panel.locator('.article-hero').waitFor()
  assert.match(await panel.locator('.poster-caption').innerText(), /누부크/)
  await page.keyboard.press('Escape')
  await close()
}

async function checkSheetDrag(page, active, panel) {
  const session = await page.context().newCDPSession(page)
  const touch = (type, y, x = 130) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchEnd' ? [] : [{ x, y }],
    })
  // At 390 x 844 the photo stop is at 48% and the article at 6%.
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
        top + delta * t,
      )
    }
    const photoHeight = (await panel.locator('.reader-photos').boundingBox())
      .height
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
    return photoHeight
  }
  try {
    const card = (await active.boundingBox()).y
    const preview = 844 * 0.48,
      article = 844 * 0.06
    await drag(card, -175, preview)
    await panel.locator('.reader-strip img').first().waitFor()
    const before = (await panel.locator('.reader-photos').boundingBox()).height
    const up = await drag(preview, -175, article)
    const after = (await panel.locator('.reader-photos').boundingBox()).height
    const down = await drag(article, 175, preview)
    assert.ok([up, down].every((h) => h > after && h < before))
    await drag(preview, 185, null)
    // Keep the finger down across the midpoint. Neither the marker nor the
    // active room should wait for scrollend or cancel native momentum.
    const y = card + 55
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
    await page.locator('.tour-dots button').first().tap()
    await page.waitForFunction(
      () => document.querySelector('.tour-rail').scrollLeft < 1,
    )
  } finally {
    await session.detach()
  }
}
