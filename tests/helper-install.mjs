// Installs the packaged helper on this Mac for real and lets it update itself.
// A copy of the sources points at a local studio, another port and a temporary
// home folder, so the helper a person uses here is never touched.
// Downloads Blender (about 400 MB): node tests/helper-install.mjs
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'
import { pathToFileURL } from 'node:url'

const exec = promisify(execFile)
const temp = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), 'helper-install-')),
)
const source = path.join(temp, 'source')
const home = path.join(temp, 'home')
const root = path.join(
  home,
  'Library/Application Support/Living Like A Giraffe',
)
const port = 49890
const began = Date.now()
const step = (text) =>
  console.log(((Date.now() - began) / 1000).toFixed(1) + 's', text)

let served = null
const studio = http.createServer((req, res) => {
  const file = served && path.join(served, req.url)
  if (!file || !fs.existsSync(file)) return res.writeHead(404).end()
  res.end(fs.readFileSync(file))
})
studio.listen(0, '127.0.0.1')
await once(studio, 'listening')
const origin = 'http://127.0.0.1:' + studio.address().port

function edit(name, change) {
  const file = path.join(source, name)
  const before = fs.readFileSync(file, 'utf8')
  const after = change(before)
  assert.notEqual(after, before, name)
  fs.writeFileSync(file, after)
}
async function release(name) {
  const dist = path.join(temp, name)
  await exec(process.execPath, ['scripts/package-helper.mjs', dist], {
    cwd: source,
  })
  served = dist
  return JSON.parse(fs.readFileSync(dist + '/downloads/helper.json')).mac.id
}
const key = randomBytes(32)
async function status(version) {
  const challenge = randomUUID()
  try {
    const response = await fetch(`http://127.0.0.1:${port}/status`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge, version }),
    })
    const body = await response.json()
    const proof = createHmac('sha256', key).update(challenge).digest('hex')
    assert.equal(body.proof, proof)
    return body
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error
    return null
  }
}
const open = (app, ...args) =>
  exec(path.join(app, 'Contents/Resources/bootstrap.sh'), args, {
    env: { HOME: home, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: temp },
  })
const current = () =>
  JSON.parse(fs.readFileSync(path.join(root, 'current.json'))).id

try {
  for (const name of ['helper', 'shared', 'server', 'world', 'scripts'])
    fs.cpSync(name, path.join(source, name), { recursive: true })
  for (const name of ['package.json', 'package-lock.json'])
    fs.copyFileSync(name, path.join(source, name))
  edit('shared/helper-connection.mjs', (text) =>
    text
      .replace(/studioOrigin = '.*'/, `studioOrigin = '${origin}'`)
      .replace(/bridgePort = \d+/, 'bridgePort = ' + port),
  )
  // Neither the person's browser nor their app for giraffe-studio: links.
  edit('helper/open-mac.sh', (text) => text.replace('/usr/bin/open -b', 'echo'))
  edit('helper/bootstrap-mac.sh', (text) =>
    text.replace(/^.*lsregister.*$/m, ''),
  )

  // Left behind by a helper before v13, still paired with its browser.
  const old = path.join(root, 'install.AbCd1234')
  const alias = path.join(root, '0123456789abcdef0123')
  fs.mkdirSync(old, { recursive: true })
  fs.symlinkSync(old, alias)
  fs.writeFileSync(path.join(root, 'connection.key'), key.toString('hex'))

  const first = await release('first')
  const downloads = path.join(home, 'Downloads')
  fs.mkdirSync(downloads)
  execFileSync('ditto', [
    '-xk',
    path.join(served, 'downloads/giraffe-publisher-mac.zip'),
    downloads,
  ])
  const app = path.join(downloads, 'Giraffe Studio.app')
  // A disk that fills up while Node is unpacked must not leave a broken one.
  const full = path.join(temp, 'full')
  fs.mkdirSync(full)
  fs.writeFileSync(path.join(full, 'tar'), '#!/bin/sh\nexit 1\n', {
    mode: 0o755,
  })
  await assert.rejects(
    exec(path.join(app, 'Contents/Resources/bootstrap.sh'), ['open'], {
      env: { HOME: home, PATH: full + ':/usr/bin:/bin', TMPDIR: temp },
    }),
    (error) => /저장 공간/.test(error.stderr.trim().split('\n').pop()),
  )
  step('공간이 모자라면 이유를 알리고 처음부터 다시 받는다')

  // The first try fails, as it would without a connection, and says so.
  const online = served
  served = null
  await assert.rejects(open(app, 'open'), (error) => {
    assert.match(error.stderr.trim().split('\n').pop(), /인터넷 연결을 확인/)
    return true
  })
  served = online
  step('연결 없이 열면 이유를 알린다')

  // Opened twice by an impatient double click.
  const [{ stdout }] = await Promise.all([open(app, 'open'), open(app, 'open')])
  step('설치: ' + stdout.trim().split('\n').slice(0, -1).join(' → '))
  assert.match(stdout, new RegExp('studio#helper=' + key.toString('hex')))
  assert.equal(current(), first)
  const version = (await status()).publisherVersion
  const installed = path.join(home, 'Applications/Giraffe Studio.app')
  assert.ok(fs.existsSync(installed))
  const agent = 'Library/LaunchAgents/dev.living-like-a-giraffe.publisher.plist'
  assert.ok(fs.existsSync(path.join(home, agent)))
  await wait(1500)
  assert.ok(
    !fs.existsSync(old) && !fs.lstatSync(alias, { throwIfNoEntry: false }),
  )

  // The installed copy runs Blender inside its sandbox.
  const dir = path.join(root, 'releases', first)
  const scene = path.join(temp, 'scene.blend')
  fs.copyFileSync('.world/models/initial/source.blend', scene)
  const { blender } = await import(
    pathToFileURL(path.join(dir, 'server/blender.mjs')).href
  )
  await blender('inspect', scene, path.join(temp, 'inspected'))
  assert.ok(fs.existsSync(path.join(temp, 'inspected/catalog.json')))
  step('설치한 Blender로 파일을 검사했다')

  // The studio moves on. Its next question is enough.
  edit('shared/helper-connection.mjs', (text) =>
    text.replace(/publisherVersion = '.*'/, "publisherVersion = '99'"),
  )
  const second = await release('second')
  const newest = served
  const parts = fs.readdirSync(path.join(root, 'parts')).sort()
  const updating = Date.now()
  assert.ok((await status('99')).update.stage)
  while ((await status('99'))?.publisherVersion !== '99') {
    assert.ok(Date.now() - updating < 60000, JSON.stringify(await status('99')))
    await wait(200)
  }
  step('스스로 업데이트: ' + (Date.now() - updating) + 'ms')
  assert.notEqual(version, '99')
  assert.equal(current(), second)
  await wait(1500)
  assert.deepEqual(fs.readdirSync(path.join(root, 'releases')), [second])
  assert.deepEqual(fs.readdirSync(path.join(root, 'parts')).sort(), parts)

  // Turned off and without a connection it still starts, by link or by hand.
  for (const mode of ['start', 'open']) {
    stop()
    while (await status()) await wait(100)
    served = null
    const at = Date.now()
    await open(installed, mode)
    assert.equal((await status()).publisherVersion, '99')
    step(mode + '로 다시 켜기: ' + (Date.now() - at) + 'ms')
  }
  // A studio tab in any browser gets the key by the code it gave the app.
  const code = randomBytes(32).toString('hex')
  const paired = await open(installed, 'pair', code)
  assert.doesNotMatch(paired.stdout, /helper=/)
  const answer = await fetch(`http://127.0.0.1:${port}/pair`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  })
  assert.equal((await answer.json()).key, key.toString('hex'))
  assert.equal((await open(installed, 'pair', '$(touch x)')).stdout, '')
  step('탭이 준 번호로 연결했다')

  // Something deleted a part: the same click downloads it again.
  stop()
  while (await status()) await wait(100)
  served = newest
  const modules = fs
    .readdirSync(path.join(root, 'parts'))
    .find((name) => name.startsWith('modules-'))
  fs.rmSync(path.join(root, 'parts', modules), { recursive: true })
  served = null
  for (const mode of ['start', 'open'])
    await assert.rejects(open(installed, mode), (error) =>
      /인터넷 연결을 확인/.test(error.stderr.trim().split('\n').pop()),
    )
  served = newest
  await open(installed, 'start')
  assert.equal((await status()).publisherVersion, '99')
  step('없어진 부품을 다시 받아 켰다')

  const size = execFileSync('du', ['-sm', root], { encoding: 'utf8' })
  step('차지하는 공간: ' + parseInt(size) + 'MB')
} finally {
  stop()
  studio.close()
  await wait(500)
  fs.rmSync(temp, { recursive: true, force: true })
}

function stop() {
  // Only processes started from this temporary folder.
  const list = execFileSync('ps', ['-axo', 'pid=,command='], {
    encoding: 'utf8',
    maxBuffer: 32 << 20,
  })
  for (const line of list.split('\n'))
    if (line.includes(root) && line.includes('bridge.mjs'))
      process.kill(parseInt(line))
}
