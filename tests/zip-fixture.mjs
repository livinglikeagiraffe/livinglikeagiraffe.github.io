import { crc32, deflateRawSync } from 'node:zlib'
// Build classic ZIP records in memory, allowing intentional bad declarations.
export function archive(files, method = 8) {
  const blocks = [],
    catalog = []
  let offset = 0
  for (const {
    path,
    data,
    size = data.length,
    crc = crc32(data),
    flags = 0,
    mode = 0,
  } of files) {
    const name = Buffer.from(path)
    const payload = method ? deflateRawSync(data) : data
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(flags, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(payload.length, 18)
    local.writeUInt32LE(size, 22)
    local.writeUInt16LE(name.length, 26)
    const record = Buffer.alloc(46)
    record.writeUInt32LE(0x02014b50)
    record.writeUInt16LE(20, 4)
    local.copy(record, 6, 4)
    record.writeUInt32LE(mode, 38)
    record.writeUInt32LE(offset, 42)
    blocks.push(local, name, payload)
    catalog.push(record, name)
    offset += local.length + name.length + payload.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  const central = Buffer.concat(catalog)
  end.writeUInt32LE(central.length, 12)
  end.writeUInt32LE(offset, 16)
  return new Blob([...blocks, central, end])
}
