// Trusted host controller. The untrusted render has no credentials, checkout,
// network, host runtime socket, or access to the GitHub Actions log protocol.
import { randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, mkdir, copyFile, writeFile, open, rm } from 'node:fs/promises'
import { constants } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const sourceFiles = [
  'package.json',
  'package-lock.json',
  'shared/baked-package.mjs',
  'shared/room-layers.mjs',
  'world/layers.mjs',
  ...['convert.py', 'render.py', 'pick.mjs', 'pack.mjs', 'Dockerfile'].map(
    (f) => 'world/blend-zip/' + f,
  ),
]
function docker(args, signal, timeout) {
  return new Promise((resolve, reject) => {
    const cmd = spawn('docker', args, {
      signal,
      timeout,
      stdio: 'ignore',
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    })
    cmd.once('error', reject)
    cmd.once('exit', (code) =>
      code === 0 ? resolve() : reject(Error('Docker failed')),
    )
  })
}

// A streaming Worker response may lose Content-Length in transit. Prefer
// the R2 object's exact size and support older origins with only HTTP length.
async function receiveSource({ headers, body }, path) {
  if (!body) throw Error('source')
  const length = headers.get('content-length')
  const declared = headers.get('x-bake-size') ?? length
  if (
    !/^[1-9][0-9]{0,8}$/.test(declared) ||
    Number(declared) > 96 * 1024 ** 2 ||
    (length !== null && length !== declared)
  ) {
    await body.cancel().catch(() => {})
    throw Error('size')
  }
  async function* bounded() {
    let remaining = Number(declared)
    for await (const chunk of body) {
      if (chunk.byteLength > remaining) throw Error('source')
      remaining -= chunk.byteLength
      yield chunk
    }
    if (remaining !== 0) throw Error('source')
  }
  await writeFile(path, bounded(), { mode: 0o600, flag: 'wx' })
}

export async function prepare(
  { BLEND_ID: id, BLEND_STUDIO_ORIGIN: origin, BLEND_RUNNER_KEY: key },
  exec = docker,
) {
  origin = origin?.trim().replace(/\/$/, '')
  if (
    !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
    !(key?.length >= 32) ||
    new URL(origin).origin !== origin ||
    !origin.startsWith('https://')
  )
    throw Error('configuration')
  const nonce = randomBytes(32).toString('hex')
  const name = 'studio-' + randomBytes(8).toString('hex')
  const controller = new AbortController()
  const { signal } = controller
  async function post(action, body) {
    const response = await fetch(
      origin + '/api/helper/blend-zip/' + id + '/' + action,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'X-Bake-Claim': nonce,
          'Accept-Encoding': 'identity',
          ...(body && { 'Content-Type': 'application/octet-stream' }),
        },
        body,
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
      },
    )
    if (!response.ok)
      throw Object.assign(Error('studio'), { status: response.status })
    return response
  }
  const work = await mkdtemp(join(tmpdir(), 'blender-'))
  const dir = join(work, 'job')
  const context = join(work, 'context')
  const check = async () => {
    let misses = 0
    while (!signal.aborted) {
      await delay(20000, undefined, { signal }).catch(() => {})
      if (signal.aborted) return
      try {
        await post('status')
        misses = 0
      } catch (error) {
        if ([403, 404, 409].includes(error.status) || ++misses >= 3)
          controller.abort()
      }
    }
  }
  const run = (command, timeout) =>
    exec(
      [
        'run',
        '--rm',
        '--name',
        name,
        '--network',
        'none',
        '--cap-drop',
        'ALL',
        '--security-opt',
        'no-new-privileges',
        '--read-only',
        '--pids-limit',
        '512',
        '--memory',
        '5g',
        '--memory-swap',
        '5g',
        '--tmpfs',
        '/tmp:size=256m,nosuid,nodev',
        '--user',
        process.getuid() + ':' + process.getgid(),
        '-e',
        'HOME=/tmp',
        '-e',
        'RIRAGI_ISOLATED_CONTAINER=1',
        '-v',
        dir + ':/job:rw',
        name,
        ...command,
        '/job',
      ],
      signal,
      timeout,
    )
  try {
    await mkdir(dir, { mode: 0o700 })
    const claim = await post('claim')
    await receiveSource(claim, join(dir, 'input.zip'))
    const settings = await (await post('settings')).json()
    await writeFile(join(dir, 'settings.json'), JSON.stringify(settings), {
      flag: 'wx',
      mode: 0o600,
    })
    void check()
    for (const file of sourceFiles) {
      const dest = join(context, file)
      await mkdir(dirname(dest), { recursive: true })
      await copyFile(file, dest)
    }
    await exec(
      [
        'build',
        '-t',
        name,
        '-f',
        join(context, 'world/blend-zip/Dockerfile'),
        context,
      ],
      signal,
      15 * 60000,
    )
    await run(
      ['python3', '-I', '-B', 'world/blend-zip/convert.py'],
      148 * 60000,
    )
    async function deliver(fileName, action, limit) {
      const file = await open(
        join(dir, fileName),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      )
      try {
        const info = await file.stat()
        if (
          !info.isFile() ||
          info.nlink !== 1 ||
          info.size <= 0 ||
          info.size > limit
        )
          throw Error('result')
        await post(action, await file.readFile())
      } finally {
        await file.close()
      }
    }
    await deliver('controls.json', 'packing', 512 * 1024)
    if (settings.indexOnly) return
    await run(['node', 'world/blend-zip/pack.mjs'], 10 * 60000)
    await deliver('world.glb', 'result', 16 * 1024 ** 2)
  } catch (error) {
    await post('fail').catch(() => {})
    throw error
  } finally {
    controller.abort()
    await exec(['rm', '-f', name], undefined, 15000).catch(() => {})
    await rm(work, { recursive: true, force: true })
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  prepare(process.env)
    .then(() => console.log('Private preview returned to Studio.'))
    .catch(() => {
      console.error('Preview unavailable. Check Studio job status.')
      process.exitCode = 1
    })
}
