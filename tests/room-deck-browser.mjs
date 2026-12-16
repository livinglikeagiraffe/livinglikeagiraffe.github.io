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
  await shortcut.click()
  await level(2)
  await panel.locator('.article-hero').waitFor()
  assert.match(await panel.locator('.poster-caption').innerText(), /누부크/)
  await page.keyboard.press('Escape')
  await close()
}
