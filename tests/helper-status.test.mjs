import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { registerHooks } from 'node:module'
import test from 'node:test'
import {
  bridgeOrigin,
  olderBridgeOrigins,
  publisherVersion,
} from '../shared/helper-connection.mjs'
import { busy, linkState, pairedStatus } from '../web/studio/helper-status.js'

test('현재 도우미를 우선하고 이전 포트들에는 버전 확인만 보낸다', async () => {
  const secret = randomBytes(32)
  const calls = []
  let current = true
  // v5 is still running here, several releases behind the studio.
  const installed = 'http://127.0.0.1:49732'
  const post = async (origin, route, data) => {
    calls.push({ origin, route, data })
    if (origin !== (current ? bridgeOrigin : installed))
      throw Error('닫힌 포트')
    return {
      proof: createHmac('sha256', secret).update(data.challenge).digest('hex'),
      publisherVersion: origin === bridgeOrigin ? publisherVersion : '4',
    }
  }
  assert.equal(
    (await pairedStatus(secret.toString('hex'), 'job', post)).compatible,
    true,
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0].data.version, publisherVersion)
  current = false
  const legacy = await pairedStatus(secret.toString('hex'), 'job', post)
  assert.equal(legacy.compatible, false)
  assert.equal(legacy.status.publisherVersion, '4')
  const older = calls.slice(1).filter((call) => call.origin !== bridgeOrigin)
  assert.deepEqual(
    older.map((call) => call.origin),
    olderBridgeOrigins,
  )
  for (const call of older) {
    assert.equal(call.route, '/status')
    assert.deepEqual(Object.keys(call.data), ['challenge'])
  }
  assert.equal(
    await pairedStatus(randomBytes(32).toString('hex'), 'job', post),
    null,
  )
})

test('현재 포트라도 버전이 다르면 작업을 보낼 수 없다', async () => {
  const secret = randomBytes(32)
  const result = await pairedStatus(
    secret.toString('hex'),
    undefined,
    async (origin, route, { challenge }) => {
      assert.equal(origin, bridgeOrigin)
      return {
        publisherVersion: '4',
        proof: createHmac('sha256', secret).update(challenge).digest('hex'),
      }
    },
  )
  assert.equal(result.compatible, false)
})

test('응답이 늦은 도우미를 꺼진 도우미와 구분한다', async () => {
  const secret = randomBytes(32).toString('hex')
  const fail = (name) => async () => {
    throw Object.assign(Error(name), { name })
  }
  assert.equal(await pairedStatus(secret, 'job', fail('TimeoutError')), busy)
  assert.equal(await pairedStatus(secret, 'job', fail('TypeError')), null)
})

test('상황마다 편집자가 할 일을 하나로 정한다', () => {
  const base = {
    found: null,
    checked: true,
    secret: 'key',
    permission: 'granted',
    attempt: null,
    system: 'mac',
    browserSupported: true,
  }
  const old = { compatible: false, status: { publisherVersion: '5' } }
  const renewing = (update) => ({ compatible: false, status: { update } })
  const cases = [
    ['ready', { found: { compatible: true }, attempt: 'install' }],
    ['checking', { checked: false }],
    ['off', {}],
    ['off', { permission: undefined }],
    ['starting', { attempt: 'start' }],
    ['missing', { attempt: 'missed' }],
    ['absent', { secret: null }],
    ['absent', { secret: null, permission: 'prompt' }],
    ['pairing', { secret: null, attempt: 'pair' }],
    ['installing', { secret: null, attempt: 'install' }],
    ['outdated', { found: old }],
    ['installing', { found: old, attempt: 'install' }],
    ['updating', { found: renewing({ stage: '확인' }) }],
    ['updating', { attempt: 'update' }],
    ['updateFailed', { found: renewing({ error: '끊김' }), attempt: 'update' }],
    ['permission', { permission: 'prompt' }],
    ['permission', { permission: 'prompt', attempt: 'install' }],
    ['stale', { found: renewing({ studioChanged: true }) }],
    ['unpaired', { secret: null, stranger: true }],
    ['unpaired', { stranger: true, attempt: 'install' }],
    ['pairing', { secret: null, stranger: true, attempt: 'pair' }],
    ['blocked', { permission: 'denied' }],
    ['browser', { browserSupported: false }],
    ['unsupported', { system: null }],
  ]
  for (const [state, facts] of cases)
    assert.equal(linkState({ ...base, ...facts }), state, JSON.stringify(facts))
})

test('준비된 미리보기는 열기만 권하고, 공개한 뒤에는 다시 만들 수 있고, 굽는 동안에는 얼마나 됐는지 보인다', async (t) => {
  // The panel as plain data: what each component was asked to show.
  const stubs = {
    '../ds/index.js': `
      const part = (type) => (o) => ({ type, ...o })
      export const [Badge, Button, Callout, GrowthBar, StatusText, Steps] =
        ['Badge', 'Button', 'Callout', 'GrowthBar', 'StatusText', 'Steps'].map(part)
      export const el = (tag, attrs, ...children) =>
        ({ tag, children, append() {}, replaceChildren() {} })
      export const Popover = ({ content }) => (globalThis.panel = content,
        { element: el('div'), refresh() {}, close() {} })
      export const confirmDialog = async () => true, toast = () => {}`,
    '../ui.js': `
      export const session = { ended: false, subscribe() {} }
      export const api = async (path) =>
        path === 'admin/status' ? globalThis.status : { id: 'live' }`,
    './helper-link.js': `export const system = 'mac'`,
    './preview.js': 'export const previewReview = () => {}',
    './helper-controls.js': `
      export const rememberTask = () => {}
      export const helperControls = () =>
        ({ usable: true, available: true, check: async () => {} })`,
  }
  const hooks = registerHooks({
    resolve: (name, context, next) =>
      /\/web\/studio\/(publish|bake-progress)\.js$/.test(context.parentURL) &&
      stubs[name]
        ? {
            url: 'data:text/javascript,' + encodeURIComponent(stubs[name]),
            shortCircuit: true,
          }
        : next(name, context),
  })
  globalThis.document = { title: '', addEventListener() {} }
  t.after(() => {
    hooks.deregister()
    for (const name of ['document', 'panel', 'status']) delete globalThis[name]
  })
  const { publishControl } = await import('../web/studio/publish.js')
  const buttons = (node) =>
    node?.type === 'Button'
      ? [node.label]
      : (node?.children ?? []).flat().flatMap(buttons)
  for (const helper of [true, false]) {
    const control = publishControl({ helper, revision: () => 'draft' })
    globalThis.status = {
      published: 'live',
      job: { id: 'j', kind: 'review', revision: 'draft', status: '검토 가능' },
    }
    await control.refresh()
    assert.ok(buttons(globalThis.panel()).includes('공개 전 미리보기 열기'))
    assert.ok(!buttons(globalThis.panel()).includes('다시 만들기'))
    globalThis.status = { published: 'draft', job: null }
    await control.refresh()
    assert.ok(buttons(globalThis.panel()).includes('다시 만들기'))
  }
  const baking = publishControl({ helper: false, revision: () => 'draft' })
  globalThis.status = {
    published: 'live',
    job: {
      id: 'j',
      kind: 'review',
      revision: 'draft',
      status: '베이크',
      bakePercent: 34,
      minutesLeft: 8,
    },
  }
  await baking.refresh()
  const shown = JSON.stringify(globalThis.panel())
  assert.match(shown, /조명 굽기 · 34% · 약 8분 남음/)
  assert.match(shown, /"type":"GrowthBar","label":"조명 굽기","percent":34/)
  // Compiling the graphics programs reports nothing for minutes.
  const { job } = globalThis.status
  delete job.bakePercent
  delete job.minutesLeft
  await baking.refresh()
  const starting = JSON.stringify(globalThis.panel())
  assert.match(starting, /처음 구울 때만/)
  assert.match(starting, /"type":"GrowthBar"/)
  assert.doesNotMatch(shown, /처음 구울 때만/)
})
