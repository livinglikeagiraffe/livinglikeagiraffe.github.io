import { prepare } from '../world/blend-zip/runner.mjs'
import { roomLayer } from '../shared/room-layers.mjs'
import { archive } from './zip-fixture.mjs'
import {frame as bakeFrame,items as bakeItems,rooms as bakeRooms} from './baked-fixture.mjs'
import { job as bakedJob } from './baked-fixture.mjs'
import { webPackageFixture } from './web-package-fixture.mjs'
import { webModelBody } from '../web/studio/web-model-upload.js'
import { riggedGiraffe, giraffeMotion } from './giraffe-fixture.mjs'
import { characterListing } from '../cloud/characters.mjs'
import { castAvailable } from '../cloud/character-delivery.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { onRequest } from '../functions/api/[[path]].js'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import { Buffer } from 'node:buffer'
import {
  asset,
  commit,
  complete,
  listVersions,
  nameVersion,
  readVersion,
  reviewed,
  saveDraft,
  sweepLargeFiles,
  useLargeFiles,
  world,
} from '../cloud/state.mjs'
import { publisherVersion } from '../shared/helper-connection.mjs'
import { validateResult } from '../cloud/glb.mjs'
import { workFor } from '../cloud/review-job.mjs'
import { buildCharacter } from '../server/build-character.mjs'
import { fakeBlender } from './fake-blender.mjs'

function store(state) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec(
    fs.readFileSync(new URL('../cloud/schema.sql', import.meta.url), 'utf8'),
  )
  sqlite.prepare('INSERT INTO world VALUES(1,0,?)').run(JSON.stringify(state))
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql)
      const query = {
        args: [],
        bind(...args) {
          this.args = args
          return this
        },
        first(column) {
          const row = statement.get(...this.args)
          return column ? row?.[column] : row
        },
        all() {
          return { results: statement.all(...this.args) }
        },
        run() {
          return { meta: statement.run(...this.args) }
        },
      }
      return query
    },
    batch(statements) {
      sqlite.exec('BEGIN')
      try {
        const results = statements.map((s) => s.run())
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
}

test('stale helper cannot upload bytes or change a publication, review approves only its draft', async () => {
  const state = {
    draft: { id: 'edit' },
    published: { id: 'live', asset: 'old' },
    job: { id: 'job', kind: 'review', revision: 'edit', token: 'single-job' },
  }
  const db = store(state)
  const first = complete(state, 'ready')
  await commit(db, 0, first, {
    name: 'baked/ready',
    bytes: Buffer.from('ready'),
  })
  await assert.rejects(
    commit(db, 0, complete(state, 'late'), {
      name: 'baked/late',
      bytes: Buffer.from('late'),
    }),
    { status: 409 },
  )
  await assert.rejects(asset(db, 'baked/late'), { status: 404 })
  const saved = await world(db)
  assert.equal(saved.state.published.id, 'live')
  assert.equal(await (await asset(db, 'baked/ready')).text(), 'ready')
  assert.equal(reviewed(saved.state, 'job').asset, 'ready')
  assert.throws(
    () => reviewed({ ...saved.state, draft: { id: 'changed' } }, 'job'),
    { status: 409 },
  )
  assert.equal(saved.state.job.token, undefined)
})

test('only a helper with the current material converter can start or submit a render', async () => {
  const draft = {
    id: 'edit',
    model: 'initial',
    layout: { items: [], lights: [], pages: [] },
  }
  const job = {
    id: 'job',
    kind: 'review',
    revision: draft.id,
    token: 'job-secret',
    deadline: Date.now() + 60000,
  }
  const db = store({ draft, published: draft, job })
  db.prepare('INSERT INTO settings VALUES(?,?)')
    .bind('catalog/initial', JSON.stringify({ rooms: [] }))
    .run()
  const send = (action, version) =>
    onRequest({
      env: { STUDIO: db },
      params: { path: ['helper', job.id, action] },
      request: new Request('https://studio.test/api/helper/job/' + action, {
        method: action === 'start' ? 'POST' : 'PUT',
        headers: {
          Authorization: 'Bearer ' + job.token,
          'X-Publisher-Version': version,
        },
      }),
    })
  for (const action of ['start', 'result', 'blend'])
    assert.equal((await send(action, '3')).status, 409)
  assert.deepEqual((await world(db)).state.job, job)
  assert.equal((await send('start', publisherVersion)).status, 200)
})

function glb(doc) {
  const text = Buffer.from(JSON.stringify(doc))
  const padded = Math.ceil(text.length / 4) * 4
  const bytes = Buffer.alloc(28 + padded + 4)
  bytes.write('glTF')
  bytes.writeUInt32LE(2, 4)
  bytes.writeUInt32LE(bytes.length, 8)
  bytes.writeUInt32LE(padded, 12)
  bytes.write('JSON', 16)
  bytes.fill(32, 20, 20 + padded)
  text.copy(bytes, 20)
  bytes.writeUInt32LE(4, 20 + padded)
  bytes.writeUInt32LE(0x004e4942, 24 + padded)
  return bytes
}

test('시드로 저장한 32KiB 조각도 검토에 쓸 수 있고 일부가 유실되면 다시 준비한다', async () => {
  const db = store({})
  const bytes = glb({ asset: { version: '2.0' }, extras: { padding: 'a'.repeat(100000) } })
  const name = 'character/seed.glb'
  const cast = { files: ['seed'] }
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    db.prepare('INSERT INTO files VALUES(?,?,?)')
      .bind(name, offset / 32768, bytes.subarray(offset, offset + 32768).toString('base64'))
      .run()
  }
  assert.equal(await castAvailable(db, cast), true)
  db.prepare('DELETE FROM files WHERE name=? AND part=1').bind(name).run()
  assert.equal(await castAvailable(db, cast), false)
})

test('cloud accepts embedded meshopt buffer and rejects external images and wrong identities', () => {
  const doc = {
    asset: { version: '2.0' },
    meshes: [{}],
    buffers: [
      { byteLength: 4 },
      {
        byteLength: 32,
        extensions: { EXT_meshopt_compression: { fallback: true } },
      },
    ],
    nodes: [{ extras: { roomId: 'room' } }],
  }
  const check = (d) => validateResult(glb(d), [{ id: 'room' }], [])
  check(doc)
  assert.throws(() =>
    check({ ...doc, images: [{ uri: 'https://example.com/image' }] }),
  )
  assert.throws(() => check({ ...doc, nodes: [] }))
})

test('review keeps its editable Blender file and drops an abandoned candidate atomically', async () => {
  const id = 'bf18ae71-d251-4f65-a2b7-329007a6cb22'
  const base = {
    draft: { id: 'draft', model: 'initial' },
    published: { id: 'live', model: 'initial', asset: 'old' },
    job: {
      kind: 'review',
      revision: 'draft',
      id: 'job',
      blend: 'blend/current',
    },
  }
  const db = store(base)
  await commit(db, 0, base, {
    name: 'blend/current',
    bytes: Buffer.from('editable'),
  })
  const inspecting = { ...base, incoming: { id } }
  await commit(db, 1, inspecting, {
    name: 'source/' + id,
    bytes: Buffer.from('artist'),
  })
  await assert.rejects(commit(db, 1, base), { status: 409 })
  assert.equal(await (await asset(db, 'source/' + id)).text(), 'artist')
  const ready = complete(base, 'output')
  await commit(db, 2, ready)
  assert.equal(reviewed((await world(db)).state, 'job').blend, 'blend/current')
  assert.equal(await (await asset(db, 'blend/current')).text(), 'editable')
  await assert.rejects(asset(db, 'source/' + id), { status: 404 })
})

test('버전과 초안 변경은 함께 저장되며 보관 중인 Blender 모델을 정리하지 않는다', async () => {
  const model = '08010100-0000-4000-8000-000000000000'
  const draft = { id: 'old', model, layout: { items: ['bench'] } }
  const published = { id: 'live', model: 'initial', layout: {} }
  const db = store({ draft, published })
  for (const type of ['source', 'editor'])
    await commit(
      db,
      (await world(db)).version,
      { draft, published },
      {
        name: type + '/' + model,
        bytes: Buffer.from(type),
      },
    )
  await commit(db, (await world(db)).version, { draft, published }, null, {
    name: 'catalog/' + model,
    value: '{}',
  })
  const start = await world(db)
  const named = await nameVersion(db, start, 'old', '  원래 배치  ')
  assert.equal(named.title, '원래 배치')
  assert.deepEqual(await nameVersion(db, start, 'old', '원래 배치'), named)
  assert.deepEqual(await world(db), start)
  const next = await saveDraft(db, start, 'old', 'new', {}, 'import')
  await assert.rejects(saveDraft(db, start, 'old', 'stale', {}, 'restore'), {
    status: 409,
  })
  await assert.rejects(nameVersion(db, start, 'old', '늦은 저장'), {
    status: 409,
  })
  const records = await listVersions(db)
  assert.deepEqual(records.map((v) => v.kind).sort(), [
    'day',
    'import',
    'named',
  ])
  for (const entry of records)
    assert.deepEqual(await readVersion(db, entry.id), draft)
  for (const type of ['source', 'editor'])
    assert.equal(await (await asset(db, type + '/' + model)).text(), type)
  assert.ok(
    await db
      .prepare('SELECT value FROM settings WHERE name=?')
      .bind('catalog/' + model)
      .first(),
  )
  const restored = await saveDraft(
    db,
    await world(db),
    next.id,
    draft.model,
    draft.layout,
    'restore',
  )
  assert.notEqual(restored.id, draft.id)
  const versions = await listVersions(db)
  assert.deepEqual(
    await readVersion(db, versions.find((r) => r.kind === 'restore').id),
    next,
  )
  assert.equal(versions.filter((r) => r.kind === 'day').length, 1)
  assert.deepEqual((await world(db)).state.published, published)
})

test('하루 시작점은 서울 자정 이후 첫 변경에서만 생성된다', async () => {
  const { changeDraft } = await import('../server/draft-versions.mjs')
  const initial = { draft: { id: 'start', model: 'initial', layout: {} } }
  const edit = (state, iso) =>
    changeDraft(state, state.draft.id, 'initial', {}, undefined, new Date(iso))
  const first = edit(initial, '2026-11-23T14:59:00Z')
  assert.equal(first.records[0].revision, 'start')
  const same = edit(first.next, '2026-11-23T14:59:59Z')
  assert.deepEqual(same.records, [])
  const nextDay = edit(same.next, '2026-11-23T15:00:00Z')
  assert.equal(nextDay.next.editDay, '2026-11-24')
  assert.equal(nextDay.records[0].revision, same.next.draft.id)
})

test('클라우드의 버전 미리보기와 복원은 버전 자체의 모델과 카탈로그를 사용한다', async () => {
  const draft = {
    id: 'before',
    model: 'initial',
    layout: { items: [], pages: [], spots: [] },
  }
  const db = store({ draft, published: draft })
  const token = 'a'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  for (const model of ['initial', 'replacement'])
    db.prepare('INSERT INTO settings VALUES(?,?)')
      .bind(
        'catalog/' + model,
        JSON.stringify({
          rooms: [{ id: model, label: model }],
          items: [],
        }),
      )
      .run()
  const request = (route, body, authorized = true) =>
    onRequest({
      env: { STUDIO: db },
      params: { path: route.split('/') },
      request: new Request('https://studio.test/api/' + route, {
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
        headers: authorized ? { Cookie: 'riragi=' + token } : {},
      }),
    })
  const record = await (
    await request('admin/versions', { revision: 'before', name: '원본' })
  ).json()
  const current = await saveDraft(
    db,
    await world(db),
    'before',
    'replacement',
    draft.layout,
    'import',
  )
  const route = 'admin/versions/' + record.id
  const preview = await (await request(route)).json()
  assert.equal(preview.rooms[0].id, 'initial')
  assert.equal(
    (await request(preview.asset.slice(5), undefined, false)).status,
    401,
  )
  db.prepare('INSERT INTO files VALUES(?,?,?)')
    .bind('editor/initial', 0, Buffer.from('model').toString('base64'))
    .run()
  assert.equal(await (await request(preview.asset.slice(5))).text(), 'model')
  assert.equal(
    (await request(route + '/restore', { revision: 'before' })).status,
    409,
  )
  const result = await request(route + '/restore', { revision: current.id })
  assert.equal(result.status, 200)
  assert.deepEqual((await result.json()).rooms, preview.rooms)
  assert.equal((await world(db)).state.published.id, 'before')
})

test('운영 자료실에서 별도 모델과 동작을 등록하고 공개 승인된 파일만 방문자가 읽는다', async () => {
  const draft = {
    id: 'draft',
    model: 'initial',
    layout: { items: [], spots: [], pages: [] },
  }
  const db = store({ draft, published: { ...draft, id: 'live' } })
  db.prepare('INSERT INTO settings VALUES(?,?)')
    .bind('catalog/initial', JSON.stringify({ rooms: [], items: [] }))
    .run()
  const token = 'c'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  const request = (route, method = 'GET', body, auth = true) =>
    onRequest({
      env: { STUDIO: db },
      params: { path: route.split('/') },
      request: new Request('https://studio.test/api/' + route, {
        method,
        headers: {
          ...(auth && { cookie: 'riragi=' + token }),
          'Content-Type': Buffer.isBuffer(body)
            ? 'application/octet-stream'
            : 'application/json',
        },
        body,
      }),
    })
  const model = Buffer.from(await riggedGiraffe()),
    walk = Buffer.from(await giraffeMotion('Walk'))
  const models = 'admin/characters/models',
    motions = 'admin/characters/motions'
  assert.equal((await request(models, 'POST', model, false)).status, 401)
  assert.equal((await request(models, 'POST', walk)).status, 422)
  const upload = await request(models, 'POST', model)
  assert.equal(upload.status, 200)
  const { id, library } = await upload.json()
  assert.equal(library.models[0].joints, 3)
  const clip = (
    await (await request(motions, 'POST', walk)).json()
  ).motions.find((m) => !m.model)
  assert.ok(clip.matched[id] > 0)
  const ref = {
    id: 'giraffe',
    model: id,
    motion: clip.id + '/' + clip.clips[0].name,
  }
  const { state, version } = await world(db)
  state.draft.layout.characters = [ref]
  await commit(db, version, state)
  assert.equal((await request(models + '/' + id, 'DELETE')).status, 409)
  assert.equal((await request(motions + '/' + clip.id, 'DELETE')).status, 409)
  const publicFile = 'world/characters/' + clip.id + '.glb'
  assert.equal((await request(publicFile, 'GET', undefined, false)).status, 404)
  const review = await request(
    'admin/reviews',
    'POST',
    JSON.stringify({ revision: draft.id }),
  )
  assert.equal(review.status, 202)
  const saved = await world(db)
  const ready = complete(saved.state, 'asset')
  const snap = reviewed(ready, ready.job.id)
  assert.deepEqual(new Set(snap.cast.files), new Set([id, clip.id]))
  await commit(db, saved.version, ready)
  assert.equal(
    (await request('admin/reviews/' + ready.job.id + '/publish', 'POST'))
      .status,
    200,
  )
  assert.deepEqual(
    Buffer.from(
      await (await request(publicFile, 'GET', undefined, false)).arrayBuffer(),
    ),
    walk,
  )
  assert.equal(
    (await (await request('world', 'GET', undefined, false)).json()).characters
      .base,
    '/api/world/characters/',
  )
})

test('퇴역한 원격 자료는 이전 배치가 참조할 때만 자료 목록에 복구한다', async () => {
  const db = store({ draft: {}, published: {} })
  const active = {
    models: [{ id: 'biped' }],
    motions: [{ id: 'walk' }],
    fallback: 'biped',
  }
  const archive = {
    models: [{ id: 'riragi' }],
    motions: [{ id: 'riragi' }, { id: 'old-walk' }],
  }
  for (const [key, value] of [
    ['characters', active],
    ['character-archive', archive],
  ]) {
    db.prepare('INSERT INTO settings VALUES(?,?)')
      .bind(key, JSON.stringify(value))
      .run()
  }
  assert.deepEqual(await characterListing(db), active)
  const restored = await characterListing(db, {
    characters: [{ model: 'riragi' }],
    defaults: { character: { motion: 'riragi/LookAround' } },
  })
  assert.deepEqual(
    restored.models.map((m) => m.id),
    ['biped', 'riragi'],
  )
  assert.deepEqual(
    restored.motions.map((m) => m.id),
    ['walk', 'riragi'],
  )
})

test('도우미가 만든 전달 파일만 검토·발행하고 기존 동작 ID와 직전 공개본을 유지한다', async () => {
  const { publish } = await import('../helper/publish.mjs')
  const draft = {
    id: 'edit',
    model: 'initial',
    layout: { items: [], spots: [], pages: [], characters: [] },
  }
  const db = store({
    draft,
    published: { ...draft, id: 'previous', asset: 'original' },
  })
  db.prepare('INSERT INTO settings VALUES(?,?)')
    .bind('catalog/initial', JSON.stringify({ rooms: [], items: [] }))
    .run()
  const token = 'a'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  const origin = 'http://127.0.0.1'
  const dispatch = (req) =>
    onRequest({
      env: { STUDIO: db },
      params: { path: new URL(req.url).pathname.slice(5).split('/') },
      request: req,
    })
  const admin = (path, method = 'GET', body) =>
    dispatch(
      new Request(origin + '/api/admin/' + path, {
        method,
        body,
        headers: {
          Cookie: 'riragi=' + token,
          'Content-Type':
            typeof body === 'string'
              ? 'application/json'
              : 'application/octet-stream',
        },
      }),
    )
  const { id } = await (
    await admin(
      'characters/models',
      'POST',
      await riggedGiraffe({ wear: true }),
    )
  ).json()
  const queued = (await world(db)).state.characterBuild
  assert.equal(queued.status, '대기')
  assert.equal(queued.recipes.length, 2)
  const visible = (await (await admin('status')).json()).characterBuild
  assert.deepEqual(visible, { id: queued.id, status: '대기' })
  const prep = await (await admin('characters/prepare', 'POST', '{}')).json()
  const originalFetch = globalThis.fetch
  try {
    assert.equal(prep.id, queued.id)
    let inserted = false
    // Register another file after the first helper has claimed its immutable list.
    globalThis.fetch = async (url, options) => {
      const response = await dispatch(new Request(url, options))
      if (!inserted && String(url).endsWith('/start') && response.ok) {
        inserted = true
        const uploaded = await admin('characters/imports', 'POST', await giraffeMotion('Stretch'))
        assert.equal(uploaded.status, 200)
        assert.equal((await world(db)).state.characterBuild.id, queued.id)
      }
      return response
    }
    await publish(prep.ticket, { local: true, onStage: () => {} })
    const next = (await world(db)).state.characterBuild
    assert.notEqual(next.id, queued.id)
    assert.equal(next.recipes.length, 1)
    const follow = await (await admin('characters/prepare','POST','{}')).json()
    await publish(follow.ticket, { local: true, onStage: () => {} })
    const library = await (await admin('characters')).json()
    const file = 'character/' + library.models[0].display.file + '.glb'
    db.prepare('UPDATE files SET content=substr(content,1,24) WHERE name=? AND part=0').bind(file).run()
    const repair = await (await admin('characters/prepare','POST','{}')).json()
    assert.ok(repair.ticket)
    assert.equal((await world(db)).state.characterBuild.recipes.length, 1)
    await publish(repair.ticket, { local: true, onStage: () => {} })
  } finally {
    globalThis.fetch = originalFetch
  }
  assert.deepEqual(
    await (await admin('characters/prepare', 'POST', '{}')).json(),
    { ready: true },
  )
  const editor = await (await admin('characters')).json()
  assert.equal(editor.models[0].file, id)
  assert.notEqual(editor.models[0].display.file, id)
  assert.notEqual(editor.motions.find((m) => m.id === id).display.file, id)
  const current = await world(db)
  current.state.draft.layout.characters = [
    { id: 'a', model: id, wear: [], motion: id + '/Idle' },
  ]
  await commit(db, current.version, current.state)
  await admin('reviews', 'POST', JSON.stringify({ revision: 'edit' }))
  const {
    state: { job },
  } = await world(db)
  const headers = {
    Authorization: 'Bearer ' + job.token,
    'X-Publisher-Version': publisherVersion,
  }
  const helper = (action, method, body) =>
    dispatch(
      new Request(origin + '/api/helper/' + job.id + '/' + action, {
        method,
        body,
        headers,
      }),
    )
  const start = await (await helper('start', 'POST')).json()
  headers['X-Publisher-Attempt'] = start.attempt
  assert.equal((await helper('characters/unplanned/source', 'GET')).status, 403)
  assert.equal(
    (await helper('blend', 'PUT', Buffer.from('BLENDER-v402' + ' '.repeat(80))))
      .status,
    200,
  )
  const worldBytes = glb({
    asset: { version: '2.0' },
    meshes: [{}],
    nodes: [],
    buffers: [{ byteLength: 4 }],
  })
  assert.notEqual((await helper('result', 'PUT', worldBytes)).status, 200)
  for (const { key, recipe } of start.characters) {
    const route = 'characters/' + key
    const source = new Uint8Array(
      await (await helper(route + '/source', 'GET')).arrayBuffer(),
    )
    const bytes = await buildCharacter(source, recipe)
    assert.equal(
      (await helper(route + '/result', 'PUT', worldBytes)).status,
      422,
    )
    assert.equal((await helper(route + '/result', 'PUT', bytes)).status, 200)
  }
  assert.equal((await helper('result', 'PUT', worldBytes)).status, 200)
  const review = await (await admin('reviews/' + job.id)).json()
  const cast = review.characters
  assert.equal(cast.models[id].wearables.length, 0)
  assert.ok(cast.motionFiles[id])
  assert.ok(!cast.files.includes(id))
  assert.equal(
    (await admin('reviews/' + job.id + '/publish', 'POST')).status,
    200,
  )
  assert.deepEqual((await world(db)).state.published.cast.files, cast.files)
  await admin('restore', 'POST')
  assert.equal((await world(db)).state.published.asset, 'original')
  const updated = await world(db)
  updated.state.draft = { ...updated.state.draft, id: 'outfit-only' }
  updated.state.draft.layout.characters[0].wear = ['cape']
  await commit(db, updated.version, updated.state)
  assert.equal(
    (
      await admin(
        'reviews',
        'POST',
        JSON.stringify({ revision: 'outfit-only' }),
      )
    ).status,
    202,
  )
  const fresh = (await world(db)).state.job
  const retryHeaders = {
    Authorization: 'Bearer ' + fresh.token,
    'X-Publisher-Version': publisherVersion,
  }
  const reuse = (action, method, body) =>
    dispatch(
      new Request(origin + '/api/helper/' + fresh.id + '/' + action, {
        method,
        body,
        headers: retryHeaders,
      }),
    )
  const info = await (await reuse('start', 'POST')).json()
  assert.equal(info.reuseLighting, true)
  retryHeaders['X-Publisher-Attempt'] = info.attempt
  assert.equal((await reuse('reuse', 'POST')).status, 409)
  for (const { key, recipe } of info.characters) {
    const file = 'characters/' + key
    const source = new Uint8Array(
      await (await reuse(file + '/source', 'GET')).arrayBuffer(),
    )
    assert.equal(
      (
        await reuse(
          file + '/result',
          'PUT',
          await buildCharacter(source, recipe),
        )
      ).status,
      200,
    )
  }
  await reuse('blend', 'PUT', Buffer.from('BLENDER-v402' + ' '.repeat(90)))
  assert.equal((await reuse('reuse', 'POST')).status, 200)
  assert.equal(
    (await world(db)).state.job.asset,
    (await world(db)).state.previous.asset,
  )
  const reviewedFile = (await world(db)).state.job.cast.models[id].file
  db.prepare('DELETE FROM files WHERE name=?').bind('character/' + reviewedFile + '.glb').run()
  assert.equal((await admin('reviews/' + fresh.id + '/publish', 'POST')).status, 409)
  assert.equal((await world(db)).state.job.status, '실패')
  const rebuilt = await (await admin('reviews', 'POST', JSON.stringify({revision:'outfit-only'}))).json()
  assert.notEqual(rebuilt.job, fresh.id)

  // The helper baking for the editor keeps asking whether it still should.
  const { token: secret } = (await world(db)).state.job
  const attempt = {}
  const baking = (action, method = 'GET') =>
    dispatch(
      new Request(origin + '/api/helper/' + rebuilt.job + '/' + action, {
        method,
        headers: {
          Authorization: 'Bearer ' + secret,
          'X-Publisher-Version': publisherVersion,
          ...attempt,
        },
      }),
    )
  const waiting = (await world(db)).state.job.deadline
  attempt['X-Publisher-Attempt'] = (await (await baking('start', 'POST')).json()).attempt
  assert.ok((await world(db)).state.job.deadline > waiting + 3600000)
  assert.equal((await baking('wanted')).status, 200)
  const cancel = (job) => admin('reviews/cancel', 'POST', JSON.stringify({ job }))
  await cancel(fresh.id)
  assert.equal((await baking('wanted')).status, 200)
  await cancel(rebuilt.job)
  assert.equal((await baking('wanted')).status, 403)
  assert.equal((await world(db)).state.job.status, '취소')
  assert.equal((await world(db)).state.job.token, undefined)
})

// A studio with one lamp, its editor and the helper that takes its jobs.
async function bakery(files) {
  const lamp = {
    id: 'l',
    room: 'r',
    position: [0, 1, 0],
    label: '등',
    color: '#ffffff',
    energy: 1,
  }
  const draft = {
    id: 'one',
    model: 'initial',
    layout: { items: [], spots: [], lights: [lamp], pages: [], characters: [] },
  }
  const db = store({
    draft,
    published: { ...draft, id: 'live', asset: 'old' },
    job: null,
  })
  db.prepare('INSERT INTO settings VALUES(?,?)')
    .bind('catalog/initial', JSON.stringify({ rooms: [], items: [] }))
    .run()
  const token = 'e'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  const origin = 'https://studio.test'
  const send = (route, method, body, headers) =>
    onRequest({
      env: { STUDIO: db, FILES: files },
      params: { path: route.split('/') },
      request: new Request(origin + '/api/' + route, {
        method,
        body,
        headers,
        duplex: 'half',
      }),
    })
  const login = { Cookie: 'riragi=' + token, Origin: origin }
  const admin = async (route, method, body) =>
    (
      await send(
        'admin/' + route,
        method,
        body instanceof Uint8Array ? body : body && JSON.stringify(body),
        {
          ...login,
          'Content-Type':
            body instanceof Uint8Array
              ? 'application/octet-stream'
              : 'application/json',
        },
      )
    ).json()
  const state = async () => (await world(db)).state
  const edit = async (layout) => {
    const current = await world(db)
    const { id } = current.state.draft
    await saveDraft(db, current, id, 'initial', {
      ...current.state.draft.layout,
      ...layout,
    })
  }
  const prepare = async () => {
    const answer = await admin('reviews', 'POST', {
      revision: (await state()).draft.id,
    })
    assert.ok(answer.job, answer.error)
    return answer.job
  }
  const helper = async (id, version = publisherVersion) => {
    const headers = {
      Authorization: 'Bearer ' + (await state()).job.token,
      'X-Publisher-Version': version,
    }
    const raw = (action, method, body) =>
      send('helper/' + id + '/' + action, method, body, headers)
    const ask = async (action, method, body) => {
      const answer = await (await raw(action, method, body)).json()
      if (answer.attempt) headers['X-Publisher-Attempt'] = answer.attempt
      return answer
    }
    // Everything the helper does once it took the job.
    const round = async () => {
      const start = await ask('start', 'POST')
      if (start.error) return start
      for (const { key, recipe } of start.characters) {
        const file = 'characters/' + key
        const source = new Uint8Array(
          await (await raw(file + '/source', 'GET')).arrayBuffer(),
        )
        await ask(file + '/result', 'PUT', await buildCharacter(source, recipe))
      }
      await ask('blend', 'PUT', blend)
      const end = start.reuseLighting
        ? await ask('reuse', 'POST')
        : await ask('result', 'PUT', baked)
      return { ...end, reused: start.reuseLighting }
    }
    return { ask, round, headers }
  }
  const blend = Buffer.from('BLENDER-v402' + ' '.repeat(80))
  const baked = glb({
    asset: { version: '2.0' },
    meshes: [{}],
    nodes: [],
    buffers: [{ byteLength: 4 }],
  })
  return {
    ...{ db, lamp, send, login, admin, state, edit, prepare, helper },
    ...{ blend, baked },
  }
}

test('조명과 관계없는 수정은 굽기를 이어 가고 끝난 조명을 다시 쓴다', async () => {
  const { lamp, admin, state, edit, prepare, helper, blend, baked } =
    await bakery()
  const id = await prepare()
  const { ask } = await helper(id)
  assert.equal((await ask('start', 'POST')).snapshot.id, 'one')
  await edit({ pages: [{ id: 'p', title: '오타를 고친 글' }] })
  assert.deepEqual(await ask('wanted', 'GET'), { ok: true })
  await ask('blend', 'PUT', blend)
  assert.deepEqual(await ask('result', 'PUT', baked), { again: true })
  // The second round packs the new draft with the light that was baked.
  const again = await ask('start', 'POST')
  assert.equal(again.reuseLighting, true)
  assert.equal(again.snapshot.layout.pages[0].title, '오타를 고친 글')
  // It fails, but the light stays: the next attempt only packs again.
  await ask('fail', 'POST', JSON.stringify({ error: '끊김' }))
  assert.equal((await admin('status')).baked, true)
  const second = await prepare()
  assert.deepEqual(await (await helper(second)).round(), {
    ok: true,
    reused: true,
  })
  const { draft: current } = await state()
  assert.equal(reviewed(await state(), second).id, current.id)

  // Editing or cancelling after it finished does not ask for a new bake either.
  await edit({ pages: [] })
  await assert.rejects(async () => reviewed(await state(), second))
  await admin('reviews/cancel', 'POST', { job: await prepare() })
  assert.equal((await state()).job.status, '취소')
  assert.equal((await (await helper(await prepare())).round()).reused, true)

  await prepare()
  await edit({ lights: [{ ...lamp, energy: 2 }] })
  assert.equal((await state()).job, null)
  assert.equal((await admin('status')).baked, false)
})

test('굽기를 기다리거나 이어받는 동안 바뀐 캐릭터도 빠짐없이 공개한다', async () => {
  const { lamp, admin, state, edit, prepare, helper } = await bakery()
  const { id: model } = await admin(
    'characters/models',
    'POST',
    await riggedGiraffe({ wear: true }),
  )
  const character = { id: 'a', model, wear: [], motion: model + '/Idle' }
  // Placed while the helper is still being installed.
  const id = await prepare()
  await edit({ characters: [character] })
  assert.equal((await (await helper(id)).round()).ok, true)
  assert.deepEqual(Object.keys((await state()).job.cast.models), [model])

  // Dressed during the bake, which another helper then takes over.
  await edit({ lights: [{ ...lamp, energy: 3 }] })
  const next = await prepare()
  await (await helper(next)).ask('start', 'POST')
  await edit({ characters: [{ ...character, wear: ['cape'] }] })
  assert.equal((await (await helper(next)).round()).ok, true)
  const { job, draft } = await state()
  assert.equal(job.status, '검토 가능')
  assert.equal(job.revision, draft.id)
})

test('굽는 동안 스튜디오가 배포되어도 시작한 도우미가 끝낸다', async () => {
  const { db, state, edit, prepare, helper, blend, baked } = await bakery()
  const id = await prepare()
  // What the studio of the older release had recorded for its helper.
  const { ask } = await helper(id, 'older')
  assert.equal((await ask('start', 'POST')).outdated, true)
  assert.equal((await state()).job.status, '대기')
  const current = await world(db)
  const { draft } = current.state
  await commit(db, current.version, {
    ...current.state,
    job: {
      ...current.state.job,
      ...(await workFor(db, current.state, 'older')),
      version: 'older',
      attempt: 'mine',
      status: '베이크',
    },
  })
  const running = await helper(id, 'older')
  running.headers['X-Publisher-Attempt'] = 'mine'
  await edit({ pages: [{ id: 'p', title: '글' }] })
  assert.notEqual((await state()).draft.id, draft.id)
  assert.deepEqual(await running.ask('wanted', 'GET'), { ok: true })
  await running.ask('blend', 'PUT', blend)
  assert.deepEqual(await running.ask('result', 'PUT', baked), { again: true })
  assert.deepEqual(await running.round(), { ok: true, reused: true })
})

// An upload that takes a while; `during` happens after the studio began reading.
function slowly(bytes, during) {
  const middle = bytes.length >> 1
  let begun = false
  return new ReadableStream(
    {
      async pull(stream) {
        if (!begun) {
          begun = true
          return stream.enqueue(new Uint8Array(bytes.subarray(0, middle)))
        }
        await during()
        stream.enqueue(new Uint8Array(bytes.subarray(middle)))
        stream.close()
      },
    },
    { highWaterMark: 0 },
  )
}

test('올리는 동안 자동 저장되어도 결과를 받고, 무효가 된 작업만 거절한다', async (t) => {
  const bucket = memoryBucket()
  const stored = []
  const put = bucket.put
  bucket.put = (name, bytes) => {
    stored.push(name)
    return put(name, bytes)
  }
  t.after(() => useLargeFiles(null))
  const { db, lamp, admin, state, edit, prepare, helper, blend, baked } =
    await bakery(bucket)
  const { id: model } = await admin(
    'characters/models',
    'POST',
    await riggedGiraffe(),
  )
  await edit({ characters: [{ id: 'a', model, wear: [], motion: model + '/Idle' }] })
  let saves = 0
  const save = () => edit({ pages: [{ id: 'p', title: '글 ' + ++saves }] })

  const id = await prepare()
  const { ask, headers } = await helper(id)
  const { characters } = await ask('start', 'POST')
  assert.ok(characters.length)
  for (const { key, recipe } of characters) {
    const file = await asset(db, 'character/' + recipe.source + '.glb')
    const bytes = await buildCharacter(new Uint8Array(await file.arrayBuffer()), recipe)
    assert.deepEqual(
      await ask('characters/' + key + '/result', 'PUT', slowly(Buffer.from(bytes), save)),
      { ok: true },
    )
  }
  assert.deepEqual(await ask('blend', 'PUT', slowly(blend, save)), { ok: true })
  // Running again on the new state does not send the large file twice.
  assert.equal(stored.length, 1)
  assert.deepEqual(await ask('result', 'PUT', slowly(baked, save)), { again: true })
  assert.equal((await state()).draft.layout.pages[0].title, '글 ' + saves)
  assert.equal((await state()).job.id, id)

  // Someone else took the job over, changed the light or cancelled meanwhile.
  await ask('start', 'POST')
  const mine = headers['X-Publisher-Attempt']
  assert.match(
    (
      await ask('blend', 'PUT', slowly(blend, async () => {
        await (await helper(id)).ask('start', 'POST')
      }))
    ).error,
    /이어받았습니다/,
  )
  assert.notEqual((await state()).job.attempt, mine)
  const second = await helper(id)
  await second.ask('start', 'POST')
  const late = slowly(blend, () => edit({ lights: [{ ...lamp, energy: 5 }] }))
  assert.match((await second.ask('blend', 'PUT', late)).error, /장면이 바뀌었습니다/)
  assert.equal((await state()).job, null)
  const third = await prepare()
  const cancelled = await helper(third)
  await cancelled.ask('start', 'POST')
  const stop = slowly(blend, () => admin('reviews/cancel', 'POST', { job: third }))
  assert.ok((await cancelled.ask('blend', 'PUT', stop)).error)
  assert.equal((await state()).job.status, '취소')
})

test('관리자가 올리는 파일도 그사이의 자동 저장과 겹쳐 버려지지 않는다', async () => {
  const { send, state, edit, blend, login } = await bakery()
  const save = () => edit({ pages: [{ id: 'p', title: '글' }] })
  const response = await send('admin/upload', 'POST', slowly(blend, save), login)
  assert.equal(response.status, 202)
  assert.equal((await state()).incoming.id, (await response.json()).id)
  assert.equal((await state()).draft.layout.pages[0].title, '글')
})

test('직전 공개본 복원은 초안의 미리보기 작업을 그대로 두고 바로 발행만 멈춘다', async () => {
  const { db, admin, state, prepare, helper } = await bakery()
  const first = await prepare()
  await (await helper(first)).round()
  await admin('reviews/' + first + '/publish', 'POST')
  // What was published is not the public scene any more.
  await admin('restore', 'POST')
  assert.equal((await state()).published.id, 'live')
  assert.equal((await state()).job, null)

  const id = await prepare()
  const { ask, headers } = await helper(id)
  await ask('start', 'POST')
  await admin('restore', 'POST')
  assert.equal((await state()).published.id, 'one')
  assert.deepEqual(await ask('wanted', 'GET'), { ok: true })
  assert.ok(headers['X-Publisher-Attempt'])
  assert.equal((await (await helper(id)).round()).ok, true)
  await admin('restore', 'POST')
  assert.equal(reviewed(await state(), id).id, 'one')
  assert.deepEqual(await admin('reviews/' + id + '/publish', 'POST'), { ok: true })
  assert.equal((await state()).published.id, 'one')

  // This one would replace the restored scene by itself.
  const current = await world(db)
  await commit(db, current.version, { ...current.state, job: null })
  await admin('publish', 'POST', { revision: 'one' })
  assert.equal((await state()).job.kind, 'publish')
  await admin('restore', 'POST')
  assert.equal((await state()).job, null)
})

test(
  '도우미는 하는 일을 단계마다 알리고 구운 조명부터 보관한다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { send, admin, state, edit, prepare, baked } = await bakery()
    const { load, root } = await fakeBlender(
      t,
      `[ "$1" = publish-handoff ] && cp "$(dirname "$0")/baked.glb" "$3/raw.glb"
printf 'BLENDER-v402%080d' 0 > "$3/world.blend"
`,
    )
    fs.writeFileSync(root + '/world/baked.glb', baked)
    const { publish } = await load('helper/publish.mjs')
    const original = globalThis.fetch
    t.after(() => (globalThis.fetch = original))
    t.mock.method(console, 'error', () => {})
    let stages, calls, stop, older, onLight
    globalThis.fetch = async (url, { method, body, headers }) => {
      const action = new URL(url).pathname.split('/').pop()
      calls.push([action, stages.at(-1)])
      if (action === 'source') return new Response('BLENDER')
      if (action === 'result') await onLight?.()
      if (action === stop)
        return Response.json({ error: '받을 수 없음' }, { status: 422 })
      const answer = await send(
        new URL(url).pathname.slice(5),
        method,
        body,
        headers,
      )
      if (action !== 'start' || !older) return answer
      // A studio from before this change says nothing about the light.
      const { lightFirst, ...rest } = await answer.json()
      assert.equal(lightFirst, true)
      return Response.json(rest)
    }
    const run = async (options = {}) => {
      stages = ['대기']
      calls = []
      ;({ stop, older, onLight } = options)
      const id = await prepare()
      const ticket =
        'http://127.0.0.1/api/helper/' + id + '#' + (await state()).job.token
      await publish(ticket, {
        local: true,
        onStage: (stage) => stages.push(stage),
      })
      assert.equal((await state()).job.status, '검토 가능')
      return calls.map(([action]) => action)
    }

    await assert.rejects(run({ stop: 'blend' }), /받을 수 없음/)
    assert.equal((await admin('status')).baked, true)
    // Only the Blender file is made again.
    assert.deepEqual(await run(), ['start', 'source', 'blend', 'reuse'])

    await edit({ lights: [{ ...(await state()).draft.layout.lights[0], energy: 7 }] })
    const order = await run({
      onLight: () => edit({ pages: [{ id: 'p', title: '글' }] }),
    })
    assert.deepEqual(order, [
      ...['start', 'source', 'result', 'blend', 'reuse'],
      ...['start', 'source', 'blend', 'reuse'],
    ])
    for (const [action, stage] of calls) {
      if (action === 'source') assert.match(stage, /내려받는 중/)
      if (['result', 'blend'].includes(action)) assert.match(stage, /올리는 중/)
    }

    await edit({ lights: [{ ...(await state()).draft.layout.lights[0], energy: 8 }] })
    assert.deepEqual(await run({ older: true }), [
      ...['start', 'source', 'blend', 'result'],
    ])
  },
)

test('비교할 수 없는 조명이 든 파일은 검사에서 이유를 알리고 거절한다', async () => {
  const { lamp, admin, state, send, edit, blend } = await bakery()
  const scene = glb({
    asset: { version: '2.0' },
    meshes: [{}],
    nodes: [{ extras: { roomId: 'r' } }],
    buffers: [{ byteLength: 4 }],
  })
  const submit = async (webLights, during = () => {}) => {
    const { id } = await admin('upload', 'POST', blend)
    const headers = {
      Authorization: 'Bearer ' + (await state()).incoming.token,
      'X-Publisher-Version': publisherVersion,
    }
    const start = await send('helper/' + id + '/start', 'POST', null, headers)
    headers['X-Publisher-Attempt'] = (await start.json()).attempt
    const model = Buffer.from(
      JSON.stringify({
        handoff: 'live',
        rooms: [{ id: 'r', label: '방' }],
        items: [],
        sourceLights: [],
        options: {},
        webLights,
      }),
    )
    const length = Buffer.alloc(4)
    length.writeUInt32BE(model.length)
    const result = await send(
      'helper/' + id + '/result',
      'PUT',
      slowly(Buffer.concat([length, model, scene]), during),
      headers,
    )
    return (await result.json()).error
  }
  const bright = { ...lamp, label: '창가 등', energy: 20000 }
  assert.match(await submit([bright]), /‘창가 등’ 조명의 세기를 0~10000W로/)
  assert.match(await submit([{ ...bright, energy: -5 }]), /0~10000W로/)
  assert.match(await submit(Array(17).fill(lamp)), /16개까지/)
  const save = () => edit({ pages: [{ id: 'p', title: '글' }] })
  assert.equal(await submit([{ ...bright, energy: 500 }], save), undefined)
})

test('도우미의 기록과 겹친 요청은 최신 상태에서 다시 처리한다', async () => {
  const { db, admin, state } = await bakery()
  const { draft } = await state()
  const batch = db.batch.bind(db)
  let raced = false
  db.batch = async (statements) => {
    if (!raced) {
      raced = true
      const other = await world(db)
      await commit(db, other.version, other.state)
    }
    return batch(statements)
  }
  const saved = await admin('reviews', 'POST', { revision: draft.id })
  assert.ok(raced && saved.job, saved.error)
})

test('Blender 후보와 실제 적용이 같은 안내 표시를 사용하고 직전 초안을 보존한다', async () => {
  const model = '08010100-0000-4000-8000-000000000001'
  const spot = {
    id: 'notice',
    anchor: 'rooftop',
    label: '안내',
    position: [0, 1, 0],
    size: [1, 1, 1],
    action: { type: 'url', url: 'https://example.com/' },
  }
  const draft = {
    id: 'edit',
    model: 'initial',
    layout: { items: [], pages: [], spots: [spot] },
  }
  const published = { ...draft, id: 'live', asset: 'public' }
  const initial = {
    draft,
    published,
    incoming: { id: model, status: '검토 가능', publication: published.id },
  }
  const db = store(initial)
  const token = 'a'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  for (const id of ['initial', model])
    db.prepare('INSERT INTO settings VALUES(?,?)')
      .bind(
        'catalog/' + id,
        JSON.stringify({
          rooms: [{ id: 'rooftop', label: '옥상' }],
          items: [],
          sourceLights: [],
        }),
      )
      .run()
  const request = (route, body) =>
    onRequest({
      env: { STUDIO: db },
      params: { path: route.split('/') },
      request: new Request('https://studio.test/api/' + route, {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { Cookie: 'riragi=' + token },
      }),
    })
  const input = { model, revision: draft.id, publication: published.id, spots: [] }
  const candidate = await request('admin/candidate/' + model, input)
  assert.equal(candidate.status, 200)
  const preview = await candidate.json()
  assert.deepEqual(preview.layout.spots, [])
  assert.deepEqual((await world(db)).state, initial)
  const stale = await request('admin/import', { ...input, revision: 'stale' })
  assert.equal(stale.status, 409)
  assert.deepEqual((await world(db)).state, initial)
  const result = await request('admin/import', input)
  assert.equal(result.status, 200)
  const applied = await result.json()
  assert.deepEqual(applied.layout.spots, preview.layout.spots)
  assert.equal(applied.model, preview.model)
  const saved = (await world(db)).state
  assert.deepEqual(saved.published, published)
  const backup = (await listVersions(db)).find((row) => row.kind === 'import')
  assert.deepEqual(await readVersion(db, backup.id), draft)
})

test('Cloudflare 가져오기는 확인 전 삭제를 거절하고 옥상 기린을 복원한다', async () => {
  const { handoffIds, handoffScene, tableAt, walker, other } = await import('./handoff-giraffe-fixture.mjs')
  const oldScene = await handoffScene()
  const newScene = await handoffScene({ table: 0 })
  const draft = { id: 'edit', model: handoffIds.old, layout: {
    items: [tableAt(6)], characters: [walker, other], pages: [], spots: [],
  } }
  const published = { ...draft, id: 'live', asset: 'public', layout: {
    ...draft.layout, items: oldScene.catalog.items,
  } }
  const initial = { draft, published, incoming: {
    id: handoffIds.new, status: '검토 가능', publication: published.id,
  } }
  const db = store(initial)
  for (const [id, model] of [[handoffIds.old, oldScene], [handoffIds.new, newScene]]) {
    await commit(db, (await world(db)).version, initial,
      { name: 'editor/' + id, bytes: model.bytes },
      { name: 'catalog/' + id, value: JSON.stringify(model.catalog) })
  }
  const token = 'b'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(token).digest('hex'), Date.now() + 60000)
    .run()
  const request = (route, body) => onRequest({
    env: { STUDIO: db }, params: { path: route.split('/') },
    request: new Request('https://studio.test/api/' + route, {
      method: 'POST', body: JSON.stringify(body),
      headers: { Cookie: 'riragi=' + token },
    }),
  })
  const args = { model: handoffIds.new, revision: draft.id, publication: published.id }
  const check = async (choice) => {
    const res = await request('admin/candidate/' + handoffIds.new, {
      ...args, choices: { 'table.position': choice }, inspect: true,
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const web = await check('web')
  assert.equal(web.impact.removed.length, 0)
  const blender = await check('file')
  assert.deepEqual(blender.impact.removed[0].characters.map((c) => c.id), [walker.id])
  assert.deepEqual((await world(db)).state, initial)
  for (const inspection of [undefined, web.inspection])
    assert.equal((await request('admin/import', {
      ...args, choices: { 'table.position': 'file' }, inspection,
    })).status, 409)
  assert.deepEqual((await world(db)).state, initial)
  const apply = await request('admin/import', {
    ...args, choices: { 'table.position': 'file' }, inspection: blender.inspection,
  })
  assert.equal(apply.status, 200)
  const state = (await world(db)).state
  assert.deepEqual(state.draft.layout, blender.layout)
  assert.deepEqual(state.draft.layout.characters, [other])
  assert.deepEqual(state.published, published)
  const saved = (await listVersions(db)).find((v) => v.kind === 'import')
  const restore = await request('admin/versions/' + saved.id + '/restore', { revision: state.draft.id })
  assert.equal(restore.status, 200)
  const restored = (await world(db)).state
  assert.deepEqual(restored.draft.layout.characters[0], walker)
  assert.equal(restored.draft.model, draft.model)
  assert.deepEqual(restored.published, published)
})

test('large files are written in bounded batches and visible only with the committed world', async () => {
  const initial = { draft: { id: 'initial' }, published: { id: 'live' } }
  const db = store(initial)
  const bytes = Buffer.alloc(9 * 1024 * 1024 + 3, 61)
  const file = { name: 'character/large.glb', bytes }
  const underlying = db.batch.bind(db)
  let stagedBatches = 0
  db.batch = async (statements) => {
    const payload = statements.flatMap(s => s.args).reduce((n, a) => n + (typeof a === 'string' ? a.length : 0), 0)
    assert.ok(payload < 6 * 1024 * 1024)
    if (statements.some(s => String(s.args[0]).startsWith('upload-stage/'))) {
      stagedBatches++
      await assert.rejects(asset(db, file.name), { status: 404 })
      assert.deepEqual((await world(db)).state, initial)
    }
    return underlying(statements)
  }
  const next = { ...initial, draft: { id: 'next' } }
  await commit(db, 0, next, file, { name: 'large-ready', value: 'yes' })
  assert.ok(stagedBatches > 1)
  assert.deepEqual((await world(db)).state, next)
  assert.equal((await asset(db, file.name)).headers.get('Content-Type'), 'model/gltf-binary')
  assert.deepEqual(Buffer.from(await (await asset(db, file.name)).arrayBuffer()), bytes)
  assert.equal((await db.prepare("SELECT count(*) AS n FROM files WHERE name GLOB 'upload-stage/*'").first()).n, 0)
})

test('a revision change between staging batches leaves no partial file or catalog', async () => {
  const initial = { draft: { id: 'initial' }, published: { id: 'live' } }
  const db = store(initial)
  const winner = { ...initial, draft: { id: 'winner' } }
  const underlying = db.batch.bind(db)
  let advanced = false
  db.batch = async (statements) => {
    const results = await underlying(statements)
    if (!advanced && statements.some(s => String(s.args[0]).startsWith('upload-stage/'))) {
      advanced = true
      await commit(db, 0, winner)
    }
    return results
  }
  const file = { name: 'character/loser.glb', bytes: Buffer.alloc(9 * 1024 * 1024) }
  await assert.rejects(commit(db, 0, initial, file, { name: 'loser', value: 'yes' }), { status: 409 })
  await assert.rejects(asset(db, file.name), { status: 404 })
  assert.deepEqual((await world(db)).state, winner)
  assert.equal(await db.prepare("SELECT value FROM settings WHERE name='loser'").first(), undefined)
  assert.equal((await db.prepare("SELECT count(*) AS n FROM files WHERE name GLOB 'upload-stage/*'").first()).n, 0)
})

function memoryBucket() {
  const objects = new Map()
  return {
    objects,
    async head(key) {
      const object = objects.get(key)
      return object && { size: object.bytes.length }
    },
    async put(key, bytes) {
      if (bytes instanceof ReadableStream)
        bytes = await new Response(bytes).arrayBuffer()
      objects.set(key, { bytes: Buffer.from(bytes), uploaded: new Date() })
      return { size: objects.get(key).bytes.length }
    },
    async get(key, { range } = {}) {
      const o = objects.get(key)
      if (!o) return null
      const view = range?.suffix
        ? o.bytes.subarray(-range.suffix)
        : range
          ? o.bytes.subarray(range.offset, range.offset + range.length)
          : o.bytes
      const blob = new Blob([view])
      return {
        body: blob.stream(),
        size: o.bytes.length,
        arrayBuffer: () => blob.arrayBuffer(),
      }
    },
    async list({ prefix }) {
      return {
        objects: [...objects]
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, o]) => ({ key, uploaded: o.uploaded })),
        truncated: false,
      }
    },
    async delete(keys) {
      for (const key of keys) objects.delete(key)
    },
  }
}

test('Blender 원본은 R2에 두고 참조가 끊긴 지 한 시간이 지난 파일만 지운다', async () => {
  const bucket = memoryBucket()
  useLargeFiles(bucket)
  try {
    const state = {
      draft: { id: 'edit', model: 'm1' },
      published: { id: 'live', model: 'm1', blend: 'blend/b1' },
      job: null,
    }
    const db = store(state)
    const original = Buffer.alloc(20 * 1024 * 1024, 7)
    await commit(db, 0, state, { name: 'source/m1', bytes: original })
    assert.equal(
      db.prepare("SELECT count(*) AS n FROM files WHERE name='source/m1'").first('n'),
      0,
    )
    const served = await asset(db, 'source/m1')
    assert.equal(served.headers.get('Content-Length'), String(original.length))
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(original))

    await bucket.put('source/orphan', Buffer.from('x'))
    await bucket.put('blend/b1', Buffer.from('y'))
    await sweepLargeFiles(db)
    assert.ok(bucket.objects.has('source/orphan'), '방금 올린 파일은 남긴다')
    bucket.objects.get('source/orphan').uploaded = new Date(Date.now() - 2 * 3600000)
    bucket.objects.get('blend/b1').uploaded = new Date(Date.now() - 2 * 3600000)
    await sweepLargeFiles(db)
    assert.deepEqual([...bucket.objects.keys()].sort(), ['blend/b1', 'source/m1'])
  } finally {
    useLargeFiles(null)
  }
})

test('R2가 없으면 16 MiB를 넘는 Blender 파일을 거절한다', async () => {
  const state = { draft: { id: 'edit', model: 'm1' }, published: { id: 'live' }, job: null }
  const db = store(state)
  await assert.rejects(
    commit(db, 0, state, { name: 'source/m1', bytes: Buffer.alloc(17 * 1024 * 1024) }),
    /저장소가 연결되지 않았습니다/,
  )
})

test('corrected v25 is only available while its source publication is accessible', async () => {
  const old = '659529b33e5cf67bf6beff6c1c90276d88f080cdf2f4a79178ccdfb2cbf7bbb6'
  const name = 'b45596014238a60468dca4abe5e7eb85a6b558a9651e7ce02e5d0246051ed70d'
  const file = fs.readFileSync(new URL('../web/public/data/' + name + '.glb', import.meta.url))
  assert.equal(createHash('sha256').update(file).digest('hex'), name)
  const doc = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)))
  assert.ok(doc.extensionsRequired.includes('EXT_texture_webp'))
  const projections = doc.materials.filter(m => m.extras?.riragiProjection)
  assert.ok(projections.length > 0)
  for (const material of projections) {
    assert.ok(material.extras.riragiProjection.every(Number.isFinite))
    assert.equal(material.extras.riragiProjection.length, 12)
    assert.ok(material.extras.riragiBaked)
  }
  const fetchFile = (asset, previous) => onRequest({
    env: {
      STUDIO: store({ draft: {}, published: {asset}, previous: {asset: previous} }),
      ASSETS: { fetch(request) {
        assert.equal(new URL(request.url).pathname, '/data/' + name + '.glb')
        return new Response(file)
      }},
    },
    params: { path: ['world', name] },
    request: new Request('https://studio.test/api/world/' + name),
  })
  assert.equal((await fetchFile(old)).headers.get('content-type'), 'model/gltf-binary')
  assert.equal((await fetchFile('new',old)).status, 200)
  assert.equal((await fetchFile('new','other')).status, 404)
})

test('공개본과 일치하는 재베이크만 연결하고 이후의 스튜디오 발행은 그대로 제공한다', async () => {
  const original = 'd4b87194315df46e2a35a1b1451b5458e107503fc63fbd376892da511fab2765'
  const updated = '42ce52e17b0d48bdeaf30123cbeb76de33dce351b4141ccbfbbd4cdc59dcf906'
  const file = fs.readFileSync(new URL('../web/public/data/' + updated + '.glb', import.meta.url))
  assert.equal(createHash('sha256').update(file).digest('hex'), updated)
  const gltf = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)))
  const id = '25097507-7a60-4abd-ac87-3191d72356c2'
  assert.equal(gltf.scenes[0].extras.handoff, id)
  const read = (asset, key, previous, query = '', suffix = '.glb') => {
    const published = { id, model: 'scene', asset, layout: { items: [] } }
    const db = store({ draft: {}, published, previous: { asset: previous } })
    db.prepare('INSERT INTO settings VALUES (?,?)')
      .bind('catalog/scene', JSON.stringify({ rooms: [] })).run()
    const path = key ? ['world', key] : ['world']
    return onRequest({
      env: {
        STUDIO: db,
        ASSETS: { fetch(request) {
          assert.equal(new URL(request.url).pathname, '/data/' + updated + suffix)
          return new Response(file)
        } },
      },
      params: { path },
      request: new Request('https://studio.test/api/' + path.join('/') + query),
    })
  }
  assert.equal((await (await read(original)).json()).asset, '/api/world/' + updated)
  assert.equal((await read(original, updated)).status, 200)
  const base = await read(original, updated, null, '?base=1', '.base.glb')
  assert.equal(base.headers.get('content-type'), 'model/gltf-binary')
  const layer = await read(original, updated, null, '?room=tile-0', '.tile-0.webp')
  assert.equal(layer.headers.get('content-type'), 'image/webp')
  assert.equal((await read('next', updated, null, '?room=plaza')).status, 404)
  assert.equal((await (await read('next', null, original)).json()).asset, '/api/world/next')
  assert.equal((await read('next', updated, original)).status, 200)
  assert.equal((await read('next', updated, 'other')).status, 404)
})

function webStudio(t, waitUntil) {
  const layout = {
    items: [],
    pages: [
      {
        id: 'story',
        title: '기존 글',
        body: '본문',
        summary: '행사',
        url: 'https://example.org',
      },
    ],
    spots: [],
    roomTours: [{ room: 'vintage', page: 'story', order: 2 }],
  }
  const draft = {
    id: 'draft',
    model: 'initial',
    layout: { ...layout, pages: [] },
  }
  const published = {
    id: 'before',
    model: 'initial',
    asset: 'old',
    layout,
    blend: 'blend/original',
    bakeKey: 'baked',
  }
  const db = store({ draft, published, job: null })
  const bucket = memoryBucket()
  const model = { rooms: [{ id: 'vintage', label: '빈티지 숍' }], items: [] }
  db.prepare('INSERT INTO settings VALUES(?,?)')
    .bind('catalog/initial', JSON.stringify(model))
    .run()
  db.prepare('INSERT INTO files VALUES(?,?,?)')
    .bind('baked/old', 0, 'YQ==')
    .run()
  const login = 'b'.repeat(64)
  db.prepare('INSERT INTO sessions VALUES(?,?)')
    .bind(createHash('sha256').update(login).digest('hex'), Date.now() + 60000)
    .run()
  const path = 'admin/web-model'
  const env = { STUDIO: db, FILES: bucket }
  const request = (route = path, method = 'GET', data, headers = {}) =>
    onRequest({
      env,
      waitUntil,
      params: { path: route.split('?')[0].split('/') },
      request: new Request('https://studio.test/api/' + route, {
        method,
        headers: {
          Cookie: 'riragi=' + login,
          Origin: 'https://studio.test',
          ...headers,
        },
        body: data instanceof Blob ? data : data && JSON.stringify(data),
      }),
    })
  const pack = (
    { bytes, metadata } = webPackageFixture(['shop', 'release']),
    token = 'before',
  ) => webModelBody(token, { metadata, model: new Blob([bytes]) })
  const upload = (body = pack()) => request(path, 'POST', body)
  t.after(() => useLargeFiles(null))
  return { env, db, bucket, request, upload, pack, path, draft, published }
}

test('웹 교체는 로그인·출처·저장소와 모델을 검사하고 실패한 요청은 공개본을 바꾸지 않는다', async (t) => {
  const { env, db, bucket, request, path, upload, pack, published } =
    webStudio(t)
  assert.equal((await request(path, 'GET', null, { Cookie: '' })).status, 401)
  assert.equal(
    (await request(path, 'POST', pack(), { Origin: 'https://other.test' }))
      .status,
    403,
  )
  env.FILES = null
  assert.equal((await upload()).status, 503)
  env.FILES = bucket
  assert.equal(
    (
      await upload(
        new Blob([new Uint8Array(8)], { type: 'application/octet-stream' }),
      )
    ).status,
    422,
  )
  const bad = webPackageFixture(['shop'], (doc) => {
    doc.buffers[0].uri = 'https://example.org/model.bin'
  })
  assert.equal((await upload(pack(bad))).status, 400)
  assert.equal((await upload(pack(webPackageFixture(['sauna'])))).status, 409)
  bucket.put = async () => {
    throw Error('storage')
  }
  assert.equal((await upload()).status, 503)
  assert.deepEqual((await world(db)).state.published, published)
  assert.equal(bucket.objects.size, 0)
})

test('검토·공개·복원은 같은 웹 모델과 행사만 가리키며 원본과 이전 공개본을 보존한다', async (t) => {
  const { db, bucket, request, path, upload, pack, published, draft } =
    webStudio(t)
  const initial = await (await upload()).json()
  assert.equal(initial.review.rooms[0].renamed, true)
  assert.deepEqual(initial.review.rooms[0].stories, ['기존 글'])
  const id = initial.review.id
  const review = path + '/' + id
  const key = 'web/web-' + id
  const source = bucket.objects.get(key)
  source.uploaded = new Date(Date.now() - 7200000)
  await sweepLargeFiles(db)
  assert.ok(bucket.objects.has(key))
  assert.equal(
    (await request(review + '/asset', 'GET', null, { Cookie: '' })).status,
    401,
  )
  assert.equal((await request('world/web-' + id)).status, 404)
  const preview = await (await request(review)).json()
  assert.equal(preview.layout.roomTours[0].room, 'shop')
  assert.equal(
    (await request(review + '/asset')).headers.get('Cache-Control'),
    'private, no-store',
  )
  const publish = () =>
    request(review + '/publish', 'POST', { confirmed: true })
  assert.equal((await request(review + '/publish', 'POST', {})).status, 422)
  assert.equal((await upload()).status, 409)
  bucket.objects.delete(key)
  assert.equal((await publish()).status, 409)
  assert.deepEqual((await world(db)).state.published, published)
  bucket.objects.set(key, source)
  const approved = await (await publish()).json()
  assert.equal(approved.published, true)
  assert.equal((await publish()).status, 409)
  assert.equal((await request(review)).status, 409)
  const now = (await world(db)).state
  assert.deepEqual(now.draft, draft)
  assert.deepEqual(now.previous, published)
  assert.equal(now.published.bakeKey, undefined)
  assert.equal(now.published.blend, published.blend)
  const current = await (await request('world')).json()
  assert.deepEqual(current.layout, preview.layout)
  const file = await request('world/web-' + id, 'GET', null, { Cookie: '' })
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), source.bytes)
  assert.equal(
    (await upload(pack(webPackageFixture(['shop']), approved.token))).status,
    409,
  )
  const undo = (token) => request(path + '/restore', 'POST', { token })
  assert.equal((await undo(initial.token)).status, 409)
  const restored = await (await undo(approved.token)).json()
  assert.equal(restored.published, false)
  assert.deepEqual((await world(db)).state.published, published)
  assert.ok(bucket.objects.has(key))
  assert.equal((await undo(approved.token)).status, 409)
  assert.equal((await undo(restored.token)).status, 200)
  assert.equal((await (await request('world')).json()).id, id)
})

test('저장소에서 파일 확인에 실패하면 검토본을 남기고 관리자에게 복구 방법만 알린다', async (t) => {
  const { db, bucket, request, path, upload, published } = webStudio(t)
  const { review } = await (await upload()).json()
  bucket.head = async () => {
    throw Error('internal storage error')
  }
  const response = await request(path + '/' + review.id + '/publish', 'POST', {
    confirmed: true,
  })
  assert.equal(response.status, 503)
  const { error } = await response.json()
  assert.match(error, /다시 시도/)
  assert.doesNotMatch(error, /internal storage error/)
  const { state } = await world(db)
  assert.equal(state.webReview.id, review.id)
  assert.deepEqual(state.published, published)
})

test('검토 취소와 다른 창의 변경 뒤에는 지난 화면에서 웹 모델을 발행할 수 없다', async (t) => {
  const { db, bucket, request, upload, path, pack, published } = webStudio(t)
  const first = await (await upload()).json()
  const review = path + '/' + first.review.id
  const removed = await (await request(review, 'DELETE')).json()
  assert.equal(removed.review, null)
  assert.equal(
    (await request(review + '/publish', 'POST', { confirmed: true })).status,
    409,
  )
  assert.equal((await upload(pack(undefined, first.token))).status, 409)
  const put = bucket.put
  bucket.put = async (key, bytes) => {
    await put(key, bytes)
    const { version, state } = await world(db)
    await commit(db, version, {
      ...state,
      job: { id: 'other', kind: 'publish', status: '대기' },
    })
  }
  assert.equal((await upload(pack(undefined, removed.token))).status, 409)
  const { state } = await world(db)
  assert.deepEqual(state.published, published)
  assert.equal(state.job.id, 'other')
  assert.equal(state.webReview, null)
  for (const file of bucket.objects.values())
    file.uploaded = new Date(Date.now() - 7200000)
  await sweepLargeFiles(db)
  assert.equal(bucket.objects.size, 0)
})

test('사진은 현재 공개한 글만 접근할 수 있고, 검토 중인 숍의 새 글은 재확인한 뒤 모델에 이어진다', async (t) => {
  const { request, upload, path, bucket, published, db } = webStudio(t)
  const sharp = (await import('sharp')).default
  const bytes = await sharp({
    create: { width: 32, height: 23, channels: 3, background: '#123abc' },
  })
    .jpeg()
    .toBuffer()
  const file = new Blob([bytes], { type: 'image/jpeg' })
  const post = (data, headers) =>
    request('admin/story-photos', 'POST', data, headers)
  assert.equal((await post(file, { Cookie: '' })).status, 401)
  assert.equal(
    (await post(file, { Origin: 'https://example.org' })).status,
    403,
  )
  assert.equal(
    (await post(new Blob([bytes], { type: 'text/plain' }))).status,
    415,
  )
  assert.equal(
    (await post(new Blob([bytes.subarray(0, -3)], { type: 'image/jpeg' })))
      .status,
    422,
  )
  assert.equal(
    (await post(new Blob([Buffer.alloc(5242881)], { type: 'image/jpeg' })))
      .status,
    413,
  )
  const photo = await (await post(file)).json()
  assert.equal(photo.width, 32)
  assert.equal(photo.height, 23)
  const cover = await (await post(file)).json()
  const coverAddress = 'world/story-photos/' + cover.id
  assert.equal((await request(coverAddress)).status, 404)
  const visible = 'world/story-photos/' + photo.id,
    privateUrl = 'admin/story-photos/' + photo.id
  assert.equal(
    (await request(privateUrl, 'GET', null, { Cookie: '' })).status,
    401,
  )
  assert.equal((await request(visible)).status, 404)
  assert.deepEqual(
    Buffer.from(await (await request(privateUrl)).arrayBuffer()),
    bytes,
  )
  const stage = await (await upload()).json()
  const layout = structuredClone(published.layout)
  Object.assign(layout.pages[0], {
    title: '새 글',
    article: { cover, poster: photo, gallery: [photo] },
  })
  layout.roomTours[0].zoom = 2
  const saved = await (
    await request('admin/draft', 'PUT', { revision: 'draft', layout })
  ).json()
  assert.ok(saved.id, saved.error)
  const status = async () => (await request('admin/stories')).json()
  const info = await status()
  const body = { token: info.token, revision: info.revision, confirmed: true }
  assert.equal(body.revision, saved.id)
  const publish = (payload = body) =>
    request('admin/stories/publish', 'POST', payload)
  assert.equal((await publish({ ...body, confirmed: false })).status, 422)
  assert.equal((await publish({ ...body, revision: 'draft' })).status, 409)
  const key = 'story-photos/' + photo.id + '.jpg'
  bucket.objects.delete(key)
  assert.equal((await publish()).status, 409)
  assert.deepEqual((await world(db)).state.published, published)
  await bucket.put(key, bytes)
  assert.equal((await publish()).status, 200)
  assert.equal((await publish()).status, 409)
  const img = await request(visible, 'GET', null, { Cookie: '' })
  assert.equal(img.headers.get('Content-Type'), 'image/jpeg')
  assert.match(img.headers.get('Cache-Control'), /no-store/)
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), bytes)
  const current = async () => (await request('world')).json()
  assert.equal((await current()).id, 'before')
  assert.equal((await current()).layout.roomTours[0].zoom, undefined)
  const review = await (await request()).json()
  assert.equal(review.review.id, stage.review.id)
  assert.deepEqual(review.review.rooms.find((r) => r.id === 'shop').stories, [
    '새 글',
  ])
  const apply = (token) =>
    request(path + '/' + review.review.id + '/publish', 'POST', {
      token,
      confirmed: true,
    })
  assert.equal((await apply(stage.token)).status, 409)
  assert.equal((await apply(review.token)).status, 200)
  const web = await current()
  assert.equal(web.layout.pages[0].article.poster.id, photo.id)
  assert.equal(web.layout.pages[0].article.cover.id, cover.id)
  assert.equal((await request(coverAddress)).status, 200)
  assert.equal(web.layout.roomTours[0].room, 'shop')
  assert.equal(
    (
      await request(path + '/restore', 'POST', {
        token: (await status()).token,
      })
    ).status,
    200,
  )
  assert.equal((await current()).id, 'before')
  assert.equal((await current()).layout.pages[0].title, '새 글')
  assert.equal(
    (
      await request('admin/stories/restore', 'POST', {
        ...body,
        token: (await status()).token,
      })
    ).status,
    200,
  )
  assert.equal((await request(visible)).status, 404)
  assert.equal((await request(privateUrl)).status, 200)
  assert.equal((await request(coverAddress)).status, 404)
  assert.deepEqual((await current()).layout, published.layout)
  assert.equal((await world(db)).state.draft.layout.pages[0].title, '새 글')
  assert.equal(
    (
      await request(path + '/restore', 'POST', {
        token: (await status()).token,
      })
    ).status,
    200,
  )
  const restored = await current()
  assert.equal(restored.id, web.id)
  assert.equal(restored.layout.pages[0].title, '기존 글')
  assert.equal(restored.layout.roomTours[0].room, 'shop')
  assert.ok(restored.layout.roomTours.some((r) => r.room === 'release'))
})

// The mock exercises Pages and the Actions host controller, including the
// actual callback protocol. Only GitHub's HTTP API and Docker are substituted.
const controlSheet = {frame:bakeFrame,items:bakeItems,rooms:bakeRooms,controls:[{key:'counter',label:'작업대',kind:'item',room:'shop'}]}
const controlsBody = () => new Blob([JSON.stringify(controlSheet)])
function blenderStudio(t, waitUntil) {
  const site = webStudio(t, waitUntil)
  const { request, env } = site
  env.BLEND_RUNNER_KEY = 'z'.repeat(40)
  env.BLEND_DISPATCH_TOKEN = 'dispatch'
  const source = archive([
    { path: 'source.blend', data: Buffer.from('test scene') },
  ])
  const send = (token = 'before', body = source, headers = {}) =>
    request('admin/blend-zip?token=' + token, 'POST', body, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.size),
      ...headers,
    })
  const remote = { visibility: 'public', status: 201, sha: 'c'.repeat(40), dispatches: [] }
  const github =
    'https://api.github.com/repos/livinglikeagiraffe/livinglikeagiraffe.github.io'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith(github)) assert.equal(options.redirect, 'manual')
    if (url === github)
      return Response.json({
        full_name: 'livinglikeagiraffe/livinglikeagiraffe.github.io',
        visibility: remote.visibility,
        default_branch: 'main',
      })
    if (url === github + '/deployments') {
      const data = JSON.parse(options.body)
      remote.dispatches.push({ headers: options.headers, data, url })
      await remote.beforeReply?.()
      return Response.json(
        { ...data, sha: remote.sha, ...remote.event },
        { status: remote.status },
      )
    }
    assert.ok(url.startsWith('https://studio.test/api/helper/blend-zip/'))
    const { body, headers } = options
    const response = await request(
      url.split('/api/')[1],
      'POST',
      body && new Blob([body]),
      { Cookie: '', ...headers },
    )
    // A streaming response at the edge need not include Content-Length.
    if (url.endsWith('/claim')) response.headers.delete('Content-Length')
    return response
  })
  const callback = (id, action, data, claim = 'a') =>
    request('helper/blend-zip/' + id + '/' + action, 'POST', data, {
      Cookie: '',
      Authorization: 'Bearer ' + env.BLEND_RUNNER_KEY,
      'X-Bake-Claim': claim.repeat(64),
      'Content-Type': 'application/octet-stream',
    })
  return { ...site, remote, send, callback, source }
}

test('운영 실행기 점검은 인증 후 고정된 시험만 요청하고 월드를 바꾸지 않는다', async (t) => {
  const { request, db, remote, bucket, env } = blenderStudio(t)
  const before = await world(db)
  const check = key => request('helper/blend-zip/check', 'POST', null, {
    Cookie: '', Authorization: 'Bearer ' + key, 'X-Bake-Claim': 'e'.repeat(64),
  })
  assert.equal((await check('wrong')).status, 403)
  assert.equal(remote.dispatches.length, 0)
  const { id } = await (await check(env.BLEND_RUNNER_KEY)).json()
  assert.match(id, /^[a-f0-9-]{36}$/)
  assert.deepEqual(remote.dispatches[0].data, {
    ref: 'main', description: id, environment: 'studio-bake', task: 'studio-check',
    auto_merge: false, production_environment: false, transient_environment: true,
    required_contexts: ['deploy', 'build', 'report-build-status'],
  })
  remote.event = { ref: 'other' }
  assert.equal((await check(env.BLEND_RUNNER_KEY)).status, 503)
  assert.deepEqual(await world(db), before)
  assert.equal(bucket.objects.size, 0)
})

test('시험 설정은 운영 실행과 섞이지 않고 고정된 비운영 환경에 작업 번호만 보낸다', async (t) => {
  const { send, env, remote, bucket } = blenderStudio(t)
  remote.sha = env.BLEND_PREVIEW_SHA = 'b'.repeat(40)
  env.BLEND_PREVIEW_TOKEN = 'trial-only'
  assert.equal((await send()).status, 503)
  delete env.BLEND_DISPATCH_TOKEN
  env.BLEND_PREVIEW_SHA = 'main'
  assert.equal((await send()).status, 503)
  assert.equal(bucket.objects.size, 0)
  assert.equal(remote.dispatches.length, 0)
  env.BLEND_PREVIEW_SHA = remote.sha
  remote.status = 201
  const { bake } = await (await send()).json()
  assert.equal(bake.stage, 'queued')
  assert.equal(remote.dispatches.length, 1)
  const call = remote.dispatches[0]
  assert.ok(call.url.endsWith('/deployments'))
  assert.equal(call.headers.Authorization, 'Bearer trial-only')
  assert.deepEqual(call.data, {
    ref: 'studio/blender-preview',
    task: 'studio-bake',
    description: bake.id,
    environment: 'studio-blender-preview',
    auto_merge: false,
    production_environment: false,
    transient_environment: true,
  })
})

test('시험 환경의 대상 코드가 달라지면 원본을 회수하고 기존 공개본을 유지한다', async (t) => {
  const { send, env, remote, bucket, db, published } = blenderStudio(t)
  delete env.BLEND_DISPATCH_TOKEN
  env.BLEND_PREVIEW_TOKEN = 'trial-only'
  env.BLEND_PREVIEW_SHA = 'c'.repeat(40)
  remote.sha = 'b'.repeat(40)
  remote.status = 201
  const { bake } = await (await send()).json()
  assert.equal(bake.stage, 'failed')
  assert.equal(bucket.objects.size, 0)
  assert.deepEqual((await world(db)).state.published, published)
})

test('수락한 작업은 D1 저장 후 한 번만 호출하고 응답과 연결 종료 보호가 같은 결과를 기다린다', async (t) => {
  const held = []
  const { send, remote, db, bucket } = blenderStudio(t, (p) => held.push(p))
  const started = Promise.withResolvers()
  const release = Promise.withResolvers()
  remote.status = 403
  remote.beforeReply = () => {
    started.resolve()
    return release.promise
  }
  let done = false
  const pending = send().finally(() => {
    done = true
  })
  await Promise.race([started.promise, pending])
  try {
    assert.equal(held.length, 1)
    assert.equal(done, false)
    const { state } = await world(db)
    assert.equal(state.bake.stage, 'queued')
    assert.equal(remote.dispatches.length, 1)
    assert.equal(remote.dispatches[0].data.description, state.bake.id)
  } finally {
    release.resolve()
  }
  const response = await (await pending).json()
  const saved = await held[0]
  assert.equal(saved.bake.stage, 'failed')
  assert.equal(response.bake.id, saved.bake.id)
  assert.equal(response.bake.stage, saved.bake.stage)
  assert.equal(bucket.objects.size, 0)
  assert.equal(remote.dispatches.length, 1)
})

test('수락 직전 D1 변경 충돌은 원본을 회수하고 실행기를 호출하지 않는다', async (t) => {
  const { send, db, bucket, remote } = blenderStudio(t)
  const put = bucket.put.bind(bucket)
  bucket.put = async (...args) => {
    const saved = await put(...args)
    db.prepare('UPDATE world SET version=version+1 WHERE id=1').run()
    return saved
  }
  assert.equal((await send()).status, 409)
  assert.equal(remote.dispatches.length, 0)
  assert.equal(bucket.objects.size, 0)
  assert.equal((await world(db)).state.bake, undefined)
})

test('원본은 로그인과 공개 저장소 설정을 확인하고 안전한 파일만 한 번 요청한다', async (t) => {
  const { env, send, bucket, db, remote, source, published, request } =
    blenderStudio(t)
  assert.equal((await send('before', source, { Cookie: '' })).status, 401)
  assert.equal(
    (await send('before', source, { Origin: 'https://other.test' })).status,
    403,
  )
  assert.equal(
    (await send('before', source, { 'Content-Length': '102000000' })).status,
    413,
  )
  assert.equal(
    (await send('before', source, { 'Content-Length': '' })).status,
    411,
  )
  const file = { path: 'a.blend', data: Buffer.alloc(30) }
  for (const bad of [
    [file, file],
    [{ ...file, path: '../a.blend' }],
    [{ ...file, flags: 1 }],
    [{ ...file, flags: 64 }],
    [{ ...file, mode: 0xa0000000 }],
    [{ ...file, size: 512 * 1024 * 1024 + 1 }],
    [{ ...file, path: 'nested.zip' }],
  ])
    assert.equal((await send('before', archive(bad))).status, 422)
  const forged = Buffer.from(await source.arrayBuffer())
  forged[30] ^= 1
  assert.equal((await send('before', new Blob([forged]))).status, 422)
  assert.equal((await send('before', new Blob(['broken']))).status, 422)
  remote.visibility = 'private'
  assert.equal((await send()).status, 503)
  assert.equal(remote.dispatches.length, 0)
  remote.visibility = 'public'
  remote.status = 403
  const failed = await (await send()).json()
  assert.equal(failed.bake.stage, 'failed')
  assert.equal(bucket.objects.size, 0)
  assert.equal((await send()).status, 409)
  const clear = await (
    await request('admin/blend-zip/' + failed.bake.id, 'DELETE')
  ).json()
  assert.equal((await send()).status, 409)
  delete env.BLEND_RUNNER_KEY
  assert.equal((await send(clear.token)).status, 503)
  assert.deepEqual((await world(db)).state.published, published)
})

test('작업을 취소하거나 기한이 지나면 실행기의 늦은 결과와 원본 재전송을 거절한다', async (t) => {
  const { send, request, callback, db, bucket, published, upload, source } =
    blenderStudio(t)
  const current = await (await send()).json()
  const { id } = current.bake
  assert.equal((await upload()).status, 409)
  assert.equal((await callback(id, 'packing')).status, 403)
  const claim = await callback(id, 'claim')
  assert.equal(claim.status, 200)
  assert.equal(claim.headers.get('X-Bake-Size'), String(source.size))
  assert.equal((await callback(id, 'claim')).status, 409)
  assert.equal((await callback(id, 'status', null, 'b')).status, 403)
  assert.equal((await callback(id, 'result', new Blob(['a']))).status, 409)
  assert.equal((await callback(id, 'status')).status, 200)
  const status = await (await request()).json()
  assert.deepEqual(status.bake, { id, stage: 'rendering' })
  const next = await (await request('admin/blend-zip/' + id, 'DELETE')).json()
  assert.equal(bucket.objects.size, 0)
  assert.equal((await callback(id, 'packing')).status, 409)
  const job = await (await send(next.token)).json()
  assert.equal((await callback(id, 'result', new Blob(['a']))).status, 409)
  const { state, version } = await world(db)
  state.bake.deadline = Date.now() - 1
  await commit(db, version, state)
  assert.equal((await callback(job.bake.id, 'claim')).status, 409)
  assert.equal((await (await request()).json()).bake.stage, 'failed')
  assert.deepEqual((await world(db)).state.published, published)
})

test('손상된 포장 결과를 거절하고 현재 공개 모델을 유지한다', async (t) => {
  const { send, request, callback, db, published, bucket } = blenderStudio(t)
  const {
    bake: { id },
  } = await (await send()).json()
  await callback(id, 'claim')
  await callback(id, 'packing',controlsBody())
  assert.equal((await callback(id, 'result', new Blob(['broken']))).status, 422)
  assert.equal((await (await request()).json()).bake.stage, 'failed')
  assert.equal(bucket.objects.size, 0)
  assert.deepEqual((await world(db)).state.published, published)
})

test('실행기는 파일과 비밀을 분리하고 완료된 모델은 두 화면 검토와 공개, 복원을 거친다', async (t) => {
  const { send, source, request, remote, db, published, env, path } =
    blenderStudio(t)
  const {
    bake: { id },
  } = await (await send()).json()
  assert.equal(remote.dispatches.length, 1)
  assert.equal(remote.dispatches[0].headers.Authorization, 'Bearer dispatch')
  assert.deepEqual(remote.dispatches[0].data, {
    ref: 'main', description: id, environment: 'studio-bake', task: 'studio-bake',
    auto_merge: false, production_environment: false, transient_environment: true,
    required_contexts: ['deploy', 'build', 'report-build-status'],
  })
  const { pack, read } = await bakedJob(t)
  await pack()
  const bytes = await read()
  let count = 0
  await prepare(
    {
      BLEND_ID: id,
      BLEND_STUDIO_ORIGIN: 'https://studio.test',
      BLEND_RUNNER_KEY: env.BLEND_RUNNER_KEY,
    },
    async (args) => {
      assert.ok(!args.join(' ').includes(env.BLEND_RUNNER_KEY))
      if (args[0] !== 'run') return
      count++
      assert.equal(args[args.indexOf('--network') + 1], 'none')
      const dir = args[args.indexOf('-v') + 1].split(':/job:')[0]
      if (count === 1) {
        fs.writeFileSync(dir+'/controls.json',JSON.stringify(controlSheet))
        assert.deepEqual(JSON.parse(fs.readFileSync(dir+'/settings.json')),{indexOnly:false,edits:[]})
        assert.deepEqual(
          fs.readFileSync(dir + '/input.zip'),
          Buffer.from(await source.arrayBuffer()),
        )
        const { state, version } = await world(db)
        state.published.layout.pages[0].title = '변환 중 공개한 글'
        await commit(db, version, state)
      } else fs.writeFileSync(dir + '/world.glb', bytes)
    },
  )
  assert.equal(count, 2)
  const status = await (await request()).json()
  assert.equal(status.review.baked, true)
  assert.equal(status.review.rooms.find(r=>r.id==='release').name,'출시 파티')
  assert.deepEqual(status.review.rooms.find((r) => r.id === 'shop').stories, [
    '변환 중 공개한 글',
  ])
  const route = path + '/' + status.review.id
  assert.equal(
    (await request(route + '/asset?base=1', 'GET', null, { Cookie: '' }))
      .status,
    401,
  )
  assert.equal((await request('world/web-' + status.review.id)).status, 404)
  const preview = await (await request(route)).json()
  assert.equal(preview.baked, true)
  assert.equal((await request(route + '/publish', 'POST', {})).status, 422)
  const live = await (
    await request(route + '/publish', 'POST', {
      confirmed: true,
      token: status.token,
    })
  ).json()
  const visitor = await (await request('world')).json()
  assert.deepEqual(visitor.layout, preview.layout)
  assert.deepEqual(
    Buffer.from(
      await (
        await request(visitor.asset.slice(5) + '?room=tile-0')
      ).arrayBuffer(),
    ),
    roomLayer(bytes, 'tile-0'),
  )
  assert.equal(
    (await request(path + '/restore', 'POST', { token: live.token })).status,
    200,
  )
  const restored = await (await request('world')).json()
  assert.equal(restored.id, published.id)
  assert.equal(restored.layout.pages[0].title, '변환 중 공개한 글')
})

test('실행 도중 실패해도 비공개 파일을 회수하고 재시도할 수 있다', async (t) => {
  const { send, env, request, bucket } = blenderStudio(t)
  const {
    bake: { id },
  } = await (await send()).json()
  await assert.rejects(
    prepare(
      {
        BLEND_ID: id,
        BLEND_STUDIO_ORIGIN: 'https://studio.test',
        BLEND_RUNNER_KEY: env.BLEND_RUNNER_KEY,
      },
      async () => {
        throw Error('offline')
      },
    ),
  )
  assert.equal((await (await request()).json()).bake.stage, 'failed')
  assert.equal(bucket.objects.size, 0)
})

test('실행기는 스트리밍 크기와 실제 수신량이 다르면 컨테이너 시작 전에 중단한다', async (t) => {
  const env = {
    BLEND_ID: '12345678-abcd-4000-8000-123456789abc',
    BLEND_STUDIO_ORIGIN: 'https://studio.test',
    BLEND_RUNNER_KEY: 'z'.repeat(40),
  }
  let reply,
    failures = 0,
    builds = 0
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (url.endsWith('/claim')) return reply
    if (url.endsWith('/settings')) return Response.json({indexOnly:false,edits:[]})
    assert.ok(url.endsWith('/fail'))
    failures++
    return new Response()
  })
  const run = () =>
    prepare(env, async (args) => {
      if (args[0] === 'rm') return
      builds++
      throw Error('build')
    })
  for (const headers of [
    {},
    { 'X-Bake-Size': '0' },
    { 'X-Bake-Size': '3e0', 'Content-Length': '3' },
    { 'X-Bake-Size': '100663297' },
    { 'X-Bake-Size': '3', 'Content-Length': '4' },
    { 'X-Bake-Size': '3', 'Content-Length': 'invalid' },
    { 'Content-Length': '-3' },
  ]) {
    reply = new Response('zip', { headers })
    await assert.rejects(run(), /size/)
  }
  reply = new Response('zip', { headers: { 'X-Bake-Size': '4' } })
  await assert.rejects(run(), /source/)
  let canceled = false
  reply = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2))
        controller.enqueue(Uint8Array.of(3, 4))
      },
      cancel() {
        canceled = true
      },
    }),
    { headers: { 'X-Bake-Size': '3' } },
  )
  await assert.rejects(run(), /source/)
  assert.equal(canceled, true)
  assert.equal(builds, 0)
  assert.equal(failures, 9)
  // An older Studio sends only the ordinary HTTP length.
  reply = new Response('zip', { headers: { 'Content-Length': '3' } })
  await assert.rejects(run(), /build/)
  assert.equal(builds, 1)
})

test('스튜디오 가이드는 공개 파일이 아니며 인증과 검수본 확인을 거친다', async (t) => {
  const { guideKey } = await import('../server/studio-guide.mjs')
  const { env, request, bucket } = webStudio(t)
  const pdf = 'admin/studio-guide.pdf'
  const status = 'admin/studio-guide'
  for (const route of [status, pdf]) {
    const response = await onRequest({
      env,
      params: { path: route.split('/') },
      request: new Request('https://studio.test/api/' + route),
    })
    assert.equal(response.status, 401)
  }
  assert.deepEqual(await (await request(status)).json(), { ready: false })
  assert.equal((await request(pdf)).status, 404)
  const wrong = new Blob(['%PDF-other'])
  assert.equal((await request(pdf, 'PUT', wrong)).status, 400)
  assert.equal((await request(pdf, 'PUT', wrong, { Cookie: '' })).status, 401)
  assert.equal((await request(pdf, 'PUT', wrong, { Origin: 'https://other.test' })).status, 403)
  assert.equal(bucket.objects.size, 0)
  await bucket.put(guideKey, Buffer.from('%PDF-fixture'))
  assert.deepEqual(await (await request(status)).json(), { ready: true })
  const response = await request(pdf)
  assert.equal(response.headers.get('Content-Type'), 'application/pdf')
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store')
  assert.match(response.headers.get('Content-Disposition'), /^inline;/)
  assert.equal(await response.text(), '%PDF-fixture')
  assert.equal((await request(pdf, 'DELETE')).status, 405)
})

test('웹 모델 위의 카드 공개와 복원은 원본 교체 없이 동작하며 직접 원본 발행을 막는다', async (t) => {
  const { request, path, upload, published, draft } = webStudio(t)
  const review = (await (await upload()).json()).review
  const post = (url, data) => request(url, 'POST', data)
  assert.equal(
    (await post(path + '/' + review.id + '/publish', { confirmed: true }))
      .status,
    200,
  )
  const current = async () => (await request('world')).json()
  const before = await current()
  const editor = await (await request('admin/draft')).json()
  assert.deepEqual(
    editor.publicCards.rooms.map((r) => r.id),
    ['shop', 'release'],
  )
  assert.equal(
    (await post('admin/publish', { revision: draft.id })).status,
    409,
  )
  const layout = structuredClone(published.layout)
  layout.roomTours[0].title = '가게'
  layout.roomTours.push({ room: 'release', title: '파티', order: 1 })
  const save = await request('admin/draft', 'PUT', {
    revision: draft.id,
    layout,
  })
  assert.equal(save.status, 200)
  const status = async () => (await request('admin/stories')).json()
  const summary = await status()
  assert.deepEqual(summary.changes, [
    '카드 수정 · 편집샵',
    '카드 수정 · 출시 파티',
  ])
  assert.equal(
    (await post('admin/stories/publish', { ...summary, confirmed: true }))
      .status,
    200,
  )
  const after = await current()
  assert.equal(after.id, before.id)
  assert.deepEqual(after.layout.pages, before.layout.pages)
  assert.deepEqual(after.layout.roomTours, [
    { ...layout.roomTours[0], room: 'shop' },
    layout.roomTours[1],
  ])
  assert.equal(
    (
      await post('admin/stories/restore', {
        ...(await status()),
        confirmed: true,
      })
    ).status,
    200,
  )
  assert.deepEqual(await current(), before)
})

test('고급 원본 검토는 웹 모델 교체 동의가 없거나 오래되면 공개하지 않는다', async (t) => {
  const { db, request, path, upload, draft } = webStudio(t)
  const review = (await (await upload()).json()).review
  const published = await (
    await request(path + '/' + review.id + '/publish', 'POST', {
      confirmed: true,
    })
  ).json()
  const { version, state } = await world(db)
  await commit(db, version, {
    ...state,
    job: {
      id: 'original',
      asset: 'old',
      revision: draft.id,
      kind: 'review',
      status: '검토 가능',
    },
  })
  const approve = (body) =>
    request('admin/reviews/original/publish', 'POST', body)
  assert.equal((await approve()).status, 409)
  assert.equal((await approve({ replaceWebModel: 'outdated' })).status, 409)
  assert.deepEqual((await world(db)).state.published, state.published)
  assert.equal(
    (await approve({ replaceWebModel: published.token })).status,
    200,
  )
  const restored = (await world(db)).state
  assert.deepEqual(
    restored.published.layout.pages,
    state.published.layout.pages,
  )
  assert.deepEqual(restored.previous, state.published)
})

test('기존 공개본 연결은 카메라와 배치가 일치해야 하며 재베이킹과 복원은 원본과 글을 보존한다',async t=>{
 const {send,source,request,callback,db,bucket,path,remote}=blenderStudio(t)
 const {pack,read}=await bakedJob(t)
 await pack()
 const file=await read()
 const editor='admin/blend-zip/editor'
 const status=async()=> (await request()).json()
 const finish=async id=>{
  assert.equal((await callback(id,'packing',controlsBody())).status,200)
  assert.equal((await callback(id,'result',new Blob([file]))).status,200)
  const s=await status()
  const result=await request(path+'/'+s.review.id+'/publish','POST',{confirmed:true,token:s.token})
  assert.equal(result.status,200)
  return result.json()
 }
 const {bake}=await (await send()).json()
 await callback(bake.id,'claim')
 const live=await finish(bake.id)
 const before=await (await request('world')).json()
 assert.equal(JSON.stringify(before).includes('author'),false)
 const current=await world(db)
 delete current.state.published.webModel.author
 await commit(db,current.version,current.state)
 const link=async token=>{
  const s=await (await send(token+'&link=1')).json()
  const id=s.bake.id
  assert.equal((await callback(id,'claim')).status,200)
  assert.equal((await (await callback(id,'settings')).json()).indexOnly,true)
  return id
 }
 const wrong=await link(live.token)
 const mismatch={...controlSheet,items:[{...bakeItems[0],position:[1,2,3]}]}
 assert.equal((await callback(wrong,'packing',new Blob([JSON.stringify(mismatch)]))).status,422)
 const clear=await (await request('admin/blend-zip/'+wrong,'DELETE')).json()
 const id=await link(clear.token)
 assert.equal((await callback(id,'packing',controlsBody())).status,200)
 assert.deepEqual(await (await request('world')).json(),before)
 bucket.objects.get('bake-source/'+id+'.zip').uploaded=new Date(0)
 assert.equal((await request(editor,'GET',null,{Cookie:''})).status,401)
 const data=await (await request(editor)).json()
 assert.equal(data.linked,true)
 assert.equal(data.protectedLegacy,true)
 assert.equal((await request('admin/publish','POST',{})).status,409)
 const edits=[{key:'counter',x:40}]
 for(const change of [{key:'other'},{key:'counter',power:3},{key:'counter',x:1299},{key:'counter',x:0.1},{key:'counter',script:'x'}]){
  assert.equal((await request(editor,'POST',{token:data.token,edits:[change]})).status,422)
 }
 const edit=token=>request(editor,'POST',{token,edits})
 const first=await (await edit(data.token)).json()
 assert.equal((await edit(data.token)).status,409)
 const retry=await (await request('admin/blend-zip/'+first.bake.id,'DELETE')).json()
 assert.deepEqual((await (await request(editor)).json()).edits,edits)
 const second=await (await edit(retry.token)).json()
 const job=second.bake.id
 assert.deepEqual(await (await callback(job,'claim')).arrayBuffer(),await source.arrayBuffer())
 assert.deepEqual((await (await callback(job,'settings')).json()).edits,edits)
 const done=await finish(job)
 assert.equal(done.recovery,true)
 assert.equal(remote.dispatches.length,5)
 assert.deepEqual((await (await request(editor)).json()).saved,edits)
 assert.deepEqual((await (await request('world')).json()).layout.pages,before.layout.pages)
 const restored=await (await request(path+'/restore','POST',{token:done.token})).json()
 assert.deepEqual((await (await request(editor)).json()).edits,[])
 assert.deepEqual(await (await request('world')).json(),before)
 assert.equal((await request(path+'/recovery','POST',{token:restored.token})).status,200)
 assert.equal((await (await request('world')).json()).id,'before')
 assert.ok(bucket.objects.has('bake-source/'+id+'.zip'))
})


test('D1 결합 한도 안에서 복원본과 재베이킹 원본을 지키며 미사용 파일만 회수한다', async () => {
  const state = {
    published: { asset: 'live', webModel: { author: { source: 'linked' } } },
    recovery: { asset: 'old', model: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', blend: 'blend/old' },
    webReview: { id: 'review', webModel: { author: { source: 'pending' } } },
    bake: { id: 'current' },
  }
  const db = store(state)
  const prepare = db.prepare.bind(db)
  const excessive = []
  db.prepare = sql => {
    // Stock SQLite permits much longer unions than the deployed D1 store.
    if ((sql.match(/\b(?:UNION|INTERSECT|EXCEPT)\b/gi) ?? []).length > 4)
      excessive.push(sql)
    return prepare(sql)
  }
  const saved = ['baked/live', 'baked/old', 'editor/' + state.recovery.model, 'blend/old']
  for (const name of [...saved, 'baked/orphan', 'editor/' + 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'])
    db.prepare("INSERT INTO files VALUES(?,0,'test')").bind(name).run()
  const bucket = memoryBucket()
  useLargeFiles(bucket)
  try {
    const keep = ['source/' + state.recovery.model, 'blend/old', 'web/web-review',
      'bake-source/linked.zip', 'bake-source/pending.zip', 'bake-source/current.zip']
    for (const key of [...keep, 'bake-source/orphan.zip']) {
      await bucket.put(key, Buffer.from('zip'))
      bucket.objects.get(key).uploaded = new Date(0)
    }
    await commit(db, 0, state)
    assert.deepEqual(excessive, [])
    assert.deepEqual(db.prepare('SELECT name FROM files ORDER BY name').all().results.map(r => r.name), saved.sort())
    assert.deepEqual([...bucket.objects.keys()].sort(), keep.sort())
  } finally {
    useLargeFiles(null)
  }
})
