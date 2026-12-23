import test from 'node:test'
import assert from 'node:assert/strict'
import {
  randomBytes,
  randomUUID,
  createHmac,
  createCipheriv,
} from 'node:crypto'
import http from 'node:http'
import { once } from 'node:events'
import { bridge } from '../helper/bridge.mjs'
import { studioOrigin, taskURL } from '../shared/helper-connection.mjs'

test('only paired Studio requests can start a scoped job, repeated deliveries run once', async (t) => {
  const key = randomBytes(32)
  const id = randomUUID()
  const ticket =
    studioOrigin + '/api/helper/' + id + '#' + randomBytes(32).toString('hex')
  const calls = []
  let finishBake
  const baking = new Promise((resolve) => {
    finishBake = resolve
  })
  const srv = bridge({
    key,
    port: 0,
    run: async (value, { onStage }) => {
      calls.push(value)
      onStage('조명 굽기', 40)
      await baking
      onStage('모델 최적화 중')
    },
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => srv.close())
  const base = 'http://127.0.0.1:' + srv.address().port
  function post(path, body, headers) {
    return fetch(base + path, {
      method: 'POST',
      headers: {
        Origin: studioOrigin,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: JSON.stringify(body),
    })
  }
  const challenge = randomUUID()
  assert.equal(
    (
      await post(
        '/status',
        { challenge },
        { Origin: 'https://another.example' },
      )
    ).status,
    403,
  )
  const invalidHost = await new Promise((resolve, reject) => {
    http
      .get(
        base + '/status',
        { headers: { Host: 'another.example', Origin: studioOrigin } },
        (r) => {
          r.resume()
          resolve(r.statusCode)
        },
      )
      .on('error', reject)
  })
  assert.equal(invalidHost, 403)
  assert.equal(
    (await (await post('/status', { challenge })).json()).proof,
    createHmac('sha256', key).update(challenge).digest('hex'),
  )
  function seal(value, secret = key) {
    const iv = randomBytes(12)
    const aes = createCipheriv('aes-256-gcm', secret, iv)
    return Buffer.concat([
      iv,
      aes.update(value),
      aes.final(),
      aes.getAuthTag(),
    ]).toString('base64')
  }
  assert.throws(() =>
    taskURL(ticket.replace('pages.dev', 'pages.dev.example.org')),
  )
  assert.equal(
    (await post('/run', { sealed: seal(ticket, randomBytes(32)) })).status,
    400,
  )
  assert.equal(
    (
      await post('/run', {
        sealed: seal(ticket.replace('pages.dev', 'pages.dev.example.org')),
      })
    ).status,
    400,
  )
  for (let i = 0; i < 2; i++)
    assert.equal((await post('/run', { sealed: seal(ticket) })).status, 202)
  const status = async () =>
    (await post('/status', { challenge, job: id })).json()
  assert.equal((await status()).bakePercent, 40)
  finishBake()
  const completed = await status()
  assert.equal(completed.stage, '완료')
  assert.equal(completed.bakePercent, undefined)
  assert.deepEqual(calls, [ticket])
})

test('탭이 만든 번호를 이 컴퓨터의 앱이 확인했을 때만 한 번 연결 정보를 준다', async (t) => {
  const key = randomBytes(32)
  const srv = bridge({ key, port: 0 })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => srv.close())
  const post = async (route, body, origin = studioOrigin) => {
    const response = await fetch(
      'http://127.0.0.1:' + srv.address().port + route,
      {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    )
    return [response.status, await response.json()]
  }
  const code = randomBytes(32).toString('hex')
  const proof = createHmac('sha256', key)
    .update('pair ' + code)
    .digest('hex')
  assert.deepEqual(await post('/pair', { code }), [200, {}])
  assert.equal((await post('/approve', { code, proof: 'ab' }))[0], 403)
  assert.equal(
    (await post('/approve', { code, proof: proof.replace(/^./, 'x') }))[0],
    403,
  )
  assert.deepEqual(await post('/pair', { code }), [200, {}])
  assert.equal((await post('/approve', { code, proof }))[0], 200)
  assert.equal((await post('/pair', { code }, 'https://other.example'))[0], 403)
  assert.deepEqual(await post('/pair', { code }), [
    200,
    { key: key.toString('hex') },
  ])
  assert.deepEqual(await post('/pair', { code }), [200, {}])
})

test('스튜디오가 이 버전을 거절하면 실패로 끝내지 않고 새 버전을 찾는다', async (t) => {
  const key = randomBytes(32)
  let refused = 0,
    failed
  const srv = bridge({
    key,
    port: 0,
    run: async () => {
      throw Object.assign(Error('업데이트'), { outdated: true })
    },
    notice: Object.assign(() => undefined, {
      refused: () => {
        refused++
        return new Promise((resolve) => (failed = resolve))
      },
    }),
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => srv.close())
  const id = randomUUID()
  await submit(srv, key, id)
  await srv.afterJobs(() => {})
  const status = async () => {
    const response = await fetch(
      'http://127.0.0.1:' + srv.address().port + '/status',
      {
        method: 'POST',
        headers: { Origin: studioOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ challenge: randomUUID(), job: id }),
      },
    )
    return response.json()
  }
  const { stage, error } = await status()
  assert.match(stage, /업데이트한 뒤/)
  assert.deepEqual([error, refused], [undefined, 1])
  // The tab that asked learns why the update did not work.
  failed('저장 공간이 부족합니다.')
  assert.equal((await status()).error, '저장 공간이 부족합니다.')
})

async function submit(srv, key, id = randomUUID()) {
  const iv = randomBytes(12)
  const aes = createCipheriv('aes-256-gcm', key, iv)
  const ticket =
    studioOrigin + '/api/helper/' + id + '#' + randomBytes(32).toString('hex')
  const sealed = Buffer.concat([
    iv,
    aes.update(ticket),
    aes.final(),
    aes.getAuthTag(),
  ]).toString('base64')
  const response = await fetch(
    'http://127.0.0.1:' + srv.address().port + '/run',
    {
      method: 'POST',
      headers: { Origin: studioOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sealed }),
    },
  )
  assert.equal(response.status, 202)
}

test('다시 시작은 그사이 받은 작업까지 끝낸 뒤에 한다', async (t) => {
  const key = randomBytes(32)
  const done = []
  const finish = []
  const srv = bridge({
    key,
    port: 0,
    run: (ticket) =>
      new Promise((resolve) => finish.push(resolve)).then(() =>
        done.push(ticket),
      ),
  })
  srv.listen(0, '127.0.0.1')
  await once(srv, 'listening')
  t.after(() => srv.close())
  await submit(srv, key)
  const restarted = srv.afterJobs(() => done.length)
  await submit(srv, key)
  finish[0]()
  while (finish.length < 2) await new Promise(setImmediate)
  finish[1]()
  assert.equal(await restarted, 2)
})
