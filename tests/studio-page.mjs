// How an operator reaches things in the studio, for every browser check.

export function studioPage(page) {
  const row = (name) =>
    page.locator('.ui-tree-item__main', { hasText: name }).first()
  /** One of the studio's areas: 장면, 콘텐츠 or 자료실. */
  const area = (name) => page.getByRole('tab', { name, exact: true }).click()
  /** Rooms start closed; opens every one, so any row can be clicked. */
  async function openRooms() {
    const closed = page
      .getByLabel('장면 목록')
      .getByRole('button', { name: /^펼치기 / })
    await row('월드').waitFor()
    while (await closed.count()) {
      const name = await closed.first().getAttribute('aria-label')
      const one = closed.and(page.getByLabel(name, { exact: true })).first()
      await one.click()
      // The list is drawn on the next frame.
      await one.waitFor({ state: 'detached' })
    }
  }
  /** Finds something by its name, picks it and leaves the search empty. */
  async function find(name) {
    const field = page.getByRole('searchbox', { name: '장면에서 찾기' })
    await field.fill(name)
    await page
      .getByLabel('장면 목록')
      .locator('.ui-tree-item__main', { hasNotText: '월드' })
      .first()
      .click()
    const current = page.locator('.ui-tree-item__main[aria-current="true"]')
    const label = await current.locator('.ui-tree-item__label').innerText()
    await field.fill('')
    await current.focus()
    return label
  }
  /** Puts one `kind` (가구, 캐릭터, 조명) into the scene from 추가. */
  async function add(kind, name) {
    await page.getByRole('button', { name: '추가', exact: true }).click()
    const picker = page.locator('.add-picker')
    await picker.getByRole('radio', { name: kind, exact: true }).click()
    await picker.getByRole('button', { name, exact: true }).click()
  }
  /** Something kept under 더보기. */
  async function more(name) {
    await page.getByRole('button', { name: '더보기', exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  return { row, area, openRooms, find, add, more }
}
