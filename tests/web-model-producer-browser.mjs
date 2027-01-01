import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Called from the isolated studio browser test while the upload dialog is open.
export async function verifyProducerGuide(page) {
  const source = await readFile(
    new URL('../docs/world/web-model-producer.md', import.meta.url),
    'utf8',
  )
  const entry = page.getByRole('button', { name: '제작자용 안내', exact: true })
  await entry.click()
  const modal = page.getByRole('dialog', {
    name: source.split('\n')[0].slice(2).trim(),
  })
  const article = modal.getByRole('article')
  const plain = (text) => text.replace(/\s+/g, '')
  assert.equal(
    plain(await article.innerText()),
    plain(
      source
        .slice(source.indexOf('\n'))
        .replace(/^## /gm, '')
        .replace(/\*\*|`/g, ''),
    ),
  )
  // Isolate both success and permission denial from the OS clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        async writeText(text) {
          this.copied = text
        },
      },
    })
  })
  try {
    const copy = modal.getByRole('button', { name: '전체 복사' })
    await copy.click()
    await modal.getByText('안내 전체를 복사했습니다.').waitFor()
    assert.equal(await page.evaluate(() => navigator.clipboard.copied), source)
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw new DOMException('Blocked', 'NotAllowedError')
      }
    })
    await copy.click()
    await modal.getByText(/복사가 차단됐어요/).waitFor()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      modal.getByRole('link', { name: '파일 내려받기' }).click(),
    ])
    assert.equal(download.suggestedFilename(), 'web-model-producer.md')
    assert.equal(await readFile(await download.path(), 'utf8'), source)
    await download.delete()
  } finally {
    await page.evaluate(() => {
      delete navigator.clipboard
    })
  }
  await modal.getByRole('button', { name: '닫기' }).click()
  await entry.waitFor()
  await entry.click()
  await modal.waitFor()
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await entry.waitFor()
}
