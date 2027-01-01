// The plate never rotates. Keep large surfaces for occlusion, then restore
// the thin details that affect which room wins a click at either scale.
function raster(raw, rooms, frame, width, height, selected, source) {
  const { eye, right, up, forward, span } = frame
  const masks = new Uint8Array(width * height)
  const depths = new Float32Array(width * height).fill(Infinity)
  const nearest = source ? new Uint32Array(width * height) : null
  // Stop pathological overdraw before multiplying a full-frame bounding
  // box by millions of coincident faces.
  let samples = 500000000
  const p = new Float64Array(9)
  for (const [room, { offset, count }] of rooms.entries()) {
    for (let i = offset * 3; i < (offset + count) * 3; i += 9) {
      if (!source && !selected[i / 9]) continue
      for (let j = 0; j < 9; j += 3) {
        const x = raw[i + j] - eye[0],
          y = raw[i + j + 1] - eye[1],
          z = raw[i + j + 2] - eye[2]
        p[j] =
          width * (0.5 + (x * right[0] + y * right[1] + z * right[2]) / span[0])
        p[j + 1] =
          height * (0.5 - (x * up[0] + y * up[1] + z * up[2]) / span[1])
        p[j + 2] = x * forward[0] + y * forward[1] + z * forward[2]
      }
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p
      const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy)
      if (Math.abs(d) < 1e-8) continue
      if (
        source &&
        (Math.abs(d) * span[0] * span[1]) / (2 * width * height) >= 0.028
      )
        selected[i / 9] = 1
      const xmin = Math.max(0, Math.floor(Math.min(ax, bx, cx)))
      const xmax = Math.min(width - 1, Math.ceil(Math.max(ax, bx, cx)))
      const ymin = Math.max(0, Math.floor(Math.min(ay, by, cy)))
      const ymax = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)))
      if (xmin > xmax || ymin > ymax) continue
      // Bound the actual scanlines, not the rectangle around a diagonal
      // face. Thin wires and stair rails can have very large bounding boxes.
      samples -= ymax - ymin + 1
      for (let y = ymin; y <= ymax; y++) {
        const line = y + 0.5
        let left = Infinity,
          rightEdge = -Infinity
        for (let a = 0; a < 9; a += 3) {
          const b = (a + 3) % 9
          const y0 = p[a + 1],
            y1 = p[b + 1]
          if (y0 === y1 || line < Math.min(y0, y1) || line > Math.max(y0, y1))
            continue
          const point = p[a] + ((line - y0) / (y1 - y0)) * (p[b] - p[a])
          left = Math.min(left, point)
          rightEdge = Math.max(rightEdge, point)
        }
        const first = Math.max(xmin, Math.floor(left) - 1),
          last = Math.min(xmax, Math.ceil(rightEdge))
        if (first > last) continue
        samples -= last - first + 1
        if (samples < 0) throw Error('선택 메시가 지나치게 많이 겹칩니다.')
        for (let x = first; x <= last; x++) {
          const a =
            ((by - cy) * (x + 0.5 - cx) + (cx - bx) * (y + 0.5 - cy)) / d
          const b =
            ((cy - ay) * (x + 0.5 - cx) + (ax - cx) * (y + 0.5 - cy)) / d
          if (a < 0 || b < 0 || a + b > 1) continue
          const depth = Math.fround(a * az + b * bz + (1 - a - b) * cz),
            at = y * width + x
          if (depth > 0 && depth < depths[at]) {
            masks[at] = room + 1
            depths[at] = depth
            if (source) nearest[at] = i / 9
          }
        }
      }
    }
  }
  return { width, height, masks, nearest }
}

function cull(raw, rooms, frame) {
  const selected = new Uint8Array(raw.length / 9)
  const references = [1, 2].map((scale) =>
    raster(
      raw,
      rooms,
      frame,
      Math.ceil(frame.width / scale),
      Math.ceil(frame.height / scale),
      selected,
      true,
    ),
  )
  const areas = rooms.map(() => 0)
  for (const room of references[0].masks) if (room) areas[room - 1]++
  if (areas.some((n) => !n))
    throw Error('전체 카메라에서 선택할 수 없는 방이 있습니다.')
  for (let pass = 0; pass < 5; pass++) {
    let changes = 0
    for (const { width, height, masks, nearest } of references) {
      const candidate = raster(
        raw,
        rooms,
        frame,
        width,
        height,
        selected,
        false,
      )
      for (let i = 0; i < masks.length; i++) {
        if (masks[i] && candidate.masks[i] !== masks[i]) {
          selected[nearest[i]] = 1
          changes++
        }
      }
    }
    if (changes === 0) return { selected, areas }
    // Pathological overlapping details: prefer preserving every visible
    // surface to emitting a small but misaligned mesh.
    if (pass === 3)
      for (const ref of references)
        for (let i = 0; i < ref.masks.length; i++)
          if (ref.masks[i]) selected[ref.nearest[i]] = 1
  }
  throw Error('방의 선택 영역을 원본과 일치시킬 수 없습니다.')
}

export function pickProxy(bytes, rows, items, frame) {
  const raw = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
  let used = 0
  for (const { offset, count } of rows) {
    if (
      offset !== used ||
      !Number.isSafeInteger(count) ||
      count <= 0 ||
      count % 3
    )
      throw Error('선택 메시의 방 범위가 잘못되었습니다.')
    used += count
  }
  if (
    used * 12 !== bytes.length ||
    !raw.every((x) => Number.isFinite(x) && Math.abs(x) <= 10000)
  )
    throw Error('선택 메시의 좌표가 올바르지 않습니다.')

  const { selected, areas } = cull(raw, rows, frame)
  const doc = {
    asset: { version: '2.0', extras: { checksum: '0'.repeat(64), items } },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  }
  const blocks = []
  let length = 0
  function send(values, target) {
    const view = doc.bufferViews.length,
      byteLength = values.byteLength
    doc.bufferViews.push({ buffer: 0, byteOffset: length, byteLength, target })
    const pad = (4 - (byteLength % 4)) % 4
    blocks.push(Buffer.from(values.buffer), Buffer.alloc(pad))
    length += byteLength + pad
    return view
  }
  let triangles = 0
  for (const { id, label, position, offset, count } of rows) {
    const n = doc.nodes.length,
      i = doc.meshes.length
    doc.nodes.push(
      {
        name: id,
        translation: position,
        extras: { roomId: id, label },
        children: [n + 1],
      },
      { name: id + '-geometry', mesh: i },
    )
    doc.scenes[0].nodes.push(n)
    const seen = new Map(),
      vertices = [],
      indices = []
    const min = [Infinity, Infinity, Infinity],
      max = [-Infinity, -Infinity, -Infinity]
    for (let j = offset; j < offset + count; j++) {
      if (!selected[Math.floor(j / 3)]) continue
      const key = bytes.toString('hex', 12 * j, 12 * j + 12)
      if (!seen.has(key)) {
        seen.set(key, seen.size)
        for (let k = 0; k < 3; k++) {
          const v = Math.fround(raw[j * 3 + k] - position[k])
          min[k] = Math.min(min[k], v)
          max[k] = Math.max(max[k], v)
          vertices.push(v)
        }
      }
      indices.push(seen.get(key))
    }
    const a = doc.accessors.length
    const Index = seen.size <= 65535 ? Uint16Array : Uint32Array
    doc.meshes.push({
      primitives: [{ attributes: { POSITION: a }, indices: a + 1 }],
    })
    doc.accessors.push(
      {
        bufferView: send(new Float32Array(vertices), 34962),
        componentType: 5126,
        type: 'VEC3',
        count: seen.size,
        min,
        max,
      },
      {
        bufferView: send(new Index(indices), 34963),
        componentType: Index === Uint16Array ? 5123 : 5125,
        type: 'SCALAR',
        count: indices.length,
      },
    )
    triangles += indices.length / 3
  }
  doc.buffers.push({ byteLength: length })
  const json = Buffer.from(JSON.stringify(doc)),
    n = Math.ceil(json.length / 4) * 4
  const header = Buffer.alloc(n + 28, 32)
  header.write('glTF')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(header.length + length, 8)
  header.writeUInt32LE(n, 12)
  header.write('JSON', 16)
  json.copy(header, 20)
  header.writeUInt32LE(length, 20 + n)
  header.writeUInt32LE(0x004e4942, 24 + n)
  return {
    base: Buffer.concat([header, ...blocks]),
    triangles,
    sourceTriangles: raw.length / 9,
    areas,
  }
}
