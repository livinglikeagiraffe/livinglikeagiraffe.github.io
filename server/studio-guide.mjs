import { createHash } from 'node:crypto'

// Only the reviewed edition can be provisioned, never an arbitrary document.
// No part of the PDF is committed to the public repository or static build.
const edition = '329dc60bbff258a5430f01cc97c45ee57a76789ee6b7d58b0ec16fe78d7df3a3'
export const guideKey = 'studio-guides/' + edition + '.pdf'
export const guideLimit = 8 * 1024 * 1024
export const guideHeaders = {
  'Cache-Control': 'private, no-store',
  'Content-Type': 'application/pdf',
  'Content-Disposition':
    'inline; filename="studio-guide.pdf"; filename*=UTF-8\'\'' +
    encodeURIComponent('리라지-스튜디오-사용-가이드.pdf'),
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, noarchive',
}

export function isGuide(bytes) {
  return (
    bytes?.length > 0 &&
    bytes.length <= guideLimit &&
    createHash('sha256').update(bytes).digest('hex') === edition
  )
}
