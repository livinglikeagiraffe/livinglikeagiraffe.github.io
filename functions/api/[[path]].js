import { guideHeaders, guideKey, guideLimit, isGuide } from '../../server/studio-guide.mjs'
import {
  requireCurrent,
  webPath,
  webStatus,
} from '../../server/web-publication.mjs'
import { handleBlendZip } from '../../cloud/blend-zip.mjs'
import { handleStories } from '../../cloud/story-publication.mjs'
import { modelOnly, publicCards, publicSceneRevision } from '../../server/story-layout.mjs'
import { handleWebModel, webFile } from '../../cloud/web-model.mjs'
import { layerName, layerResponse } from '../../cloud/room-layers.mjs'
import { castKey } from '../../shared/character-delivery.mjs'
import {
  active,
  bakeKey,
  castOf,
  finishedBake,
  workFor,
} from '../../cloud/review-job.mjs'
import {
  characterByteLimit,
  editorListing,
  requestEditorBuild,
  planEditorBuild,
  recipesFor,
  remaining,
  finishCast,
  castAvailable,
  characterTransfer,
} from '../../cloud/character-delivery.mjs'
import { characterListing, editCharacters } from '../../cloud/characters.mjs'
import {
  availableImport,
  uploadedScene,
  inspectResult,
  checkBlend,
} from '../../cloud/handoff.mjs'
import { publisherVersion } from '../../shared/helper-connection.mjs'
import { Buffer } from 'node:buffer'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { validate } from '../../server/layout.mjs'
import {
  editorView,
  visitorView,
  publishedState,
  restoredState,
} from '../../server/world-views.mjs'
import {
  asset,
  commit,
  complete,
  reject,
  reviewed,
  listVersions,
  nameVersion,
  readVersion,
  saveDraft,
  world,
  waitingDeadline,
  workingDeadline,
  useLargeFiles,
  largeFile,
  largeFileLimit,
} from '../../cloud/state.mjs'
import { validateResult } from '../../cloud/glb.mjs'

const digest = (value) => createHash('sha256').update(value).digest('hex')
const secret = () => randomBytes(32).toString('hex')
const equal = (a, b) =>
  typeof a === 'string' &&
  typeof b === 'string' &&
  timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))
const json = (value, status = 200, headers = {}) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'private, no-store', ...headers },
  })
const setting = (db, name) =>
  db
    .prepare('SELECT value FROM settings WHERE name=?')
    .bind(name)
    .first('value')
const catalog = async (db, model) =>
  JSON.parse(await setting(db, 'catalog/' + model))
function characterBuildStatus(task) {
  if (!task) return null
  return { id: task.id, status: active(task) || !task.token ? task.status : '실패', error: task.error }
}
const limit = 16 * 1024 * 1024
// A request can be read once but may run more than once.
const received = new WeakMap()
async function body(req, maximum) {
  if (!received.has(req)) received.set(req, await receive(req, maximum))
  return received.get(req)
}
async function receive(req, maximum) {
  if (Number(req.headers.get('Content-Length')) > maximum)
    reject(413, '파일이 너무 큽니다.')
  const reader = req.body?.getReader()
  if (!reader) reject(400, '본문이 필요합니다.')
  // Full Blender files approach the isolate's memory; hold one copy only.
  const declared = Number(req.headers.get('Content-Length'))
  const whole = declared > 0 ? Buffer.allocUnsafe(declared) : null
  const chunks = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (total + value.length > maximum || (whole && total + value.length > declared)) {
      await reader.cancel()
      reject(413, '파일이 너무 큽니다.')
    }
    if (whole) whole.set(value, total)
    else chunks.push(value)
    total += value.length
  }
  if (whole) return total === declared ? whole : whole.subarray(0, total)
  return Buffer.concat(chunks, total)
}
const input = async (req) =>
  JSON.parse((await body(req, 650000)).toString('utf8'))

async function login(db, request) {
  const { key } = await input(request)
  if (typeof key !== 'string' || !equal(digest(key), await setting(db, 'key')))
    reject(403, '관리자 키가 맞지 않습니다.')
  const token = secret(),
    expires = Date.now() + 8 * 3600000
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires<=?').bind(Date.now()),
    db
      .prepare('INSERT INTO sessions VALUES (?,?)')
      .bind(digest(token), expires),
  ])
  return json({ ok: true }, 200, {
    'Set-Cookie':
      'riragi=' +
      token +
      '; Path=/api; Max-Age=28800; HttpOnly; SameSite=Strict; Secure',
  })
}

// Packs the job's light with the draft it started for, or asks the helper to
// start again when the draft moved on meanwhile.
async function finishJob(db, { state, version }, light) {
  const { job, draft } = state
  if (job.startedFor !== draft.id) return json({ again: true })
  const cast = await finishCast(db, job.cast, draft.layout)
  await commit(db, version, complete({ ...state, job: { ...job, cast } }, light))
  return json({ ok: true })
}

async function helper(db, req, route, current) {
  const { state, version } = current
  const [, id, action] = route.split('/')
  const incoming = availableImport(state)
  const inspecting = incoming?.id === id
  const preparing = state.characterBuild?.id === id
  const field = inspecting ? 'incoming' : preparing ? 'characterBuild' : 'job'
  const j = state[field]
  if (
    !active(j) ||
    id !== j.id ||
    (!inspecting && !preparing && j.revision !== state.draft.id) ||
    !equal(req.headers.get('Authorization'), 'Bearer ' + j.token)
  )
    reject(403, '작업 시간이 끝났거나 장면이 바뀌었습니다.')
  if (!preparing && action === 'source' && req.method === 'GET')
    return asset(db, 'source/' + (inspecting ? id : state.draft.model))
  const mine =
    !!j.attempt && equal(req.headers.get('X-Publisher-Attempt'), j.attempt)
  const helperVersion = req.headers.get('X-Publisher-Version')
  if (
    ['start', 'blend', 'result', 'reuse', 'characters'].includes(action) &&
    helperVersion !== publisherVersion &&
    // A studio deployed meanwhile still takes what it had asked for.
    !(mine && helperVersion === j.version)
  )
    throw Object.assign(
      Error('스튜디오가 업데이트되었습니다. 도우미도 업데이트한 뒤 이어집니다.'),
      { status: 409, outdated: true },
    )
  if (action === 'start' && req.method === 'POST') {
    if (j.attempt && !mine && req.headers.get('X-Publisher-Claim') === 'waiting')
      reject(
        409,
        '다른 도우미가 처리 중입니다. 이어서 처리하려면 스튜디오에서 선택하세요.',
      )
    const attempt = secret()
    const work =
      field === 'job' ? await workFor(db, state, helperVersion) : {}
    await commit(db, version, {
      ...state,
      [field]: {
        ...j,
        attempt,
        ...work,
        version: helperVersion,
        deadline: workingDeadline(),
        status: inspecting ? '파일 확인 중' : preparing ? '최적화' : '베이크',
      },
    })
    const characters = inspecting ? undefined : await remaining(db, work.recipes ?? j.recipes)
    if (preparing) return json({attempt,kind:j.kind,characters})
    const model = await catalog(db,state.draft.model)
    return json({
      attempt,
      characters,
      reuseLighting: !!work.reuseAsset,
      // A helper that knows this sends the light before the Blender file.
      lightFirst: true,
      kind: j.kind,
      publication: state.published.id,
      snapshot: inspecting ? undefined : state.draft,
      rooms: model.rooms.map((r) => r.id),
    })
  }
  if (!mine)
    reject(409, '다른 도우미가 이 작업을 이어받았습니다.')
  // The checks above already refused a job nobody wants any more.
  if (action === 'wanted' && req.method === 'GET') return json({ ok: true })
  if (!inspecting && action === 'characters') {
    if (!j.attempt) reject(409, '먼저 작업을 시작하세요.')
    const result = await characterTransfer(
      db,
      current,
      req,
      route.split('/').slice(2),
      recipesFor(j, state.draft.layout),
      body,
    )
    return result instanceof Response ? result : json(result)
  }
  if (preparing && action === 'result' && req.method === 'PUT') {
    if (!j.attempt || (await remaining(db, j.recipes)).length)
      reject(409, '캐릭터 변환을 먼저 완료하세요.')
    await commit(db, version, {
      ...state,
      characterBuild: await planEditorBuild(db, null, await characterListing(db, state.draft.layout), secret)
        ?? { id, status: '완료' },
    })
    return json({ ok: true })
  }
  if (action === 'fail' && req.method === 'POST') {
    const { error } = await input(req)
    await commit(db, version, {
      ...state,
      [field]: {
        ...j,
        token: undefined,
        attempt: undefined,
        status: '실패',
        error: String(error || '도우미를 다시 실행하세요.').slice(0, 300),
      },
    })
    return json({ ok: true })
  }
  if (preparing) reject(404, '캐릭터 작업을 찾을 수 없습니다.')
  if (inspecting && action === 'result' && req.method === 'PUT')
    return inspectResult(db, current, req, { body, json, limit })
  if (inspecting) reject(404, '작업을 찾을 수 없습니다.')
  if (action === 'blend' && req.method === 'PUT') {
    const bytes = await body(req, largeFile('blend/') ? largeFileLimit : limit)
    checkBlend(bytes)
    const name = 'blend/' + digest(bytes)
    await commit(
      db,
      version,
      { ...state, job: { ...j, blend: name } },
      { name, bytes },
    )
    return json({ ok: true })
  }
  if (action === 'reuse' && req.method === 'POST' && j.status === '베이크') {
    if (!j.blend || !j.reuseAsset)
      reject(409, '재사용할 조명과 이 개정의 Blender 파일을 확인하세요.')
    return finishJob(db, current, j.reuseAsset)
  }
  if (action === 'result' && req.method === 'PUT' && j.status === '베이크') {
    const bytes = await body(req, limit)
    const model = await catalog(db, state.draft.model)
    validateResult(bytes, model.rooms, state.draft.layout.items)
    const hash = digest(bytes)
    // Kept first and by itself: whatever happens next, this light is not baked
    // again.
    const kept = {
      ...state,
      baked: { bakeKey: j.bakeKey, asset: hash },
      job: { ...j, reuseAsset: hash },
    }
    await commit(db, version, kept, { name: 'baked/' + hash, bytes })
    // The Blender file and `reuse` follow. Older helpers sent that file already.
    if (!j.blend) return json({ kept: true })
    return finishJob(db, { state: kept, version: version + 1 }, hash)
  }
  reject(404, '작업을 찾을 수 없습니다.')
}

// Reviewed rebakes shipped with Pages, indexed by the exact published bytes.
// A new Studio publication always serves its own asset, even in the same room.
const bundledBakes = new Map([
  ['659529b33e5cf67bf6beff6c1c90276d88f080cdf2f4a79178ccdfb2cbf7bbb6',
   'b45596014238a60468dca4abe5e7eb85a6b558a9651e7ce02e5d0246051ed70d'],
  ['d4b87194315df46e2a35a1b1451b5458e107503fc63fbd376892da511fab2765',
   '42ce52e17b0d48bdeaf30123cbeb76de33dce351b4141ccbfbbd4cdc59dcf906'],
])
const displayKey = (key) => bundledBakes.get(key) ?? key

async function handle({ request: req, env, params, waitUntil, next }) {
  useLargeFiles(env.FILES)
  const db = env.STUDIO,
    route = [].concat(params.path || []).join('/')
  const url = new URL(req.url),
    method = req.method
  if (
    method !== 'GET' &&
    req.headers.has('Origin') &&
    req.headers.get('Origin') !== url.origin
  )
    reject(403, '같은 사이트에서 요청하세요.')
  if (route === 'login' && method === 'POST') return login(db, req)
  const isPublic = route === 'world' || route.startsWith('world/')
  if (!isPublic && !route.startsWith('helper/')) {
    const cookie = /(?:^|;\s*)riragi=([0-9a-f]{64})(?:;|$)/.exec(
      req.headers.get('Cookie') || '',
    )
    if (
      !cookie ||
      !(await db
        .prepare('SELECT 1 FROM sessions WHERE digest=? AND expires>?')
        .bind(digest(cookie[1]), Date.now())
        .first())
    )
      reject(401, '스튜디오 로그인이 필요합니다.')
  }
  if (route === 'admin/studio-guide' && method === 'GET')
    return json({ ready: !!(await env.FILES.head(guideKey)) })
  if (route === 'admin/studio-guide.pdf') {
    if (method === 'PUT') {
      const bytes = await body(req, guideLimit)
      if (!isGuide(bytes)) reject(400, '이번 개정판 PDF를 선택하세요.')
      await env.FILES.put(guideKey, bytes, { onlyIf: { etagDoesNotMatch: '*' } })
      return json({ ready: true })
    }
    if (method !== 'GET') reject(405, '지원하지 않는 요청입니다.')
    const file = await env.FILES.get(guideKey)
    if (!file) reject(404, '안내서를 준비하고 있습니다.')
    return new Response(file.body, { headers: guideHeaders })
  }
  const current = await world(db),
    { state, version } = current
  const { draft, published, job } = state
  if (route === 'admin/blend-zip' || route.startsWith('admin/blend-zip/') || route.startsWith('helper/blend-zip/'))
    return handleBlendZip(env, current, req, route, { json, equal, body, input, catalog, waitUntil })
  if (state.unified && /^admin\/(publish|reviews|import|versions|handoff|download|upload)(\/|$)/.test(route))
    reject(409,'이전 장면은 복원 전용입니다. 고급 → 원본 편집을 이용하세요.')
  if (route.startsWith('helper/')) return helper(db, req, route, current)
  const visitor = async (snap, path, privateView = false) => {
    const cast = snap.cast
    return json({
      ...visitorView(snap, await catalog(db, snap.model), path),
      ...(cast && {
        characters: {
          ...cast,
          base: privateView
            ? '/api/admin/characters/files/'
            : '/api/world/characters/',
        },
      }),
    })
  }
  if (/^(?:admin\/stories|(?:admin|world)\/story-photos)(?:\/|$)/.test(route))
    return handleStories(env, current, req, route, {
      json, catalog, input, body,
      preview: (snap) => visitor(snap, '/api/world/' + displayKey(snap.asset), true),
    })
  if (method === 'GET' && route.startsWith('world/characters/')) {
    const file = /^world\/characters\/([\w-]+)\.glb$/.exec(route)?.[1]
    if (
      !file ||
      ![published, state.previous].some((snap) =>
        snap?.cast?.files.includes(file),
      )
    )
      reject(404, '공개되지 않은 캐릭터 파일입니다.')
    return asset(db, 'character/' + file + '.glb', true)
  }
  if (method === 'GET' && route === 'world')
    return visitor(published, '/api/world/' + displayKey(published.asset))
  if (method === 'GET' && route.startsWith('world/')) {
    const key = route.slice(6)
    const room = layerName(url)
    if (room === '') reject(404, '방을 찾을 수 없습니다.')
    const allowed = [published.asset, state.previous?.asset]
    if (allowed.some((source) => bundledBakes.get(source) === key)) {
      // The build emits ready-to-stream layers for bundled revisions.
      const suffix = room === undefined ? '.glb' : room === null ? '.base.glb' : '.' + room + '.webp'
      const file = await env.ASSETS.fetch(new Request(new URL('/data/' + key + suffix, url)))
      if (!file.ok || file.headers.get('content-type')?.includes('text/html')) {
        if (room) reject(404, '배경 이미지를 찾을 수 없습니다.')
        reject(503, '관람용 모델을 불러오지 못했습니다.')
      }
      return new Response(file.body, {
        headers: {
          'Content-Type': room ? 'image/webp' : 'model/gltf-binary',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      })
    }
    if (!allowed.includes(key))
      reject(404, '공개되지 않은 파일입니다.')
    if (key.startsWith('web-')) {
      const snap = [published, state.previous].find(s => s?.asset === key)
      return webFile(env.FILES, key, true, snap.webModel, room)
    }
    const cache = caches.default
    const cacheKey = new Request(url.origin + '/api/world/' + key +
      (room === undefined ? '' : room === null ? '?base=1' : '?room=' + room))
    const cached = await cache.match(cacheKey)
    if (cached) return cached
    const response = await layerResponse(await asset(db, 'baked/' + key, true), room)
    if (!response.ok) return response
    waitUntil(cache.put(cacheKey, response.clone()))
    return response
  }
  const restoreWeb =
    route === 'admin/restore' &&
    method === 'POST' &&
    (published.webModel || state.previous?.webModel)
  if (route === webPath || route.startsWith(webPath + '/') || restoreWeb) {
    return handleWebModel(
      env,
      current,
      req,
      restoreWeb ? webPath + '/restore' : route,
      { visitor, catalog, body, input, json, bundled: (key) => bundledBakes.has(key) },
    )
  }
  const model = await catalog(db, draft.model)
  const editor = (snap) =>
    json({ ...editorView(snap, model), publishing: 'helper' })
  if (route === 'admin/draft' && method === 'GET')
    return json({ ...editorView(draft, model), publishing: 'helper', unified:!!state.unified, publicWebModel: !!published.webModel, publicCards: publicCards(published) })
  if (route === 'admin/draft' && method === 'PUT') {
    const { revision, layout } = await input(req)
    if (revision !== draft.id)
      reject(409, '다른 변경이 먼저 저장되었습니다. 다시 열어 확인하세요.')
    return editor(
      await saveDraft(
        db,
        current,
        revision,
        draft.model,
        validate(layout, model),
      ),
    )
  }
  if (route === 'admin/versions' && method === 'GET')
    return json(await listVersions(db))
  if (route === 'admin/versions' && method === 'POST') {
    const { revision, name } = await input(req)
    return json(await nameVersion(db, current, revision, name))
  }
  const historyRoute =
    /^admin\/versions\/([a-f0-9]{64})(?:\/(model|restore))?$/.exec(route)
  if (historyRoute) {
    const [, id, action] = historyRoute
    const snap = await readVersion(db, id)
    if (method === 'GET' && action === 'model')
      return asset(db, 'editor/' + snap.model)
    const source = await catalog(db, snap.model)
    if (method === 'GET' && !action)
      return json({
        ...editorView(snap, source),
        asset: '/api/admin/versions/' + id + '/model',
        characterLibrary: await editorListing(db,await characterListing(db, snap.layout)),
      })
    if (method === 'POST' && action === 'restore') {
      const { revision } = await input(req)
      const next = await saveDraft(
        db,
        current,
        revision,
        snap.model,
        validate(snap.layout, source),
        'restore',
      )
      return json({ ...editorView(next, source), publishing: 'helper' })
    }
  }
  if (method === 'GET' && route === 'admin/model/' + draft.model)
    return asset(db, 'editor/' + draft.model)
  if (
    [
      'admin/download/published',
      'admin/upload',
      'admin/import',
      'admin/upload-status',
    ].includes(route) ||
    /^admin\/(model|compare|candidate)\//.test(route)
  )
    return uploadedScene(db, current, req, route, {
      json,
      body,
      input,
      limit,
      secret,
      catalog,
    })
  if (method === 'GET' && route === 'admin/characters')
    return json(
      await editorListing(db, await characterListing(db, draft.layout)),
    )
  if (route === 'admin/characters/prepare' && method === 'POST')
    return json(
      await requestEditorBuild(
        db,
        current,
        await characterListing(db, draft.layout),
        url.origin,
        secret,
      ),
    )
  if (route === 'admin/characters/prepare' && method === 'GET') {
    return json(characterBuildStatus(state.characterBuild) ?? {})
  }
  if (route.startsWith('admin/characters/') && method !== 'GET') {
    const result = await editCharacters(db, current, req, route, {
      body,
      input,
      limit: characterByteLimit,
      secret,
    })
    return json(
      result.library
        ? { ...result, library: await editorListing(db, result.library) }
        : await editorListing(db, result),
    )
  }
  // The bundled clay sample is also available on older, single-model D1 seeds.
  if (
    method === 'GET' &&
    route === 'admin/characters/files/riragi-biped.glb' &&
    next
  ) {
    const stored = await db
      .prepare('SELECT 1 FROM files WHERE name=? LIMIT 1')
      .bind('character/riragi-biped.glb')
      .first()
    if (!stored) {
      const modelId = await setting(db, 'clay/biped-model')
      const sampleModel =
        modelId &&
        (await characterListing(db)).models.find((m) => m.id === modelId)
      if (sampleModel)
        return asset(db, 'character/' + sampleModel.file + '.glb')
      const sample = await next()
      return new Response(sample.body, {
        status: sample.status,
        headers: {
          'Content-Type': 'model/gltf-binary',
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
  }
  if (method === 'GET' && route.startsWith('admin/characters/files/'))
    return asset(
      db,
      'character/' + route.slice('admin/characters/files/'.length),
    )
  if (route === 'admin/status' && method === 'GET') {
    const { token, deadline, attempt, recipes, ...view } = job || {}
    if (token && !active(job))
      Object.assign(view, {
        status: '실패',
        error: '작업 시간이 끝났습니다. 미리보기를 다시 만드세요.',
      })
    return json({
      published: published.id,
      sceneRevision: publicSceneRevision(state),
      webToken: webStatus(state).token,
      webModel: !!published.webModel,
      previous: !!state.previous,
      baked: !!finishedBake(state, bakeKey(draft)),
      characterBuild: characterBuildStatus(state.characterBuild),
      job: job ? view : null,
      helper: active(job)
        ? url.origin + '/api/helper/' + job.id + '#' + token
        : null,
    })
  }
  if (['admin/reviews', 'admin/publish'].includes(route) && method === 'POST') {
    const { revision } = await input(req)
    if (revision !== draft.id) reject(409, '저장된 최신 초안을 확인하세요.')
    const kind = route.endsWith('reviews') ? 'review' : 'publish'
    if (kind === 'publish' && published.webModel)
      reject(409, '공개 전 미리보기에서 웹 모델 교체를 확인하세요.')
    const { cast, castKey: signature } = await castOf(db, draft)
    if (active(job) || job?.status === '검토 가능') {
      if (job.kind !== kind) reject(409, '준비 중인 결과를 먼저 확인하세요.')
      if (
        job.revision === revision &&
        // A job that starts, or starts again, takes the cast of that moment.
        ((active(job) && job.startedFor !== revision) ||
          ((job.castKey ?? castKey(job.cast)) === signature &&
            (active(job) || (await castAvailable(db, job.cast)))))
      )
        return json({ job: job.id }, 202)
    }
    const next = {
      id: crypto.randomUUID(),
      revision,
      kind,
      cast,
      castKey: signature,
      bakeKey: bakeKey(draft),
      version: publisherVersion,
      status: '대기',
      token: secret(),
      deadline: waitingDeadline(),
    }
    await commit(db, version, { ...state, job: next })
    return json({ job: next.id }, 202)
  }
  // The helper notices within seconds and stops baking.
  if (route === 'admin/reviews/cancel' && method === 'POST') {
    const { job: id } = await input(req)
    if (job?.id === id && active(job))
      await commit(db, version, {
        ...state,
        job: { id, revision: job.revision, kind: job.kind, status: '취소' },
      })
    return json({ ok: true })
  }
  const review = /^admin\/reviews\/([^/]+)(?:\/(asset|publish))?$/.exec(route)
  if (review) {
    if (
      method === 'POST' &&
      review[2] === 'publish' &&
      job?.id === review[1] &&
      job.status === '공개 완료'
    )
      return json({ ok: true })
    const snapshot = reviewed(state, review[1])
    if (!await castAvailable(db, snapshot.cast)) {
      const error = '캐릭터 파일이 없습니다. 공개 전 미리보기를 다시 만드세요.'
      await commit(db, version, { ...state, job: { ...job, status: '실패', error } })
      reject(409, error)
    }
    if (method === 'GET' && !review[2])
      return visitor(modelOnly(published, snapshot), '/api/admin/reviews/' + job.id + '/asset', true)
    if (method === 'GET' && review[2] === 'asset')
      return layerResponse(await asset(db, 'baked/' + snapshot.asset), layerName(url))
    if (method === 'POST' && review[2] === 'publish') {
      const confirmation = req.body && (await input(req))?.replaceWebModel
      if (published.webModel || confirmation) requireCurrent(state, confirmation)
      await commit(db, version, publishedState(state, snapshot))
      return json({ ok: true })
    }
  }
  if (route === 'admin/restore' && method === 'POST') {
    const expected = req.body && (await input(req))?.token
    if (expected) requireCurrent(state, expected)
    if (!state.previous) reject(409, '직전 공개본이 없습니다.')
    await commit(db, version, restoredState(state))
    return json({ ok: true })
  }
  reject(404, '이 클라우드 스튜디오에서 제공되지 않는 요청입니다.')
}

export async function onRequest(ctx) {
  const { env, params, waitUntil, next } = ctx
  // The helper and an editor often write at the same moment, and a draft is saved
  // many times while a large file arrives. The one who came second wrote nothing,
  // so the request runs again with what it already sent: every check is made on
  // the new state, and a job that is no longer wanted is refused there.
  for (let round = 0; ; round++)
    try {
      return await handle({ request: ctx.request, env, params, waitUntil, next })
    } catch (e) {
      if (e.retry && round < 5 && ![].concat(params.path).includes('web-model') &&
        !([].concat(params.path).join('/') === 'admin/blend-zip' && ctx.request.method === 'POST'))
        continue
      return failure(e)
    }
}

function failure(e) {
    if (/^D1_/.test(e.message)) {
      console.error(e.message)
      return json({ error: '저장소가 잠시 응답하지 않았습니다. 조금 뒤에 다시 시도하세요.' }, 503)
    }
    return json({ error: e.message, retry: e.retry, outdated: e.outdated }, e.status || 400)
}
