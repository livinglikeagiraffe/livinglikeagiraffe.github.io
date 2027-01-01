import { randomUUID } from 'node:crypto'

export const photoLimit = 5 * 1024 * 1024
export const pictureId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/
export function photoIds({ pages }) {
  const ids = new Set()
  for (const { article } of pages ?? []) {
    if (!article) continue
    for (const p of [
      article.cover,
      article.poster,
      ...(article.intro ?? []),
      ...(article.gallery ?? []),
      ...(article.record?.events ?? []).flatMap((event) => event.photos),
    ])
      if (p?.id) ids.add(p.id)
  }
  return ids
}

// Studio sends a freshly encoded JPEG, with no EXIF/GPS or original filename.
// Check the frame and scan boundaries before storing bytes as an opaque image.
export function inspectPhoto(bytes) {
  const invalid = () => {
    throw Object.assign(
      Error(
        '사진을 읽을 수 없습니다. 4096픽셀 이하의 다른 사진을 선택해 주세요.',
      ),
      { status: 422 },
    )
  }
  if (
    !bytes ||
    bytes.length > photoLimit ||
    bytes[0] !== 255 ||
    bytes[1] !== 216
  )
    invalid()
  let at = 2,
    frame,
    scan = false
  while (at < bytes.length) {
    if (bytes[at++] !== 255) invalid()
    while (bytes[at] === 255) at++
    const marker = bytes[at++]
    if (marker === 217 && scan && at === bytes.length)
      return { id: randomUUID(), ...frame }
    if (![192, 193, 194, 196, 218, 219, 221, 224, 226, 238].includes(marker))
      invalid()
    const n = bytes[at] * 256 + bytes[at + 1]
    if (!(n >= 2 && at + n <= bytes.length)) invalid()
    if ([192, 193, 194].includes(marker)) {
      if (frame || n < 11 || bytes[at + 2] !== 8 || n !== 8 + 3 * bytes[at + 7])
        invalid()
      const height = bytes[at + 3] * 256 + bytes[at + 4],
        width = bytes[at + 5] * 256 + bytes[at + 6]
      if (!width || !height || width > 4096 || height > 4096) invalid()
      frame = { width, height }
    }
    at += n
    if (marker !== 218) continue
    if (!frame || n < 8 || (bytes[at] === 255 && bytes[at + 1] === 217))
      invalid()
    scan = true
    while (at < bytes.length) {
      if (bytes[at] !== 255) at++
      else if (
        bytes[at + 1] === 0 ||
        (bytes[at + 1] >= 208 && bytes[at + 1] <= 215)
      )
        at += 2
      else break
    }
  }
  invalid()
}
