import { createHash } from 'node:crypto'

// Only the reviewed edition can be provisioned, never an arbitrary document.
// No part of the PDF is committed to the public repository or static build.
const edition = '7c36a6271d5e0d202b151b557be4d5d59f4e6e62a2bcf75a488d961b4b99168c'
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
