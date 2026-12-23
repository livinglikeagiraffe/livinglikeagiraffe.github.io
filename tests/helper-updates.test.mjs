import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { setImmediate as turn } from 'node:timers/promises'
import { updates } from '../helper/updates.mjs'
import { Installation } from '../helper/installation.mjs'
import { progress } from '../helper/job-progress.mjs'
import { studioTask } from '../helper/studio-task.mjs'

test('스튜디오가 다른 버전을 쓰면 바로, 같은 버전이면 가끔 새 릴리스를 확인한다', async () => {
  let time = 0,
    latest = 'a',
    installs = 0,
    restarts = 0
  const notice = updates({
    id: 'a',
    version: '13',
    now: () => time,
    install: async (onStage) => {
      installs++
      if (latest !== 'a') onStage('Blender를 내려받는 중')
      await turn()
      if (latest === 'broken') throw Error('인터넷 연결을 확인하세요.')
      return latest
    },
    restart: async () => restarts++,
  })
  assert.equal(notice('13'), undefined)
  assert.equal(notice('13'), undefined)
  await turn()
  await turn()
  assert.deepEqual([installs, restarts], [1, 0])
  // An older studio tab asks. There is nothing to install for it.
  notice('12')
  await turn()
  await turn()
  assert.deepEqual(notice('12'), { studioChanged: true })
  assert.deepEqual([installs, restarts], [2, 0])
  time += 15000
  assert.deepEqual(notice('12'), { studioChanged: true })
  await turn()
  await turn()
  // A newer one asks next and is not told to reload.
  assert.ok(notice('13.5').stage)
  await turn()
  await turn()
  // Right after a routine look, a studio that moved on is still served at once.
  latest = 'broken'
  notice('14')
  assert.deepEqual(notice('14'), { stage: 'Blender를 내려받는 중' })
  await turn()
  await turn()
  assert.deepEqual(notice('14'), { error: '인터넷 연결을 확인하세요.' })
  assert.equal(installs, 5)
  latest = 'b'
  time += 15000
  notice('14')
  await turn()
  await turn()
  assert.deepEqual([installs, restarts], [6, 1])
  // Until the running job ends, it says what it is waiting for.
  assert.deepEqual(notice('14'), {
    stage: '하던 작업을 마치는 대로 업데이트합니다',
  })
  // The studio refused a job of this version, right after a routine look.
  notice.refused()
  await turn()
  await turn()
  assert.deepEqual([installs, restarts], [7, 2])
  latest = 'broken'
  assert.equal(await notice.refused(), '인터넷 연결을 확인하세요.')
})

test('설치는 끝난 부품을 다시 쓰고 현재 릴리스가 쓰지 않는 것만 지운다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-root-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const home = new Installation(root)
  let built = 0
  const build = (dir) => {
    built++
    fs.writeFileSync(path.join(dir, 'tool'), '')
  }
  await assert.rejects(
    home.part('python-1', (dir) => {
      build(dir)
      throw Error('끊김')
    }),
  )
  await home.part('python-1', build)
  await home.part('python-1', build)
  assert.equal(built, 2)
  await home.part('python-0', build)
  for (const id of ['old', 'busy', 'new']) {
    fs.mkdirSync(home.release(id), { recursive: true })
    fs.writeFileSync(path.join(home.release(id), 'parts.json'), '["python-1"]')
  }
  fs.mkdirSync(path.join(root, 'install.AbCd1234'))
  fs.symlinkSync(
    path.join(root, 'install.AbCd1234'),
    path.join(root, '0123456789abcdef0123'),
  )
  for (const name of ['connection.key', 'login-choice', 'mine.txt'])
    fs.writeFileSync(path.join(root, name), '')
  assert.equal(home.current, null)
  await home.sweep()
  assert.ok(fs.existsSync(path.join(root, 'install.AbCd1234')))
  home.activate('new', process.execPath)
  // Runs there without naming the folder, like helpers from before v13.
  const helper = spawn('/bin/sleep', ['30'], { cwd: home.release('busy') })
  t.after(() => helper.kill())
  await once(helper, 'spawn')
  await home.sweep()
  assert.deepEqual(fs.readdirSync(path.join(root, 'releases')), ['busy', 'new'])
  helper.kill()
  await once(helper, 'exit')
  await home.sweep()
  assert.deepEqual(fs.readdirSync(root).sort(), [
    'connection.key',
    'current.json',
    'login-choice',
    'mine.txt',
    'parts',
    'releases',
  ])
  assert.deepEqual(fs.readdirSync(path.join(root, 'releases')), ['new'])
  assert.deepEqual(fs.readdirSync(path.join(root, 'parts')), ['python-1'])
  // Something deleted a part: the release counts as missing and is set up again.
  assert.equal(home.current.id, 'new')
  fs.rmSync(path.join(root, 'parts/python-1/ready'))
  assert.equal(home.current, null)
})

test('설치는 한 번에 하나만 하고 앞 사람이 끝나면 이어진다', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'helper-root-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const order = []
  let release
  const first = new Installation(root).exclusively(
    () => new Promise((resolve) => (release = resolve)),
  )
  const second = new Installation(root).exclusively(() => order.push('second'))
  await turn()
  order.push('first')
  release()
  await Promise.all([first, second])
  assert.deepEqual(order, ['first', 'second'])
})

test('굽는 속도로 남은 시간을 짐작하고 단계가 바뀌면 다시 잰다', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const { timers } = t.mock
  const pass = (seconds) => {
    for (; seconds > 0; seconds -= 5) timers.tick(5000)
  }
  const job = progress()
  job.at('조명 굽기', 2)
  pass(60)
  job.at('조명 굽기', 4)
  assert.equal(job.view.minutesLeft, undefined)
  pass(120)
  // The computer sleeps: the clock goes on and nothing here runs.
  timers.setTime(Date.now() + 8 * 3600000)
  pass(120)
  job.at('조명 굽기', 12)
  assert.deepEqual(job.view, {
    stage: '조명 굽기',
    bakePercent: 12,
    minutesLeft: 44,
  })
  job.at('모델 최적화 중')
  assert.deepEqual(job.view, { stage: '모델 최적화 중' })
})

test('잠깐 끊긴 연결은 다시 시도하고 필요 없어진 작업은 멈춘다', async (t) => {
  t.mock.method(console, 'error', () => {})
  const answers = {
    start: [[200, { attempt: 'mine' }]],
    result: [[503, {}], 'cut', [200, {}]],
    source: ['half', [200, {}]],
    wanted: [[200, {}], 'cut', [403, { error: '장면이 바뀌었습니다.' }]],
  }
  const seen = []
  const server = http.createServer((req, res) => {
    const action = req.url.split('/').pop()
    seen.push([action, req.headers['x-publisher-attempt']])
    const answer = answers[action].shift()
    if (answer === 'cut') return req.socket.destroy()
    if (answer === 'half') {
      res.writeHead(200, { 'Content-Length': 100 })
      return res.write('x', () => res.socket.destroy())
    }
    res.writeHead(answer[0], { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(answer[1]))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const task = studioTask(
    origin + '/api/helper/' + randomUUID() + '#' + 'a'.repeat(64),
    origin,
    { delays: [1, 1], every: 10 },
  )
  await task.start(true)
  await task.request('result', 'PUT', Buffer.from('baked'))
  assert.equal(seen.filter(([action]) => action === 'result').length, 3)
  assert.deepEqual(await (await task.request('source', 'GET')).json(), {})
  if (!task.signal.aborted) await once(task.signal, 'abort')
  assert.throws(() => task.signal.throwIfAborted(), /장면이 바뀌었습니다/)
  assert.ok(seen.slice(1).every(([, attempt]) => attempt === 'mine'))
  task.close()
})

test('연결하지 못하면 할 일을 알려 주고 원래 오류는 기록에 남긴다', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  const server = http.createServer((req) => req.socket.destroy())
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const origin = 'http://127.0.0.1:' + server.address().port
  const task = studioTask(
    origin + '/api/helper/' + randomUUID() + '#' + 'a'.repeat(64),
    origin,
    { delays: [1] },
  )
  const advice = { message: /인터넷 연결.*다시 시도하세요/ }
  await assert.rejects(task.start(true), advice)
  await assert.rejects(task.request('result', 'PUT', Buffer.from('a')), advice)
  assert.match(
    log.mock.calls.map((call) => call.arguments.join(' ')).join(),
    /fetch failed/,
  )
})
