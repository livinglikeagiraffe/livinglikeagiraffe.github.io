// Browser and Pages both check the same self-contained Riraji delivery format.
// The server only receives the three data tables and one Meshopt model.
export const WEB_MODEL_LIMIT = 40 * 1024 * 1024
export const WEB_METADATA_LIMIT = 512 * 1024

const roomNames = new Map(
  Object.entries({
    supporters: '후원자의 방',
    sauna: '멘탈 사우나',
    shop: '편집샵',
    sports: '운동회',
    plaza: '행사 광장',
    rooftop: '김장 옥상',
    construction: '공사 현장',
    release: '출시 파티',
  }),
)

export const webRoomName = (id, fallback = id) => roomNames.get(id) ?? fallback

const compression = 'EXT_meshopt_compression'
const modelError =
  '모델을 읽을 수 없어요. 제작자에게 웹용 ZIP을 다시 요청해 주세요.'
const inventoryError =
  '방이나 가구 목록이 모델과 달라요. 같은 버전의 파일이 모두 담긴 ZIP을 요청해 주세요.'
const cameraError =
  '전체 보기나 방의 시점이 빠졌거나 올바르지 않아요. 제작자에게 시점을 확인해 달라고 해 주세요.'

function check(ok, message = modelError) {
  if (!ok) throw Object.assign(new Error(message), { status: 400 })
}
function validate(fn) {
  try {
    return fn()
  } catch (error) {
    if (error?.status === 400) throw error
    check(false)
  }
}

const record = (obj) =>
  obj !== null && typeof obj === 'object' && !Array.isArray(obj)
const only = (obj, keys) =>
  record(obj) && Object.keys(obj).every((k) => keys.includes(k))
const size = (n, max) => Number.isInteger(n) && n > 0 && n <= max
const index = (n, list) => Number.isInteger(n) && n >= 0 && n < list.length
const bounded = (n) => Number.isFinite(n) && Math.abs(n) <= 10000
const vector = (v, n) => Array.isArray(v) && v.length === n && v.every(bounded)

function validateCameras(cameras, numbers) {
  check(
    record(cameras) &&
      Object.hasOwn(cameras, '00_World') &&
      Object.keys(cameras).length <= 100,
    cameraError,
  )
  const seen = new Set()
  for (const [key, c] of Object.entries(cameras)) {
    const match = /^(\d{2})([A-Z]?)_[A-Za-z0-9_-]{1,64}$/.exec(key)
    check(
      match &&
        (key === '00_World' || numbers.has(match[1])) &&
        !seen.has(match[1] + match[2]),
      cameraError,
    )
    seen.add(match[1] + match[2])
    check(
      only(c, [
        'position',
        'forward',
        'up',
        'width',
        'aspect',
        'shiftX',
        'shiftY',
      ]) &&
        vector(c.position, 3) &&
        vector(c.forward, 3) &&
        vector(c.up, 3) &&
        Math.abs(Math.hypot(...c.forward) - 1) < 0.01 &&
        Math.abs(Math.hypot(...c.up) - 1) < 0.01 &&
        Math.abs(c.forward.reduce((sum, x, i) => sum + x * c.up[i], 0)) <
          0.01 &&
        bounded(c.width) &&
        c.width >= 0.01 &&
        bounded(c.aspect) &&
        c.aspect >= 0.01 &&
        c.aspect <= 100 &&
        bounded(c.shiftX) &&
        Math.abs(c.shiftX) <= 2 &&
        bounded(c.shiftY) &&
        Math.abs(c.shiftY) <= 2,
      cameraError,
    )
  }
  for (const number of numbers)
    check(
      [...seen].some((key) => key.startsWith(number)),
      cameraError,
    )
}

// The manifest is data, never a source of paths for network or filesystem I/O.
export function webInventory(metadata) {
  return validate(() => {
    check(
      only(metadata, ['manifest', 'cameras', 'items']) &&
        new TextEncoder().encode(JSON.stringify(metadata)).length <=
          WEB_METADATA_LIMIT,
      inventoryError,
    )
    const { manifest, cameras, items } = metadata
    check(
      only(manifest, ['Meshopt', 'Standard']) &&
        record(manifest.Meshopt) &&
        record(manifest.Standard) &&
        record(items),
      inventoryError,
    )
    const names = Object.keys(manifest.Meshopt)
    check(
      names.length >= 2 &&
        names.length <= 33 &&
        names.length === Object.keys(manifest.Standard).length,
      inventoryError,
    )
    const rooms = new Map()
    const numbers = new Set()
    let modelName
    for (const name of names) {
      const model = manifest.Meshopt[name]
      const standard = manifest.Standard[name]
      const fields = [
        'items',
        'primitives',
        'triangles',
        'vertices',
        'materials',
        'maps',
      ]
      check(
        [model, standard].every(
          (row) =>
            only(row, ['bytes', ...fields]) &&
            size(row.bytes, 112 * 1024 * 1024),
        ) &&
          fields.every(
            (k) =>
              Number.isInteger(model[k]) &&
              model[k] >= 0 &&
              model[k] === standard[k],
          ),
        inventoryError,
      )
      if (/^Riraji_v\d{1,8}\.glb$/i.test(name)) {
        check(
          !modelName && model.bytes <= WEB_MODEL_LIMIT,
          '전체 웹 모델이 없거나 너무 커요. 제작자에게 40MB 이내의 전체 모델 하나를 요청해 주세요.',
        )
        modelName = name
        continue
      }
      const match = /^(\d{2})_([a-zA-Z][a-zA-Z0-9-]{0,63})\.glb$/.exec(name)
      const id = match?.[2].toLowerCase()
      check(
        match &&
          match[1] !== '00' &&
          !numbers.has(match[1]) &&
          !rooms.has(id) &&
          !['constructor', 'prototype'].includes(id),
        inventoryError,
      )
      numbers.add(match[1])
      rooms.set(id, {
        id,
        name: webRoomName(id, match[2]),
        file: name,
        count: 0,
      })
    }
    check(modelName && Object.keys(items).length <= 1024, inventoryError)
    for (const [id, item] of Object.entries(items)) {
      check(
        /^[a-z0-9][a-z0-9-]{0,95}$/.test(id) &&
          !rooms.has(id) &&
          !['constructor', 'prototype'].includes(id) &&
          only(item, ['room', 'pivot', 'move', 'low', 'high', 'parts']) &&
          rooms.has(item.room) &&
          vector(item.pivot, 3) &&
          vector(item.move, 2) &&
          vector(item.low, 3) &&
          vector(item.high, 3) &&
          item.low.every((x, i) => x <= item.high[i]) &&
          size(item.parts, 100000),
        inventoryError,
      )
      rooms.get(item.room).count++
    }
    for (const { file, count } of rooms.values())
      check(count === manifest.Meshopt[file].items, inventoryError)
    for (const field of ['items', 'vertices', 'triangles', 'primitives']) {
      const sum = [...rooms.values()].reduce(
        (n, room) => n + manifest.Meshopt[room.file][field],
        0,
      )
      check(sum === manifest.Meshopt[modelName][field], inventoryError)
    }
    validateCameras(cameras, numbers)
    return { modelName, rooms }
  })
}

// Allow no URLs, arbitrary loader extensions, or metadata interpreted by the
// legacy scene loader. Reject deep nesting before any recursive scene walk.
function checkFields(doc) {
  const nodes = new Set(doc.nodes)
  const compressed = new Set([doc.buffers[1], ...doc.bufferViews])
  const inspect = (obj, depth) => {
    if (!obj || typeof obj !== 'object') return
    check(depth < 14 && (!Array.isArray(obj) || obj.length <= 10000))
    for (const key of Object.keys(obj)) {
      const value = obj[key]
      check(
        !['uri', 'url'].includes(key),
        '외부 파일을 불러오는 모델은 사용할 수 없어요. 모든 자료가 포함된 웹용 ZIP을 요청해 주세요.',
      )
      check(!['constructor', 'prototype', '__proto__'].includes(key))
      if (typeof value === 'number') check(Number.isFinite(value))
      if (key === 'extensions')
        check(
          compressed.has(obj) &&
            only(value, [compression]) &&
            record(value[compression]),
        )
      if (key === 'extras')
        check(
          nodes.has(obj) &&
            only(value, ['roomId', 'itemId', 'boundsXY', 'cellSize', 'leaf']),
        )
      inspect(value, depth + 1)
    }
  }
  inspect(doc, 0)
}

function modelData(bytes) {
  check(bytes instanceof Uint8Array && size(bytes.length, WEB_MODEL_LIMIT))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u32 = (offset) => view.getUint32(offset, true)
  const end = 20 + u32(12)
  check(
    u32(0) === 0x46546c67 &&
      u32(4) === 2 &&
      u32(8) === bytes.length &&
      u32(16) === 0x4e4f534a &&
      end % 4 === 0 &&
      end <= 1.5 * 1024 * 1024 &&
      u32(end + 4) === 0x004e4942 &&
      end + 8 + u32(end) === bytes.length,
  )
  const doc = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, end)),
  )
  const lists = [
    'nodes',
    'meshes',
    'bufferViews',
    'accessors',
    'materials',
    'images',
    'textures',
    'samplers',
    'buffers',
    'extensionsUsed',
    'extensionsRequired',
  ]
  check(
    only(doc, ['asset', 'scene', 'scenes', ...lists]) &&
      doc.asset?.version === '2.0' &&
      doc.scene === 0 &&
      Array.isArray(doc.scenes) &&
      doc.scenes.length === 1,
  )
  for (const key of lists) {
    check(Array.isArray(doc[key]) && doc[key].length <= 10000)
  }
  checkFields(doc)
  check(
    [doc.extensionsUsed, doc.extensionsRequired].every(
      (v) => v.length === 1 && v[0] === compression,
    ),
  )
  check(
    doc.buffers.length === 2 &&
      doc.buffers[0].byteLength === u32(end) &&
      only(doc.buffers[1].extensions?.[compression], ['fallback']) &&
      doc.buffers[1].extensions[compression].fallback === true &&
      size(doc.buffers[1].byteLength, 128 * 1024 * 1024),
  )
  return { doc, bin: bytes.subarray(end + 8) }
}

function within(block, limit) {
  return (
    Number.isInteger(block.byteOffset) &&
    block.byteOffset >= 0 &&
    size(block.byteLength, limit) &&
    block.byteOffset + block.byteLength <= limit
  )
}

function geometry(doc, bin, expected) {
  const {
    bufferViews,
    accessors,
    meshes,
    materials,
    images,
    textures,
    samplers,
  } = doc
  let expanded = 0,
    packed = 0
  const aligned = (n) => Math.ceil(n / 4) * 4
  for (const v of bufferViews) {
    check(
      index(v.buffer, doc.buffers) &&
        within(v, doc.buffers[v.buffer].byteLength),
    )
    const compressed = v.extensions?.[compression]
    // Riraji packs each stream once, in order with 4-byte alignment. Reject
    // overlapping views and repeated references to large compressed data.
    const block = compressed ?? v
    check(block.byteOffset === packed)
    packed += aligned(block.byteLength)
    if (v.buffer === 0) {
      check(!compressed)
      continue
    }
    check(
      compressed?.buffer === 0 &&
        within(compressed, bin.length) &&
        size(compressed.count, 8000000) &&
        compressed.count * compressed.byteStride === v.byteLength &&
        v.byteOffset === expanded,
    )
    expanded += aligned(v.byteLength)
    const header = bin[compressed.byteOffset]
    check(
      compressed.mode === 'ATTRIBUTES'
        ? [0xa0, 0xa1].includes(header) &&
            compressed.byteLength >= 33 &&
            [4, 8, 12].includes(compressed.byteStride) &&
            [undefined, 'NONE', 'EXPONENTIAL'].includes(compressed.filter)
        : [0xe0, 0xe1].includes(header) &&
            compressed.byteLength >= 17 + compressed.count / 3 &&
            compressed.mode === 'TRIANGLES' &&
            [2, 4].includes(compressed.byteStride) &&
            !compressed.filter,
    )
  }
  check(expanded === doc.buffers[1].byteLength && packed === bin.length)
  const used = new Set()
  const accessor = (ref, type, count) => {
    check(index(ref, accessors))
    const a = accessors[ref]
    check(
      index(a.bufferView, bufferViews) &&
        !used.has(a.bufferView) &&
        !a.sparse &&
        !a.byteOffset &&
        a.type === type &&
        (count === undefined || a.count === count),
    )
    used.add(a.bufferView)
    const v = bufferViews[a.bufferView]
    const c = v.extensions?.[compression]
    check(c && c.count === a.count && !v.byteStride)
    if (type === 'SCALAR') {
      check(
        c.mode === 'TRIANGLES' &&
          a.count % 3 === 0 &&
          a.componentType === (c.byteStride === 2 ? 5123 : 5125),
      )
    } else {
      const stride = type === 'VEC4' ? 4 : type === 'VEC3' ? 12 : 8
      check(
        c.mode === 'ATTRIBUTES' &&
          c.byteStride === stride &&
          a.componentType === (type === 'VEC4' ? 5121 : 5126),
      )
    }
    return a
  }

  let vertices = 0,
    triangles = 0,
    primitives = 0
  for (const mesh of meshes) {
    check(Array.isArray(mesh.primitives) && mesh.primitives.length > 0)
    for (const p of mesh.primitives) {
      const a = p.attributes
      check(
        only(a, ['POSITION', 'NORMAL', 'COLOR_0', 'TEXCOORD_0']) &&
          !p.targets &&
          (p.mode ?? 4) === 4 &&
          index(p.material, materials),
      )
      const position = accessor(a.POSITION, 'VEC3')
      check(
        vector(position.min, 3) &&
          vector(position.max, 3) &&
          position.min.every((x, i) => x <= position.max[i]),
      )
      accessor(a.NORMAL, 'VEC3', position.count)
      accessor(a.COLOR_0, 'VEC4', position.count)
      if (a.TEXCOORD_0 !== undefined)
        accessor(a.TEXCOORD_0, 'VEC2', position.count)
      vertices += position.count
      triangles += accessor(p.indices, 'SCALAR').count / 3
      primitives++
    }
  }
  check(
    used.size === accessors.length &&
      size(vertices, 4000000) &&
      size(triangles, 3000000) &&
      vertices === expected.vertices &&
      triangles === expected.triangles &&
      primitives === expected.primitives &&
      materials.length === expected.materials &&
      images.length === expected.maps,
    inventoryError,
  )
  check(
    images.length <= 32 &&
      materials.length <= 256 &&
      samplers.length <= 16 &&
      textures.length === images.length &&
      new Set(textures.map((t) => t.source)).size === images.length &&
      new Set(images.map((i) => i.bufferView)).size === images.length &&
      used.size + images.length === bufferViews.length,
  )
  let pixels = 0
  for (const image of images) {
    check(
      image.mimeType === 'image/png' && index(image.bufferView, bufferViews),
    )
    const v = bufferViews[image.bufferView]
    check(
      v.buffer === 0 && v.byteLength >= 57 && v.byteLength <= 8 * 1024 * 1024,
    )
    const png = new DataView(
      bin.buffer,
      bin.byteOffset + v.byteOffset,
      v.byteLength,
    )
    const width = png.getUint32(16),
      height = png.getUint32(20)
    check(
      png.getUint32(0) === 0x89504e47 &&
        png.getUint32(4) === 0x0d0a1a0a &&
        png.getUint32(8) === 13 &&
        png.getUint32(12) === 0x49484452 &&
        png.getUint8(24) === 8 &&
        [0, 2, 4, 6].includes(png.getUint8(25)) &&
        size(width, 4096) &&
        size(height, 4096) &&
        (pixels += width * height) <= 16 * 1024 * 1024,
    )
    // Riraji supplies static PNGs with only an image header, data and end.
    // Exclude animated frames and compressed ancillary profiles.
    let pos = 33
    while (pos < png.byteLength - 12) {
      check(png.getUint32(pos + 4) === 0x49444154)
      pos += 12 + png.getUint32(pos)
    }
    check(
      pos === png.byteLength - 12 &&
        png.getUint32(pos) === 0 &&
        png.getUint32(pos + 4) === 0x49454e44,
    )
  }
  for (const t of textures)
    check(index(t.source, images) && index(t.sampler, samplers))
  for (const m of materials) {
    for (const t of [
      m.normalTexture,
      m.emissiveTexture,
      m.occlusionTexture,
      m.pbrMetallicRoughness?.baseColorTexture,
      m.pbrMetallicRoughness?.metallicRoughnessTexture,
    ]) {
      if (t !== undefined) check(index(t.index, textures))
    }
  }
}

function validMatrix(m) {
  if (!vector(m, 16) || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1)
    return false
  const axes = [0, 4, 8].map((i) => m.slice(i, i + 3))
  return axes.every((axis, i) => {
    const scale = Math.hypot(...axis)
    const next = axes[(i + 1) % 3]
    const dot = axis.reduce((sum, x, j) => sum + x * next[j], 0)
    return (
      scale >= 0.001 &&
      scale <= 100 &&
      Math.abs(dot) < 0.001 * scale * Math.hypot(...next)
    )
  })
}

function roomTree(doc, inventory, items) {
  const { nodes, meshes } = doc
  const visited = new Set(),
    usedMeshes = new Set(),
    seenItems = new Set(),
    rooms = new Map()
  const visit = (ref, roomId, depth) => {
    check(index(ref, nodes) && !visited.has(ref) && depth < 16, inventoryError)
    visited.add(ref)
    const node = nodes[ref]
    const { extras = {}, matrix, children = [] } = node
    check(
      only(node, ['name', 'extras', 'matrix', 'children', 'mesh']) &&
        Array.isArray(children) &&
        (matrix === undefined || validMatrix(matrix)) &&
        (children.length > 0 || node.mesh !== undefined),
    )
    if (depth === 0) {
      const { roomId: id, boundsXY, cellSize } = extras
      check(
        inventory.has(id) &&
          !rooms.has(id) &&
          matrix &&
          bounded(cellSize) &&
          cellSize > 0 &&
          vector(boundsXY, 4) &&
          only(extras, ['roomId', 'boundsXY', 'cellSize']),
        inventoryError,
      )
      const [x, y, right, top] = boundsXY
      check(x < right && y < top)
      rooms.set(id, {
        id,
        name: inventory.get(id).name,
        center: [(x + right) / 2, matrix[13], -(y + top) / 2],
        boundsXY,
        matrix,
      })
      roomId = id
    } else if (extras.itemId !== undefined) {
      const id = extras.itemId
      check(
        depth === 1 &&
          matrix &&
          only(extras, ['itemId']) &&
          typeof id === 'string' &&
          Object.hasOwn(items, id) &&
          items[id].room === roomId &&
          !seenItems.has(id),
        inventoryError,
      )
      seenItems.add(id)
    } else {
      check(
        only(extras, ['leaf']) &&
          (extras.leaf === undefined ||
            ['north', 'south'].includes(extras.leaf)),
        inventoryError,
      )
    }
    if (node.mesh !== undefined) {
      check(index(node.mesh, meshes) && !usedMeshes.has(node.mesh))
      usedMeshes.add(node.mesh)
    }
    for (const child of children) visit(child, roomId, depth + 1)
  }
  check(Array.isArray(doc.scenes[0].nodes))
  for (const ref of doc.scenes[0].nodes) visit(ref, null, 0)
  check(
    visited.size === nodes.length &&
      usedMeshes.size === meshes.length &&
      seenItems.size === Object.keys(items).length &&
      rooms.size === inventory.size,
    inventoryError,
  )
  return [...rooms.values()]
}

export function validateWebPackage(metadata, bytes) {
  return validate(() => {
    const { modelName, rooms } = webInventory(metadata)
    const { manifest, cameras, items } = metadata
    const expected = manifest.Meshopt[modelName]
    check(bytes.length === expected.bytes, inventoryError)
    const { doc, bin } = modelData(bytes)
    geometry(doc, bin, expected)
    return { rooms: roomTree(doc, rooms, items), cameras, items, modelName }
  })
}
