// Brings this computer to the release the studio is serving. The first
// installation and every later update are this same step, so nobody downloads
// the app again. The new release sets itself up; this file only delivers it.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { studioOrigin } from '../shared/helper-connection.mjs'
import { Installation, platform, rename } from './installation.mjs'

const offline = '스튜디오에 연결하지 못했습니다. 인터넷 연결을 확인하세요.'
async function get(url, patience) {
  const response = await fetch(url, {
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(patience),
  }).catch(() => null)
  if (!response?.ok) throw Error(offline)
  return response
}

export function run(command, args, { onLine, ...options } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    })
    let last = ''
    createInterface({ input: child.stderr }).on('line', (line) => {
      console.error(line)
      if (line.trim()) last = line.trim()
    })
    createInterface({ input: child.stdout }).on('line', (line) =>
      onLine ? onLine(line) : console.error(line),
    )
    child.on('error', reject)
    child.on('close', (code) =>
      code === 0
        ? resolve()
        : reject(Error(last || path.basename(command) + ' 실행 실패')),
    )
  })
}

// Both systems ship bsdtar, which also reads ZIP.
const tar = () =>
  platform === 'windows'
    ? path.join(process.env.SystemRoot, 'System32', 'tar.exe')
    : '/usr/bin/tar'
export async function unpack(archive, dir, { strip = 0, signal } = {}) {
  await run(tar(), ['-xf', archive, '-C', dir, '--strip-components=' + strip], {
    signal,
  })
}

export async function installLatest(installation, onStage) {
  const manifest = await (
    await get(studioOrigin + '/downloads/helper.json', 30000)
  )
    .json()
    .catch(() => null)
  const { id, sha256 } = manifest?.[platform] ?? {}
  if (!/^[0-9a-f]{20}$/.test(id)) throw Error(offline)
  if (installation.current?.id === id) return id
  return installation.exclusively(async () => {
    if (installation.current?.id === id) return id
    const dir = installation.release(id)
    if (!fs.existsSync(dir)) {
      onStage('도우미를 내려받는 중')
      const url =
        studioOrigin + '/downloads/helper-' + platform + '-' + id + '.tgz'
      const bytes = Buffer.from(await (await get(url, 300000)).arrayBuffer())
      if (createHash('sha256').update(bytes).digest('hex') !== sha256)
        throw Error(
          '내려받은 도우미가 올바르지 않습니다. 잠시 뒤 다시 시도하세요.',
        )
      fs.mkdirSync(path.dirname(dir), { recursive: true })
      const partial = fs.mkdtempSync(dir + '.')
      try {
        fs.writeFileSync(path.join(partial, 'release.tgz'), bytes)
        fs.mkdirSync(path.join(partial, 'files'))
        await unpack(
          path.join(partial, 'release.tgz'),
          path.join(partial, 'files'),
        )
        await rename(path.join(partial, 'files'), dir)
      } finally {
        fs.rmSync(partial, { recursive: true, force: true })
      }
    }
    await run(
      process.execPath,
      [path.join(dir, 'helper', 'setup.mjs'), installation.root],
      { cwd: dir, onLine: onStage },
    )
    return id
  })
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename)
  try {
    await installLatest(new Installation(process.argv[2]), console.log)
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
