import {
  validateWebPackage,
  webInventory,
  WEB_METADATA_LIMIT,
} from '../../shared/web-package.mjs'

const MiB = 1024 * 1024
const invalid =
  'ZIP이 손상되었거나 지원하지 않는 형식이에요. 원본 ZIP을 다시 받아 주세요.'
const missing =
  '필수 파일이 없거나 크기가 맞지 않아요. 제작자에게 원본 파일 하나를 압축한 ZIP 또는 웹용 ZIP 전체를 요청하세요.'
const decoder = new TextDecoder('utf-8', { fatal: true })
function check(ok, message = invalid) {
  if (!ok) throw Object.assign(new Error(message), { status: 400 })
}
async function read(file, offset, length) {
  check(offset >= 0 && length >= 0 && offset + length <= file.size)
  const data = await file.slice(offset, offset + length).arrayBuffer()
  const view = new DataView(data)
  return {
    u16: (i) => view.getUint16(i, true),
    u32: (i) => view.getUint32(i, true),
    name: (i, len) => decoder.decode(new Uint8Array(data, i, len)),
  }
}

// Classic ZIP only. Index slices of the File without reading the archive into
// memory. Neither archive paths nor the bundled README / scripts are opened.
async function indexZip(file, signal) {
  check(file.size >= 22)
  check(
    file.size <= 160 * MiB,
    'ZIP이 너무 커요. 원본 ZIP은 96MB, 웹용 ZIP은 160MB까지 올릴 수 있어요.',
  )
  const tailStart = Math.max(0, file.size - 65557)
  const tail = await read(file, tailStart, file.size - tailStart)
  let end = file.size - tailStart - 22
  while (
    end >= 0 &&
    (tail.u32(end) !== 0x06054b50 ||
      end + 22 + tail.u16(end + 20) !== file.size - tailStart)
  )
    end--
  check(end >= 0 && tail.u32(end + 4) === 0)
  const count = tail.u16(end + 10),
    length = tail.u32(end + 12),
    start = tail.u32(end + 16)
  check(
    count > 0 &&
      count <= 96 &&
      count === tail.u16(end + 8) &&
      length <= 256 * 1024 &&
      start + length === tailStart + end,
  )
  const central = await read(file, start, length)
  const names = new Set(),
    entries = []
  let pos = 0,
    total = 0
  for (let i = 0; i < count; i++) {
    check(central.u32(pos) === 0x02014b50 && central.u16(pos + 34) === 0)
    const flags = central.u16(pos + 8),
      method = central.u16(pos + 10)
    check(
      !(flags & ~0x080e) && [0, 8].includes(method),
      '잠금이 없고 일반 방식으로 압축한 ZIP을 사용해 주세요.',
    )
    const nameLength = central.u16(pos + 28),
      mode = central.u32(pos + 38) >>> 28
    check(nameLength > 0 && nameLength <= 512 && [0, 4, 8].includes(mode))
    const name = central.name(pos + 46, nameLength)
    const key = name.replace(/\/$/, '').normalize('NFC').toLowerCase()
    check(
      !/[\\:%\x00-\x1f\x7f]/.test(key) &&
        key.split('/').every((part) => part && !/[. ]$/.test(part)) &&
        !names.has(key),
      'ZIP 안에 중복되거나 안전하지 않은 파일 이름이 있어요. 제작자에게 새 ZIP을 요청해 주세요.',
    )
    names.add(key)
    const size = central.u32(pos + 24),
      compressed = central.u32(pos + 20)
    total += size
    if (/\.blend$/i.test(name)) {
      check(
        count === 1 && !name.includes('/') && !name.startsWith('.'),
        '원본 파일 하나만 폴더 없이 바로 압축한 ZIP을 요청하세요.',
      )
      check(
        central.u16(pos + 6) < 45,
        'ZIP64 대신 일반 ZIP으로 다시 압축해 주세요.',
      )
      check(
        file.size <= 96 * MiB && size > 0 && size <= 512 * MiB,
        '원본 ZIP은 96MB까지, 압축을 푼 원본은 512MB까지 올릴 수 있어요.',
      )
    } else {
      check(
        size <= 112 * MiB && total <= 320 * MiB,
        '압축을 풀면 용량이 너무 커요. 제작자에게 웹용으로 줄인 ZIP을 요청해 주세요.',
      )
    }
    check(
      (method !== 0 || size === compressed) &&
        (!name.endsWith('/') || size === 0),
    )
    entries.push({
      name,
      flags,
      method,
      size,
      compressed,
      crc: central.u32(pos + 16),
      offset: central.u32(pos + 42),
    })
    pos += 46 + nameLength + central.u16(pos + 30) + central.u16(pos + 32)
  }
  check(pos === length)
  entries.sort((a, b) => a.offset - b.offset)
  check(entries[0].offset === 0)
  for (const [i, entry] of entries.entries()) {
    signal?.throwIfAborted()
    const { offset, name, flags, method, size, compressed, crc } = entry
    const local = await read(file, offset, 30)
    check(
      local.u32(0) === 0x04034b50 &&
        local.u16(6) === flags &&
        local.u16(8) === method,
    )
    const n = local.u16(26)
    check(n <= 512 && (await read(file, offset + 30, n)).name(0, n) === name)
    entry.data = offset + 30 + n + local.u16(28)
    const after = entry.data + compressed
    const gap = (entries[i + 1]?.offset ?? start) - after
    if (flags & 8) {
      check(gap === 12 || gap === 16)
      const descriptor = await read(file, after, gap)
      check(
        (gap === 12 || descriptor.u32(0) === 0x08074b50) &&
          descriptor.u32(gap - 12) === crc &&
          descriptor.u32(gap - 8) === compressed &&
          descriptor.u32(gap - 4) === size,
      )
    } else {
      check(
        gap === 0 &&
          local.u32(14) === crc &&
          local.u32(18) === compressed &&
          local.u32(22) === size,
      )
    }
  }
  // The archive name can be changed by the operator. Recognise a Blender
  // source by its single top-level entry. The server rechecks and opens it.
  if (entries.length === 1 && /\.blend$/i.test(entries[0].name))
    return { source: file.slice(0, file.size, 'application/octet-stream') }
  const manifests = entries.filter((e) =>
    /^(?:[^/]+\/)?manifest\.json$/.test(e.name),
  )
  check(manifests.length === 1, missing)
  const base = manifests[0].name.slice(0, -'manifest.json'.length)
  const files = new Map()
  for (const entry of entries) {
    if (entry.name.endsWith('/')) continue
    check(entry.name.startsWith(base), missing)
    files.set(entry.name.slice(base.length), entry)
  }
  return { files }
}

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})

// Consume each entry separately. Stop on the first excess output byte, even
// when both headers lie about the uncompressed size.
async function unpack(file, entry, keep, signal, progress) {
  const { data, size, method, compressed } = entry
  let stream = file.slice(data, data + compressed).stream()
  if (method === 8) {
    let inflate
    try {
      inflate = new DecompressionStream('deflate-raw')
    } catch {
      check(
        false,
        '이 브라우저에서는 ZIP 검사를 할 수 없어요. 최신 Chrome 또는 Safari에서 다시 시도해 주세요.',
      )
    }
    stream = stream.pipeThrough(inflate, { signal })
  }
  const reader = stream.getReader()
  const bytes = keep ? new Uint8Array(size) : null
  let count = 0,
    crc = -1
  try {
    while (true) {
      signal?.throwIfAborted()
      const { done, value } = await reader.read()
      if (done) break
      check(count + value.length <= size)
      bytes?.set(value, count)
      count += value.length
      for (let i = 0; i < value.length; i++)
        crc = table[(crc ^ value[i]) & 255] ^ (crc >>> 8)
      progress?.(value.length)
    }
    check(count === size && ~crc >>> 0 === entry.crc)
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return bytes
}

export async function inspectWebZip(
  file,
  { signal, onProgress = () => {} } = {},
) {
  try {
    signal?.throwIfAborted()
    onProgress(0)
    const { files, source } = await indexZip(file, signal)
    if (source) {
      signal?.throwIfAborted()
      onProgress(100)
      return { source }
    }
    const metadata = {}
    let budget = WEB_METADATA_LIMIT
    for (const key of ['manifest', 'cameras', 'items']) {
      const entry = files.get(key + '.json')
      check(entry?.size > 0 && (budget -= entry.size) >= 0, missing)
      metadata[key] = JSON.parse(
        decoder.decode(await unpack(file, entry, true, signal)),
      )
    }
    const { modelName } = webInventory(metadata)
    const models = []
    for (const variant of ['Standard', 'Meshopt']) {
      for (const [name, details] of Object.entries(
        metadata.manifest[variant],
      )) {
        const entry = files.get(variant + '/' + name)
        check(entry?.size === details.bytes, missing)
        models.push(entry)
      }
    }
    check(
      [...files.keys()].filter((name) => /\.glb$/i.test(name)).length ===
        models.length,
      missing,
    )
    const total = models.reduce((sum, e) => sum + e.size, 0)
    let checked = 0,
      percent = 0
    const progress = (delta) => {
      checked += delta
      const next = Math.floor((checked / total) * 99)
      if (next > percent) onProgress((percent = next))
    }
    const selected = files.get('Meshopt/' + modelName)
    for (const entry of models) {
      if (entry !== selected) await unpack(file, entry, false, signal, progress)
    }
    const bytes = await unpack(file, selected, true, signal, progress)
    signal?.throwIfAborted()
    validateWebPackage(metadata, bytes)
    onProgress(100)
    return { metadata, model: new Blob([bytes], { type: 'model/gltf-binary' }) }
  } catch (error) {
    signal?.throwIfAborted()
    if (error?.status === 400) throw error
    check(false)
  }
}
