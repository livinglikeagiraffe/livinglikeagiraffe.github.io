import { Buffer } from 'node:buffer'
import { roomLayer } from '../shared/room-layers.mjs'

export function layerName(url) {
  const room = url.searchParams.get('room')
  if (room !== null) return /^[a-z0-9][a-z0-9-]{0,63}$/.test(room) ? room : ''
  return url.searchParams.has('base') ? null : undefined
}

export async function layerResponse(file, room) {
  if (room === undefined || !file.ok) return file
  const bytes = roomLayer(Buffer.from(await file.arrayBuffer()), room)
  if (!bytes) return new Response(null, { status: 404 })
  return new Response(bytes, {
    headers: {
      'Content-Type': room === null ? 'model/gltf-binary' : 'image/webp',
      'Cache-Control': file.headers.get('Cache-Control') || 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
