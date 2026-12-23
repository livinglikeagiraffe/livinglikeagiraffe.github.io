// Runs inside a delivered release: installs the parts it needs that are not on
// this computer yet, checks that they work together, and makes it current.
// Prints one line per stage for the person waiting.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Installation, nodeIn, platform } from './installation.mjs'
import { run, unpack } from './release.mjs'

const dir = path.resolve(import.meta.dirname, '..')
const onWindows = platform === 'windows'
const installation = new Installation(process.argv[2])
const tools = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, 'tools.json')),
)
const file = (name) => fs.readFileSync(path.join(dir, name))
const nameOf = (kind, ...inputs) => {
  const hash = createHash('sha256')
  for (const input of inputs) hash.update(input).update('\0')
  return kind + '-' + hash.digest('hex').slice(0, 12)
}
const names = {
  node: 'node-' + tools.node.version,
  python: nameOf('python', tools.python, file('world/requirements.txt')),
  modules: nameOf(
    'modules',
    tools.node.version,
    file('package.json'),
    file('package-lock.json'),
  ),
}
const stop = new AbortController()
const execute = (command, args, options) =>
  run(command, args, { signal: stop.signal, ...options })

async function fetchTool(tool, into, options) {
  const { url, sha256 } = tools[tool][platform]
  const response = await fetch(url, { signal: stop.signal })
  if (!response.ok) throw Error('실행 도구를 내려받지 못했습니다.')
  const bytes = Buffer.from(await response.arrayBuffer())
  if (createHash('sha256').update(bytes).digest('hex') !== sha256)
    throw Error('내려받은 실행 도구가 올바르지 않습니다.')
  const archive = path.join(into, 'download')
  fs.writeFileSync(archive, bytes)
  await unpack(archive, into, { signal: stop.signal, ...options })
  fs.rmSync(archive)
}

const buildNode = (into) => fetchTool('node', into, { strip: 1 })

async function buildPython(into) {
  const temp = path.join(into, 'uv')
  fs.mkdirSync(temp)
  await fetchTool('uv', temp, { strip: onWindows ? 0 : 1 })
  const uv = path.join(temp, onWindows ? 'uv.exe' : 'uv')
  const env = {
    ...process.env,
    UV_NO_CACHE: '1',
    UV_NO_CONFIG: '1',
    UV_LINK_MODE: 'copy',
    UV_PYTHON_INSTALL_DIR: path.join(into, 'python'),
  }
  const options = { cwd: into, env }
  await execute(uv, ['python', 'install', '--no-bin', tools.python], options)
  await execute(
    uv,
    ['venv', '--managed-python', '--python', tools.python, '.venv'],
    options,
  )
  await execute(
    uv,
    [
      'pip',
      'install',
      '--python',
      path.join(into, '.venv', onWindows ? 'Scripts/python.exe' : 'bin/python'),
      '--only-binary=:all:',
      '-r',
      path.join(dir, 'world', 'requirements.txt'),
    ],
    options,
  )
  if (onWindows) {
    // The app container starts the base interpreter, not the environment's stub.
    let base = ''
    await execute(
      uv,
      ['python', 'find', '--managed-python', '--system', tools.python],
      { ...options, onLine: (line) => (base ||= line.trim()) },
    )
    fs.writeFileSync(path.join(into, 'interpreter'), base)
  }
  fs.rmSync(temp, { recursive: true, force: true })
}

// Uses nothing from the person's own npm: a private registry or a cache with
// broken permissions there must not stop the helper.
const buildModules = (node) => async (into) => {
  for (const name of ['package.json', 'package-lock.json'])
    fs.writeFileSync(path.join(into, name), file(name))
  const cli = path.join(
    node,
    ...(onWindows ? [] : ['lib']),
    'node_modules/npm/bin/npm-cli.js',
  )
  const cache = path.join(into, 'cache')
  await execute(
    nodeIn(node),
    [
      cli,
      'ci',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--cache=' + cache,
      '--userconfig=' + path.join(into, 'npmrc'),
    ],
    {
      cwd: into,
      env: {
        ...process.env,
        PATH: path.dirname(nodeIn(node)) + path.delimiter + process.env.PATH,
      },
    },
  )
  fs.rmSync(cache, { recursive: true, force: true })
}

function link(target, name) {
  const at = path.join(dir, name)
  fs.rmSync(at, { recursive: true, force: true })
  fs.symlinkSync(target, at, 'junction')
}

async function setup() {
  const missing = Object.values(names).some(
    (name) =>
      !fs.existsSync(path.join(installation.root, 'parts', name, 'ready')),
  )
  if (missing) {
    const { bavail, bsize } = fs.statfsSync(installation.root)
    if (bavail * bsize < 2.5e9)
      throw Error('저장 공간이 부족합니다. 2.5GB를 비우고 다시 시도하세요.')
    console.log('Blender를 내려받는 중 · 몇 분 걸릴 수 있어요')
  }
  const node = await installation.part(names.node, buildNode)
  const [python, modules] = await Promise.all([
    installation.part(names.python, buildPython),
    installation.part(names.modules, buildModules(node)),
  ])
  console.log('설치를 확인하는 중')
  link(path.join(modules, 'node_modules'), 'node_modules')
  if (onWindows) {
    fs.writeFileSync(
      path.join(dir, 'runtime.json'),
      JSON.stringify({
        folder: python,
        python: fs.readFileSync(path.join(python, 'interpreter'), 'utf8'),
        packages: path.join(python, '.venv', 'Lib', 'site-packages'),
      }),
    )
    const app = path.join(dir, 'Giraffe Studio.exe')
    await execute(app, ['--prepare'], { cwd: dir })
    // Login and links start this copy. It is only busy while it starts.
    try {
      fs.copyFileSync(app, path.join(installation.root, 'Giraffe Studio.exe'))
    } catch {
      /* The copy in use also starts the current release. */
    }
  } else {
    link(path.join(python, '.venv'), '.venv')
    await execute(path.join(dir, '.venv/bin/python'), ['-c', 'import bpy'], {
      cwd: dir,
    })
  }
  await execute(
    nodeIn(node),
    ['--input-type=module', '-e', "await import('./helper/publish.mjs')"],
    { cwd: dir },
  )
  fs.writeFileSync(
    path.join(dir, 'parts.json'),
    JSON.stringify(Object.values(names)),
  )
  installation.activate(path.basename(dir), nodeIn(node))
}

try {
  await setup()
} catch (error) {
  stop.abort()
  const reason = /저장 공간|실행 도구/.test(error.message)
    ? error.message
    : '설치를 마치지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요. (' +
      error.message.slice(0, 200) +
      ')'
  console.error(reason)
  process.exit(1)
}
