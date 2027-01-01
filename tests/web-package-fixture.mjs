import { MeshoptEncoder } from 'meshoptimizer/encoder'

await MeshoptEncoder.ready

const extension = 'EXT_meshopt_compression'
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const view = {
  position: [0, 8, 8],
  forward: [0, -0.8, -0.6],
  up: [0, 0.6, -0.8],
  width: 15,
  aspect: 1,
  shiftX: 0,
  shiftY: 0,
}
const padded = (buf, fill = 0) =>
  Buffer.concat([buf, Buffer.alloc((4 - (buf.length % 4)) % 4, fill)])

// Build a tiny model from scratch. It contains no production geometry or texts.
export function webPackageFixture(ids = ['shop'], edit = () => {}, image) {
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [{}],
    images: [],
    textures: [],
    samplers: [],
    buffers: [
      { byteLength: 0 },
      { byteLength: 0, extensions: { [extension]: { fallback: true } } },
    ],
    bufferViews: [],
    accessors: [],
    extensionsRequired: [extension],
    extensionsUsed: [extension],
  }
  const chunks = []
  const add = (data, type, componentType, extra = {}) => {
    const byteStride = data.byteLength / 3
    const mode = type === 'SCALAR' ? 'TRIANGLES' : 'ATTRIBUTES'
    const encoded = MeshoptEncoder.encodeGltfBuffer(
      new Uint8Array(data.buffer),
      3,
      byteStride,
      mode,
    )
    const block = padded(encoded)
    const ref = doc.bufferViews.length
    doc.bufferViews.push({
      buffer: 1,
      byteOffset: doc.buffers[1].byteLength,
      byteLength: data.byteLength,
      extensions: {
        [extension]: {
          buffer: 0,
          byteOffset: doc.buffers[0].byteLength,
          byteLength: encoded.length,
          byteStride,
          count: 3,
          mode,
        },
      },
    })
    doc.accessors.push({
      bufferView: ref,
      count: 3,
      componentType,
      type,
      ...extra,
    })
    chunks.push(block)
    doc.buffers[0].byteLength += block.length
    doc.buffers[1].byteLength += padded(new Uint8Array(data.buffer)).length
    return ref
  }
  const cameras = { '00_World': { ...view } },
    items = {},
    files = {}
  for (const [i, id] of ids.entries()) {
    const number = String(i + 1).padStart(2, '0')
    const name = number + '_' + id[0].toUpperCase() + id.slice(1)
    cameras[name] = { ...view }
    files[name + '.glb'] = {
      items: 1,
      vertices: 3,
      primitives: 1,
      triangles: 1,
      maps: image ? 1 : 0,
      materials: 1,
    }
    const itemId = id + '-table'
    items[itemId] = {
      room: id,
      pivot: [0, 0, 0],
      move: [0, 0],
      low: [0, 0, 0],
      high: [1, 1, 1],
      parts: 1,
    }
    const x = i * 12,
      slot = doc.nodes.length
    doc.scenes[0].nodes.push(slot)
    doc.nodes.push(
      {
        name: id,
        matrix: [...identity.slice(0, 12), x, 0, 0, 1],
        extras: { roomId: id, boundsXY: [x, 0, x + 12, 12], cellSize: 12 },
        children: [slot + 1],
      },
      {
        name: itemId,
        matrix: identity.slice(),
        extras: { itemId },
        children: [slot + 2],
      },
      { mesh: i },
    )
    const attributes = {
      POSITION: add(
        new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
        'VEC3',
        5126,
        { min: [0, 0, 0], max: [1, 1, 0] },
      ),
      NORMAL: add(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 'VEC3', 5126),
      COLOR_0: add(new Uint8Array(12).fill(255), 'VEC4', 5121, {
        normalized: true,
      }),
    }
    doc.meshes.push({
      primitives: [
        {
          attributes,
          material: 0,
          indices: add(new Uint16Array([0, 1, 2]), 'SCALAR', 5123),
        },
      ],
    })
  }
  if (image) {
    doc.images.push({
      mimeType: 'image/png',
      bufferView: doc.bufferViews.length,
    })
    doc.samplers.push({})
    doc.textures.push({ source: 0, sampler: 0 })
    doc.bufferViews.push({
      buffer: 0,
      byteOffset: doc.buffers[0].byteLength,
      byteLength: image.length,
    })
    const block = padded(image)
    chunks.push(block)
    doc.buffers[0].byteLength += block.length
  }
  const bin = Buffer.concat(chunks)
  edit(doc, bin)
  const json = padded(Buffer.from(JSON.stringify(doc)), 32)
  const size = json.length + bin.length + 28
  const words = (...values) => Buffer.from(new Uint32Array(values).buffer)
  const bytes = Buffer.concat([
    words(0x46546c67, 2, size, json.length, 0x4e4f534a),
    json,
    words(bin.length, 0x004e4942),
    bin,
  ])
  files['Riraji_v42.glb'] = {
    items: ids.length,
    vertices: 3 * ids.length,
    triangles: ids.length,
    primitives: ids.length,
    maps: image ? 1 : 0,
    materials: 1,
  }
  for (const info of Object.values(files)) info.bytes = bytes.length
  const metadata = {
    manifest: { Meshopt: files, Standard: structuredClone(files) },
    items,
    cameras,
  }
  return { metadata, bytes }
}
