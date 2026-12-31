// Closed schema for the orthographic visitor GLB produced by blend-zip.
// Workers inspect the original view, without copying the GLB or decoding pixels.
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'

export const bakedLimit = 16 * 1024 * 1024
const tileSize = 512,
  gutter = 2,
  padding = 320
function check(ok) {
  if (!ok)
    throw Object.assign(
      Error(
        '구운 모델이 손상되었거나 지원하지 않는 형식입니다. 제작 파일을 다시 확인하세요.',
      ),
      { status: 422 },
    )
}

const count = (n, maximum) => Number.isInteger(n) && n > 0 && n <= maximum
const array = (a, n) => Array.isArray(a) && a.length === n
const only = (o, keys) =>
  o !== null &&
  typeof o === 'object' &&
  !Array.isArray(o) &&
  Object.keys(o).every((k) => keys.includes(k))
const vector = (v, n = 3) =>
  array(v, n) && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 10000)
const id = (s, max) =>
  typeof s === 'string' &&
  s.length <= max &&
  /^[a-z0-9][a-z0-9-]*$/.test(s) &&
  !['constructor', 'prototype'].includes(s)
const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]

export function checkBakedScene(rooms, items, frame) {
  check(
    Array.isArray(rooms) &&
      count(rooms.length, 32) &&
      Array.isArray(items) &&
      items.length <= 1024,
  )
  const ids = new Set()
  for (const room of rooms) {
    check(
      only(room, ['id', 'label', 'position']) &&
        id(room.id, 64) &&
        !ids.has(room.id) &&
        vector(room.position),
    )
    if (room.label !== undefined)
      check(
        typeof room.label === 'string' &&
          count(room.label.trim().length, 100) &&
          room.label.length <= 100 &&
          !/[\u0000-\u001f\u007f]/.test(room.label),
      )
    ids.add(room.id)
  }
  const seen = new Set()
  for (const item of items) {
    check(
      only(item, ['id', 'room', 'position']) &&
        id(item.id, 96) &&
        !ids.has(item.id) &&
        !seen.has(item.id) &&
        ids.has(item.room) &&
        vector(item.position),
    )
    seen.add(item.id)
  }
  check(
    only(frame, ['eye', 'right', 'up', 'forward', 'span', 'width', 'height']),
  )
  const { eye, right, up, forward, span, width, height } = frame
  check(
    vector(eye) &&
      eye[1] > 0 &&
      vector(span, 2) &&
      span.every((x) => x >= 0.01) &&
      count(width, 16384) &&
      count(height, 16384) &&
      width * height <= 24000000 &&
      Math.abs(span[0] * height - span[1] * width) <= Math.max(...span),
  )
  const axes = [right, up, forward]
  for (const v of axes) check(vector(v) && Math.abs(dot(v, v) - 1) < 0.001)
  check(
    forward[1] < -0.2 && forward[1] > -0.98 && Math.abs(dot(right, up)) < 0.001,
  )
  // In glTF the camera looks down -Z. The right and up axes fix its roll.
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3,
      k = (i + 2) % 3
    check(Math.abs(right[j] * up[k] - right[k] * up[j] + forward[i]) < 0.001)
  }
}

// The checksum covers the full file except the fixed-length hex field itself.
// Structure, dimensions and references are checked independently.
export function bakedChecksum(bytes) {
  const field = '"checksum":"'
  const at = bytes.indexOf(field, 20)
  check(at >= 20 && at + field.length + 64 <= 20 + bytes.readUInt32LE(12))
  const start = at + field.length
  const hex = createHash('sha256')
    .update(bytes.subarray(0, start))
    .update(bytes.subarray(start + 64))
    .digest('hex')
  return { start, hex }
}

function webp(bytes, width, height) {
  const n = bytes.length
  check(
    n >= 26 &&
      bytes.readUInt32LE(0) === 0x46464952 &&
      bytes.readUInt32LE(4) === n - 8 &&
      bytes.readUInt32LE(8) === 0x50424557,
  )
  // Only one static picture. Reject animations, metadata, trailing chunks,
  // mismatched canvas and image sizes, even for a newly checksummed package.
  let pos = 12,
    alpha = false,
    image = false
  while (pos < n) {
    const type = bytes.readUInt32LE(pos),
      size = bytes.readUInt32LE(pos + 4)
    const p = pos + 8
    check(!image && size > 0 && p + size <= n)
    if (type === 0x58385056) {
      // VP8X
      check(
        pos === 12 &&
          size === 10 &&
          bytes.readUInt32LE(p) === 16 &&
          bytes.readUIntLE(p + 4, 3) === width - 1 &&
          bytes.readUIntLE(p + 7, 3) === height - 1,
      )
    } else if (type === 0x48504c41) {
      // ALPH
      check(pos === 30 && size >= 2)
      alpha = true
    } else if (type === 0x4c385056) {
      // VP8L
      const packed = bytes.readUInt32LE(p + 1)
      check(
        pos === 12 &&
          size > 5 &&
          bytes[p] === 0x2f &&
          packed >>> 29 === 0 &&
          (packed & 16383) === width - 1 &&
          ((packed >>> 14) & 16383) === height - 1,
      )
      image = true
    } else {
      // VP8
      check(
        type === 0x20385056 &&
          (pos === 12 || alpha) &&
          size > 10 &&
          !(bytes[p] & 1) &&
          bytes.readUIntLE(p + 3, 3) === 0x2a019d &&
          bytes.readUInt16LE(p + 6) === width &&
          bytes.readUInt16LE(p + 8) === height,
      )
      image = true
    }
    pos = p + size + (size % 2)
  }
  check(image && pos === n)
}

function tiles(bin, extras, plate, frame) {
  const { width, height } = frame
  const { preview } = plate
  check(
    plate.size === tileSize &&
      plate.gutter === gutter &&
      plate.padding === padding &&
      typeof preview === 'string' &&
      preview.length <= 3 * 1024 * 1024,
  )
  const image = Buffer.from(preview, 'base64')
  check(image.toString('base64') === preview)
  const ratio = Math.min(1, 1280 / Math.max(width, height))
  webp(
    image,
    Math.round(width * ratio) + 2 * padding,
    Math.round(height * ratio) + 2 * padding,
  )
  const columns = Math.ceil(width / tileSize)
  check(array(extras.tiles, columns * Math.ceil(height / tileSize)))
  let end = extras.roomLayerStart
  for (const [i, tile] of extras.tiles.entries()) {
    check(
      only(tile, ['offset', 'length']) &&
        tile.offset === end &&
        count(tile.length, bin.length - end),
    )
    const x = (i % columns) * tileSize,
      y = Math.floor(i / columns) * tileSize
    const extent = (p, n) =>
      Math.min(n, p + tileSize + gutter) - Math.max(0, p - gutter)
    webp(
      bin.subarray(end, end + tile.length),
      extent(x, width),
      extent(y, height),
    )
    end += Math.ceil(tile.length / 4) * 4
  }
  check(end === bin.length)
}

function inspectGeometry(doc, bin, n) {
  check(
    array(doc.meshes, n) &&
      array(doc.accessors, 2 * n) &&
      array(doc.bufferViews, 2 * n),
  )
  let next = 0,
    triangles = 0
  const data = new DataView(bin.buffer, bin.byteOffset, bin.length)
  function stream(ref, position) {
    const a = doc.accessors[ref],
      v = doc.bufferViews[ref]
    const fields = ['bufferView', 'type', 'componentType', 'count']
    check(
      only(a, position ? [...fields, 'min', 'max'] : fields) &&
        a.bufferView === ref &&
        count(a.count, 6000000) &&
        a.count >= 3 &&
        only(v, ['buffer', 'target', 'byteOffset', 'byteLength']) &&
        v.buffer === 0 &&
        v.byteOffset === next,
    )
    if (position) {
      check(
        a.type === 'VEC3' &&
          a.componentType === 5126 &&
          v.target === 34962 &&
          vector(a.min) &&
          vector(a.max),
      )
    } else {
      check(
        a.type === 'SCALAR' &&
          [5123, 5125].includes(a.componentType) &&
          v.target === 34963 &&
          a.count % 3 === 0,
      )
    }
    const stride = position ? 12 : a.componentType === 5123 ? 2 : 4
    check(
      v.byteLength === a.count * stride && next + v.byteLength <= bin.length,
    )
    next += Math.ceil(v.byteLength / 4) * 4
    return { a, at: v.byteOffset, stride }
  }
  for (let i = 0; i < n; i++) {
    const mesh = doc.meshes[i]
    check(only(mesh, ['primitives']) && array(mesh.primitives, 1))
    const p = mesh.primitives[0]
    check(
      only(p, ['attributes', 'indices']) &&
        only(p.attributes, ['POSITION']) &&
        p.attributes.POSITION === 2 * i &&
        p.indices === 2 * i + 1,
    )
    const positions = stream(2 * i, true),
      indices = stream(2 * i + 1, false)
    triangles += indices.a.count / 3
    check(triangles <= 2000000)
    const { a, at } = positions
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity]
    for (let j = 0; j < a.count * 3; j++) {
      const x = data.getFloat32(at + j * 4, true)
      const axis = j % 3
      lo[axis] = Math.min(lo[axis], x)
      hi[axis] = Math.max(hi[axis], x)
    }
    check(lo.every((x, k) => x === a.min[k] && hi[k] === a.max[k]))
    // The writer indexes vertices in order of first use. No out-of-range,
    // unreferenced or primitive restart indices are allowed.
    check(indices.stride === 4 || a.count <= 65535)
    let used = 0
    for (let j = 0; j < indices.a.count; j++) {
      const offset = indices.at + j * indices.stride
      const ref =
        indices.stride === 2
          ? data.getUint16(offset, true)
          : data.getUint32(offset, true)
      check(ref <= used)
      if (ref === used) used++
    }
    check(used === a.count)
  }
  check(next === doc.asset.extras.roomLayerStart)
}

function inspect(bytes, includeRanges) {
  check(
    bytes instanceof Uint8Array &&
      bytes.length >= 32 &&
      bytes.length <= bakedLimit,
  )
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const end = 20 + buffer.readUInt32LE(12)
  check(
    buffer.readUInt32LE(0) === 0x46546c67 &&
      buffer.readUInt32LE(4) === 2 &&
      buffer.readUInt32LE(8) === buffer.length &&
      buffer.readUInt32LE(16) === 0x4e4f534a &&
      end % 4 === 0 &&
      end <= 4 * 1024 * 1024 &&
      end + 8 < buffer.length &&
      buffer.readUInt32LE(end + 4) === 0x004e4942 &&
      end + 8 + buffer.readUInt32LE(end) === buffer.length,
  )
  // Keep object allocation bounded on Workers. Only the base64 preview
  // may account for a large header. Reject oversized JSON before parsing.
  if (end > 512 * 1024) {
    const key = '"preview":"'
    const header = buffer.subarray(20, end)
    const preview = header.indexOf(key)
    check(preview >= 0)
    const tail = header.indexOf('"', preview + key.length)
    check(tail >= 0 && header.length - (tail - preview) <= 512 * 1024)
    check(
      /^[A-Za-z0-9+/=]+$/.test(
        header.toString('latin1', preview + key.length, tail),
      ),
    )
  }
  const doc = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(20, end)),
  )
  const bin = buffer.subarray(end + 8)
  check(
    only(doc, [
      'asset',
      'scene',
      'scenes',
      'nodes',
      'meshes',
      'accessors',
      'bufferViews',
      'buffers',
    ]) &&
      only(doc.asset, ['version', 'extras']) &&
      doc.asset.version === '2.0' &&
      array(doc.buffers, 1) &&
      only(doc.buffers[0], ['byteLength']) &&
      doc.buffers[0].byteLength === bin.length &&
      doc.scene === 0 &&
      array(doc.scenes, 1) &&
      only(doc.scenes[0], ['nodes']),
  )
  const extras = doc.asset.extras
  check(
    only(extras, ['items', 'roomLayerStart', 'tiles', 'checksum']) &&
      extras.checksum === bakedChecksum(buffer).hex,
  )
  const roots = doc.scenes[0].nodes
  check(
    Array.isArray(roots) &&
      count(roots.length, 32) &&
      array(doc.nodes, 2 * roots.length),
  )
  const rooms = roots.map((ref, i) => {
    check(ref === i * 2)
    const root = doc.nodes[ref],
      child = doc.nodes[ref + 1]
    check(
      only(root, ['name', 'extras', 'translation', 'children']) &&
        array(root.children, 1) &&
        root.children[0] === ref + 1 &&
        only(
          root.extras,
          i ? ['roomId', 'label'] : ['roomId', 'label', 'plate'],
        ) &&
        only(child, ['name', 'mesh']) &&
        child.mesh === i,
    )
    const { roomId: id, label } = root.extras
    check(
      typeof id === 'string' &&
        root.name === id &&
        child.name === id + '-geometry',
    )
    return {
      id,
      position: root.translation,
      ...(label === undefined ? {} : { label }),
    }
  })
  const plate = doc.nodes[0].extras.plate
  check(
    only(plate, [
      'eye',
      'right',
      'up',
      'forward',
      'span',
      'width',
      'height',
      'size',
      'gutter',
      'preview',
      'padding',
    ]),
  )
  const { eye, right, up, forward, span, width, height } = plate
  const frame = { eye, right, up, forward, span, width, height }
  const { items } = extras
  checkBakedScene(rooms, items, frame)
  inspectGeometry(doc, bin, rooms.length)
  tiles(bin, extras, plate, frame)
  const result = { rooms, items, frame }
  if (includeRanges)
    result.ranges = extras.tiles.map(({ offset, length }) => ({
      offset: end + 8 + offset,
      length,
    }))
  return result
}

export function inspectBakedPackage(bytes, { includeRanges = false } = {}) {
  try {
    return inspect(bytes, includeRanges)
  } catch (error) {
    if (error?.status === 422) throw error
    check(false)
  }
}
