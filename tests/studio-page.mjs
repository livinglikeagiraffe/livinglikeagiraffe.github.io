// How an operator reaches things in the studio, for every browser check.

export function studioPage(page) {
  const list = page.locator('.studio-list')
  const rows = '.ui-tree-item__main, .ui-asset-grid__item'
  /** A row or picture of the open area's list; the other areas' lists stay hidden. */
  const row = (name) =>
    list.locator(rows, { hasText: name }).filter({ visible: true }).first()
  /** One of the studio's areas: 장면, 콘텐츠 or 자료실. */
  const area = async (name) => {
    const tab = page.getByRole('tab', { name, exact: true })
    if (name !== '원본 편집' || (await tab.isVisible())) return tab.click()
    await page.getByRole('button', { name: '고급', exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await tab.waitFor()
  }
  /** One of the 자료실's shelves: 동작, 옷장 or 모델. */
  const shelf = (name) =>
    list.getByRole('tab', { name: new RegExp('^' + name) }).click()
  const allRooms = list.getByRole('button', { name: '모든 방', exact: true })
  /** Out of the open room, or of what lies outside every room. */
  async function world() {
    if (await allRooms.isVisible()) await allRooms.click()
    else await page.keyboard.press('Escape')
    await page
      .getByRole('heading', { name: '월드 전체', exact: true })
      .waitFor()
  }
  /** Finds something by its name, picks it and leaves the search empty. */
  async function find(name) {
    const field = page.getByRole('searchbox', { name: '장면에서 찾기' })
    await field.fill(name)
    await list.locator(rows).filter({ visible: true }).first().click()
    await field.fill('')
    const current = list.locator(':is(' + rows + ')[aria-current="true"]')
    const label = await current
      .locator('.ui-tree-item__label, .ui-asset-grid__label')
      .innerText()
    await current.focus()
    return label
  }
  /** Puts one `kind` (가구, 캐릭터, 조명) into the open room, or `room`. */
  async function add(kind, name, room = '멘탈 사우나') {
    const button = list.getByRole('button', { name: '추가', exact: true })
    if (!(await button.isVisible())) await row(room).click()
    await button.click()
    const picker = page.locator('.add-picker')
    await picker.getByRole('radio', { name: kind, exact: true }).click()
    await picker.getByRole('button', { name, exact: true }).click()
  }
  /** Something kept under 더보기. */
  async function more(name) {
    await page.getByRole('button', { name: '더보기', exact: true }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  return { row, area, shelf, world, find, add, more }
}
