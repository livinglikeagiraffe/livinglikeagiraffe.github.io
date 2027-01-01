// One-time Studio migration. Only the reviewed bundle can be loaded, only
// into an empty collection. JPEGs stay private until normal story publication.
import { storeStoryJpeg } from './story-upload.js'

export async function readLaunchStories(file, rooms, report) {
  if (file.size > 12 * 1024 * 1024) throw Error('파일 크기를 확인하세요.')
  const bytes = await file.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hex = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join(
    '',
  )
  if (
    hex !== '9294f4f2f5c829426aa56b95c2e33a25eb0fb547a35834c46ad8a347baead906'
  )
    throw Error('확인한 리뉴얼 자료와 다른 파일입니다.')
  const { pages, roomTours, photos } = JSON.parse(
    new TextDecoder().decode(bytes),
  )
  const ids = new Set(rooms.map((r) => r.id))
  const cards = []
  for (const card of roomTours) {
    if (card.room === 'shop' && !ids.has('shop')) card.room = 'vintage'
    // The original editing scene predates the ZIP-only release room.
    if (card.room === 'release' && !ids.has(card.room)) continue
    if (!ids.has(card.room))
      throw Error('원본 장면의 공간 연결을 확인하세요. ' + card.room)
    cards.push(card)
  }
  const uploaded = new Map()
  const entries = Object.entries(photos)
  for (const [id, encoded] of entries) {
    report(
      '비공개 사진 저장 중 · ' + (uploaded.size + 1) + ' / ' + entries.length,
    )
    const photo = await storeStoryJpeg(
      Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
    )
    uploaded.set(id, photo)
  }
  const mapped = JSON.parse(
    JSON.stringify(pages),
    (_, v) => uploaded.get(v?.id) ?? v,
  )
  return { pages: mapped, cards }
}
