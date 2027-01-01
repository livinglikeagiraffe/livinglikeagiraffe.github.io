import { test } from 'node:test'
import assert from 'node:assert/strict'
import { followBlendZip } from '../web/studio/blend-zip.js'

const stage = (value) => ({ bake: { id: 'one', stage: value } })
function observe(t, read) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const events = []
  const stop = followBlendZip({
    id: 'one',
    read,
    update: ({ stage }) => events.push(stage),
    finish: ({ bake, review }) => events.push(bake?.stage || review?.id),
    error: (err) => events.push(err.status),
    reconnect: () => events.push('offline'),
  })
  return {
    stop,
    events,
    async tick(ms = 4000) {
      t.mock.timers.tick(ms)
      await Promise.resolve()
    },
  }
}

test('전송된 원본의 상태만 순서대로 읽고 미리보기에서 멈춘다', async (t) => {
  const responses = [
    stage('rendering'),
    stage('packing'),
    { bake: null, review: { id: 'ready' } },
  ]
  const flow = observe(t, async () => responses.shift())
  for (let i = 0; i < 4; i++) await flow.tick()
  assert.deepEqual(flow.events, ['rendering', 'packing', 'ready'])
})

test('일시적 연결 끊김을 다시 확인하고 실패한 작업은 멈춘다', async (t) => {
  let count = 0
  const flow = observe(t, async () => {
    if (count++ === 0) throw new TypeError('offline')
    return stage('failed')
  })
  await flow.tick()
  await flow.tick(8000)
  await flow.tick(30000)
  assert.equal(count, 2)
  assert.deepEqual(flow.events, ['offline', 'failed'])
})

test('취소 확인을 여는 동안 늦게 온 상태로 화면을 바꾸지 않는다', async (t) => {
  let resolve, pending
  const flow = observe(t, (signal) => {
    pending = signal
    return new Promise((yes) => {
      resolve = yes
    })
  })
  await flow.tick()
  flow.stop()
  assert.ok(pending.aborted)
  resolve(stage('packing'))
  await flow.tick(30000)
  assert.deepEqual(flow.events, [])
})

test('관리자 권한이 끝나면 재로그인 전까지 확인을 중지한다', async (t) => {
  const flow = observe(t, async () => {
    throw Object.assign(Error(), { status: 401 })
  })
  await flow.tick()
  await flow.tick(30000)
  assert.deepEqual(flow.events, [401])
})
