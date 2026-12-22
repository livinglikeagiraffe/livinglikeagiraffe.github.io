// Keep the reviewed GLB self-contained. Standard viewers ignore the tail
// of buffer zero. Public clients receive a complete, shorter GLB and fetch
// just the active room's WebP by its immutable revision and room ID.
import { Buffer } from 'node:buffer'

function unpack(bytes) {
  const end = 20 + bytes.readUInt32LE(12)
  const doc = JSON.parse(bytes.toString('utf8', 20, end))
  return { doc, bin: bytes.subarray(end + 8) }
}

function pack(doc, bin) {
  doc.buffers[0].byteLength = bin.length
  const json = Buffer.from(JSON.stringify(doc))
  const size = (json.length + 3) & ~3
  const header = Buffer.alloc(28 + size, 32)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length + bin.length, 8)
  header.writeUInt32LE(size, 12)
  header.write('JSON', 16)
  json.copy(header, 20)
  header.writeUInt32LE(bin.length, 20 + size)
  header.writeUInt32LE(0x004e4942, 24 + size)
  return Buffer.concat([header, bin])
}

export function withRoomLayers(bytes, layers) {
  if (!layers.length) return bytes
  const { doc, bin } = unpack(bytes)
  doc.asset.extras = { ...doc.asset.extras, roomLayerStart: bin.length }
  const chunks = [bin]
  let offset = bin.length
  for (const { id, frame, image } of layers) {
    const room = doc.nodes.find((n) => n.extras?.roomId === id)
    const length = image.length
    room.extras.roomLight = { frame, offset, length }
    const padding = (4 - (length % 4)) % 4
    chunks.push(image, Buffer.alloc(padding))
    offset += length + padding
  }
  return pack(doc, Buffer.concat(chunks))
}

export function roomLayer(bytes, id) {
  const { doc, bin } = unpack(bytes)
  const start = doc.asset.extras?.roomLayerStart
  if (start == null) return id == null ? bytes : null
  if (
    !Number.isSafeInteger(start) ||
    start <= 0 ||
    start > bin.length ||
    start % 4
  )
    return null
  if (id == null) {
    delete doc.asset.extras.roomLayerStart
    for (const node of doc.nodes) {
      const light = node.extras?.roomLight
      if (light) node.extras.roomLight = { frame: light.frame }
    }
    return pack(doc, bin.subarray(0, start))
  }
  const light = doc.nodes.find((n) => n.extras?.roomId === id)?.extras.roomLight
  if (!light) return null
  const { offset, length } = light
  if (
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < start ||
    length < 12 ||
    offset + length > bin.length
  )
    return null
  const image = bin.subarray(offset, offset + length)
  return image.toString('ascii', 0, 4) === 'RIFF' &&
    image.toString('ascii', 8, 12) === 'WEBP'
    ? image
    : null
}
