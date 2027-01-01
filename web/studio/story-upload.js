import { withSession } from '../ui.js'

// Decode only browser-supported photographs, with the camera's orientation.
// Re-encoding pixels prevents sharing the file name or EXIF location.
async function jpeg(file) {
  if (
    !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
    !file.size
  )
    throw Error('JPG, PNG 또는 WebP 사진 한 장을 선택하세요.')
  if (file.size > 32 * 1024 * 1024)
    throw Error('사진 한 장은 32MB 이하로 준비하세요.')
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
  }).catch(() => {
    throw Error(
      '사진을 열 수 없습니다. 다른 JPG, PNG 또는 WebP 파일을 선택하세요.',
    )
  })
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    context.fillStyle = 'white'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.9, 0.8, 0.7]) {
      const blob = await new Promise((done) =>
        canvas.toBlob(done, 'image/jpeg', quality),
      )
      if (blob?.size && blob.size <= 5 * 1024 * 1024) return blob
    }
    throw Error('사진을 줄이지 못했습니다. 크기가 더 작은 사진을 선택하세요.')
  } finally {
    bitmap.close()
  }
}

export async function uploadStoryPhoto(file) {
  return storeStoryJpeg(await jpeg(file))
}

export async function storeStoryJpeg(body) {
  const path = 'admin/story-photos'
  const response = await withSession(path, 'POST', () =>
    fetch('/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body,
    }),
  )
  if (!response.ok) {
    const message = (await response.json().catch(() => null))?.error
    throw Error(
      message ||
        (response.status === 401
          ? '다시 로그인한 뒤 사진을 올리세요.'
          : '사진을 저장하지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.'),
    )
  }
  return response.json()
}
