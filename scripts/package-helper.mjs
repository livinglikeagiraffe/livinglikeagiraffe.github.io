// Builds what the studio serves for the helper:
//   giraffe-publisher-mac.zip, giraffe-publisher-windows.exe
//     the app a person opens once. It only installs and starts releases.
//   helper.json, helper-<system>-<id>.tgz
//     the current release. Installed helpers fetch it by themselves.
// The id is a hash of the contents, so an unchanged helper updates nobody.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const project = fileURLToPath(new URL('../', import.meta.url))
const downloads = path.resolve(
  process.argv[2] || path.join(project, 'dist'),
  'downloads',
)
process.chdir(project)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'giraffe-package-'))

const copy = (into, folder, names) => {
  fs.mkdirSync(path.join(into, folder), { recursive: true })
  for (const name of names)
    fs.copyFileSync(path.join(folder, name), path.join(into, folder, name))
}
// What installs a release when nothing is installed yet.
const installer = {
  helper: ['release.mjs', 'installation.mjs', 'tools.json'],
  shared: ['helper-connection.mjs'],
}

function buildRelease(dir) {
  copy(dir, 'world', [
    ...fs.readdirSync('world').filter((name) => name.endsWith('.py')),
    'optimize.mjs',
    'instances.mjs',
    'layers.mjs',
    'requirements.txt',
  ])
  copy(dir, 'server', [
    'render-visitor.mjs',
    'build-character.mjs',
    'character-surface.mjs',
    'character-distance.mjs',
    'character-packing.mjs',
    'render-editor.mjs',
    'blend-handoff.mjs',
    'blender.mjs',
    'job-progress.mjs',
  ])
  copy(dir, 'shared', [
    ...installer.shared,
    'room-layers.mjs',
    'character-levels.mjs',
    'character-import.mjs',
    'character-delivery.mjs',
    'character-route.mjs',
  ])
  copy(dir, 'helper', [
    ...installer.helper,
    'setup.mjs',
    'bridge.mjs',
    'updates.mjs',
    'stay-awake.mjs',
    'publish.mjs',
    'studio-task.mjs',
    'launch.mjs',
  ])
  const { dependencies } = JSON.parse(fs.readFileSync('package.json'))
  const required = Object.fromEntries(
    Object.entries(dependencies).filter(
      ([name]) =>
        name.startsWith('@gltf-transform/') ||
        ['meshoptimizer', 'sharp', 'gltf-validator', 'gl-matrix'].includes(
          name,
        ),
    ),
  )
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({
      name: 'giraffe-publisher',
      private: true,
      type: 'module',
      dependencies: required,
    }),
  )
  fs.copyFileSync('package-lock.json', path.join(dir, 'package-lock.json'))
  execFileSync(
    'npm',
    [
      'install',
      '--package-lock-only',
      '--ignore-scripts',
      '--offline',
      '--no-audit',
      '--no-fund',
    ],
    { cwd: dir },
  )
}

function identify(dir) {
  const hash = createHash('sha256')
  for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, name)
    if (fs.statSync(file).isFile())
      hash.update(name).update('\0').update(fs.readFileSync(file))
  }
  return hash.digest('hex').slice(0, 20)
}

function pack(dir, system) {
  const id = identify(dir)
  const file = path.join(downloads, `helper-${system}-${id}.tgz`)
  execFileSync('tar', ['-czf', file, '-C', dir, '.'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  })
  const sha256 = createHash('sha256')
    .update(fs.readFileSync(file))
    .digest('hex')
  return { id, sha256 }
}

function buildMacApp() {
  const app = path.join(temp, 'Giraffe Studio.app')
  execFileSync('osacompile', ['-o', app, 'helper/launcher.applescript'])
  const plist = path.join(app, 'Contents/Info.plist')
  const set = (key, flag, value) =>
    execFileSync('plutil', ['-replace', key, flag, value, plist])
  set('CFBundleIdentifier', '-string', 'dev.living-like-a-giraffe.studio')
  set(
    'CFBundleURLTypes',
    '-json',
    JSON.stringify([
      {
        CFBundleURLName: 'Giraffe Studio',
        CFBundleURLSchemes: ['giraffe-studio'],
      },
    ]),
  )
  const resources = path.join(app, 'Contents/Resources')
  for (const [folder, names] of Object.entries(installer))
    copy(path.join(resources, 'lib'), folder, names)
  for (const name of ['bootstrap', 'login']) {
    const file = path.join(resources, name + '.sh')
    fs.copyFileSync('helper/' + name + '-mac.sh', file)
    fs.chmodSync(file, 0o755)
  }
  execFileSync('codesign', ['--force', '--sign', '-', app])
  execFileSync('ditto', [
    '-c',
    '-k',
    '--keepParent',
    '--norsrc',
    app,
    path.join(downloads, 'giraffe-publisher-mac.zip'),
  ])
}

function buildWindowsApp() {
  const source = path.join(temp, 'windows-app')
  fs.cpSync('helper/windows', source, { recursive: true })
  const lib = path.join(temp, 'windows-installer')
  for (const [folder, names] of Object.entries(installer))
    copy(lib, folder, names)
  // Fixed times keep the archive, and with it the release id, reproducible.
  for (const name of fs.readdirSync(lib, { recursive: true }))
    fs.utimesSync(path.join(lib, name), 1e9, 1e9)
  execFileSync('zip', ['-qrX', path.join(source, 'lib.zip'), '.'], { cwd: lib })
  const app = path.join(downloads, 'giraffe-publisher-windows.exe')
  execFileSync(
    process.env.GO_BINARY || 'go',
    [
      'build',
      '-mod=readonly',
      '-trimpath',
      '-ldflags=-s -w -H=windowsgui',
      '-o',
      app,
      '.',
    ],
    {
      cwd: source,
      env: {
        ...process.env,
        GOOS: 'windows',
        GOARCH: 'amd64',
        CGO_ENABLED: '0',
      },
      stdio: 'inherit',
    },
  )
  return app
}

try {
  fs.rmSync(downloads, { recursive: true, force: true })
  fs.mkdirSync(downloads, { recursive: true })
  const mac = path.join(temp, 'mac')
  buildRelease(mac)
  const windows = path.join(temp, 'windows')
  fs.cpSync(mac, windows, { recursive: true })
  copy(mac, 'helper', ['open-mac.sh', 'browser-mac.js'])
  buildMacApp()
  // A release carries the program that isolates Blender on Windows.
  fs.copyFileSync(buildWindowsApp(), path.join(windows, 'Giraffe Studio.exe'))
  fs.writeFileSync(
    path.join(downloads, 'helper.json'),
    JSON.stringify({ mac: pack(mac, 'mac'), windows: pack(windows, 'windows') }),
  )
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
