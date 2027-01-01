import { Buffer } from 'node:buffer'
import { createHash, randomUUID } from 'node:crypto'
import { bakedLimit } from '../shared/baked-package.mjs'
import {
  acceptControls,
  editJob,
  sourceEditor,
} from '../server/blend-author.mjs'
import { webStatus } from '../server/web-publication.mjs'
import {
  sourceLimit,
  tailSize,
  headSize,
  checkArchive,
  startBake,
  cancelBake,
  expectBake,
  progressBake,
  failBake,
  finishBake,
} from '../server/blend-jobs.mjs'
import { commit, world, reject } from './state.mjs'

const repo = 'livinglikeagiraffe/livinglikeagiraffe.github.io'
const unavailable =
  '자동 준비 서비스가 연결되지 않았습니다. 사이트 담당자에게 알려 주세요.'
const dispatchError =
  '자동 준비 요청을 보내지 못했습니다. 잠시 뒤 다시 올리거나 사이트 담당자에게 알려 주세요.'
const source = (id) => 'bake-source/' + id + '.zip'
const discard = (bucket, id) => bucket.delete([source(id)]).catch(() => {})
const digest = (value) => createHash('sha256').update(value).digest('hex')

// Conversion events never deploy Pages. Staging additionally pins a reviewed SHA.
const trialBranch = 'studio/blender-preview'
const trialEnvironment = 'studio-blender-preview'

function connection(env) {
  const { BLEND_DISPATCH_TOKEN, BLEND_PREVIEW_TOKEN, BLEND_PREVIEW_SHA } = env
  if (BLEND_PREVIEW_SHA !== undefined || BLEND_PREVIEW_TOKEN !== undefined) {
    if (
      BLEND_DISPATCH_TOKEN !== undefined ||
      !BLEND_PREVIEW_TOKEN ||
      !/^[0-9a-f]{40}$/.test(BLEND_PREVIEW_SHA)
    )
      reject(503, unavailable)
    return { token: BLEND_PREVIEW_TOKEN, preview: BLEND_PREVIEW_SHA }
  }
  if (!BLEND_DISPATCH_TOKEN) reject(503, unavailable)
  return { token: BLEND_DISPATCH_TOKEN }
}

async function github({ token, preview }, id, task = 'studio-bake') {
  const url = 'https://api.github.com/repos/' + repo
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'riragi-studio',
    'X-GitHub-Api-Version': '2026-03-10',
    ...(id && { 'Content-Type': 'application/json' }),
  }
  try {
    const data = {
      ref: preview ? trialBranch : 'main',
      task,
      description: id,
      environment: preview ? trialEnvironment : 'studio-bake',
      auto_merge: false,
      production_environment: false,
      transient_environment: true,
      // GitHub Pages also emits a deployment on main. Our 'prepare' job
      // skips that event and cannot be a prerequisite for its own dispatch.
      ...(!preview && {
        required_contexts: ['deploy', 'build', 'report-build-status'],
      }),
    }
    const response = await fetch(url + (id ? '/deployments' : ''), {
      headers,
      method: id ? 'POST' : 'GET',
      // Workers supports manual redirect handling across compatibility dates.
      // Never forward the bearer credential to another URL.
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      ...(id && { body: JSON.stringify(data) }),
    })
    if (id) {
      if (response.status !== 201) return false
      const event = await response.json()
      return (
        /^[0-9a-f]{40}$/.test(event.sha) &&
        (!preview || event.sha === preview) &&
        event.ref === data.ref &&
        event.environment === data.environment &&
        event.description === id &&
        event.task === task &&
        event.production_environment === false &&
        event.transient_environment === true
      )
    }
    if (!response.ok) return false
    const info = await response.json()
    return (
      info.full_name === repo &&
      info.visibility === 'public' &&
      info.default_branch === 'main'
    )
  } catch {
    return false
  }
}

async function dispatchFailed(db, bucket, id) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { state, version } = await world(db)
    if (state.bake?.id !== id || state.bake.stage !== 'queued') return state
    const failed = failBake(state, id, dispatchError)
    try {
      await commit(db, version, failed)
      await discard(bucket, id)
      return failed
    } catch (error) {
      if (!error.retry) throw error
    }
  }
  reject(503, dispatchError)
}

async function submit(env, { state, version }, req, { json, waitUntil }) {
  const { FILES: bucket, STUDIO: db, BLEND_RUNNER_KEY: key } = env
  if (!bucket || !(key?.length >= 32)) reject(503, unavailable)
  const target = connection(env)
  const query = new URL(req.url).searchParams
  const next = startBake(state, query.get('token'), query.get('link') === '1')
  const id = next.bake.id
  if (
    req.headers.get('Content-Type') !== 'application/octet-stream' ||
    req.headers.has('Content-Encoding')
  )
    reject(415, '원본 ZIP을 선택하세요.')
  const size = Number(req.headers.get('Content-Length'))
  if (!Number.isSafeInteger(size) || size <= 0 || !req.body)
    reject(411, 'ZIP 파일 크기를 확인할 수 없습니다.')
  if (size > sourceLimit) reject(413, '원본 ZIP은 96MB까지 올릴 수 있습니다.')
  // Do not buffer a 96 MiB request in a Pages isolate, nor replay a consumed
  // stream on a conflicting publication. Each attempt owns a fresh object.
  try {
    const saved = await bucket.put(source(id), req.body)
    if (saved?.size !== size)
      reject(422, '원본이 온전히 도착하지 않았습니다. 다시 올려 주세요.')
    const tail = await bucket.get(source(id), {
      range: { suffix: Math.min(tailSize, size) },
    })
    const suffix = Buffer.from(await tail.arrayBuffer())
    const prefix =
      size <= suffix.length
        ? suffix
        : Buffer.from(
            await (
              await bucket.get(source(id), {
                range: { offset: 0, length: headSize },
              })
            ).arrayBuffer(),
          )
    checkArchive(suffix, size, prefix)
    if (!(await github(target))) reject(503, unavailable)
  } catch (error) {
    await discard(bucket, id)
    if (error.status) throw error
    reject(503, '원본을 보관하지 못했습니다. 잠시 뒤 다시 시도하세요.')
  }
  return enqueue(db, bucket, version, next, target, json, waitUntil)
}

async function enqueue(db, bucket, version, next, target, json, waitUntil) {
  const { id } = next.bake
  // Keep the D1 transition and the single dispatch alive together even if
  // the tab closes during the commit. Never dispatch a rejected revision.
  async function accept() {
    try {
      await commit(db, version, next)
    } catch (error) {
      await discard(bucket, id)
      throw error
    }
    return (await github(target, id)) ? next : dispatchFailed(db, bucket, id)
  }
  const accepted = accept()
  waitUntil?.(accepted)
  return json(webStatus(await accepted))
}

async function worker(
  env,
  current,
  req,
  route,
  { body, json, catalog, equal },
) {
  const { STUDIO: db, FILES: bucket, BLEND_RUNNER_KEY: key } = env
  const { state, version } = current
  const claim = req.headers.get('X-Bake-Claim') || ''
  if (
    !bucket ||
    !(key?.length >= 32) ||
    !equal(req.headers.get('Authorization'), 'Bearer ' + key) ||
    !/^[a-f0-9]{64}$/.test(claim)
  )
    reject(403, '실행 권한을 확인하세요.')
  // A manual runner diagnostic can only start the fixed synthetic test.
  // Never enqueue a real job or fetch any private model for this request.
  if (route === 'helper/blend-zip/check' && req.method === 'POST') {
    const target = connection(env)
    if (target.preview || !(await github(target))) reject(503, unavailable)
    const id = randomUUID()
    if (!(await github(target, id, 'studio-check'))) reject(503, dispatchError)
    return json({ id })
  }
  const match =
    /^helper\/blend-zip\/([a-f0-9-]{36})\/(claim|settings|packing|result|fail|status)$/.exec(
      route,
    )
  if (!match || req.method !== 'POST') reject(404, '작업을 찾을 수 없습니다.')
  const [, id, action] = match
  const job = expectBake(state, id)
  if (action === 'claim') {
    const next = progressBake(state, id, 'rendering')
    next.bake.claim = digest(claim)
    await commit(db, version, next)
    const input = await bucket.get(source(job.source ?? id))
    if (!input) reject(404, '원본을 찾지 못했습니다.')
    return new Response(input.body, {
      headers: {
        'Cache-Control': 'private, no-store',
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(input.size),
        'X-Bake-Size': String(input.size),
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }
  if (!equal(job.claim, digest(claim)))
    reject(403, '실행 권한이 만료되었습니다.')
  if (action === 'status') return json({ stage: job.stage })
  if (action === 'settings')
    return json({ indexOnly: !!job.indexOnly, edits: job.edits ?? [] })
  if (action === 'packing') {
    const next = progressBake(state, id, 'packing')
    const info = JSON.parse((await body(req, 512 * 1024)).toString('utf8'))
    const current = job.indexOnly
      ? await bucket.get('web/' + state.published.asset)
      : null
    const bytes = current && Buffer.from(await current.arrayBuffer())
    try {
      await commit(db, version, acceptControls(next, info, bytes))
    } catch (error) {
      if (error.status === 422) {
        await commit(db, version, failBake(state, id, error.message))
        await discard(bucket, id)
      }
      throw error
    }
    return json({ ok: true })
  }
  if (action === 'fail') {
    await commit(db, version, failBake(state, id))
    await discard(bucket, id)
    return json({ ok: true })
  }
  expectBake(state, id, 'packing')
  if (req.headers.get('Content-Type') !== 'application/octet-stream')
    reject(415, '결과 파일을 확인하세요.')
  const bytes = await body(req, bakedLimit)
  let result
  try {
    result = finishBake(
      state,
      id,
      bytes,
      await catalog(db, state.published.model),
    )
  } catch (error) {
    if (error.status === 409 || error.status === 422) {
      await commit(db, version, failBake(state, id, error.message))
      await discard(bucket, id)
    }
    throw error
  }
  const { next, upload } = result
  await bucket.put('web/' + upload.key, upload.data)
  await commit(db, version, next)
  return json({ ok: true })
}

export async function handleBlendZip(env, current, req, route, io) {
  try {
    if (route.startsWith('helper/'))
      return await worker(env, current, req, route, io)
    if (route === 'admin/blend-zip/editor') {
      if (req.method === 'GET') return io.json(sourceEditor(current.state))
      if (req.method === 'POST') {
        const input = await io.input(req)
        const next = editJob(
          startBake(current.state, input?.token),
          input.edits,
        )
        const target = connection(env)
        if (!(env.BLEND_RUNNER_KEY?.length >= 32) || !(await github(target)))
          reject(503, unavailable)
        if (!(await env.FILES?.head(source(next.bake.source))))
          reject(
            409,
            '보관된 원본을 찾을 수 없습니다. 사이트 담당자에게 알려 주세요.',
          )
        return await enqueue(
          env.STUDIO,
          env.FILES,
          current.version,
          next,
          target,
          io.json,
          io.waitUntil,
        )
      }
    }
    if (req.method === 'POST' && route === 'admin/blend-zip')
      return await submit(env, current, req, io)
    const id = /^admin\/blend-zip\/([a-f0-9-]{36})$/.exec(route)?.[1]
    if (req.method !== 'DELETE' || !id) reject(404, '작업을 찾을 수 없습니다.')
    const next = cancelBake(current.state, id)
    await commit(env.STUDIO, current.version, next)
    if (env.FILES) await discard(env.FILES, id)
    return io.json(webStatus(next))
  } catch (error) {
    if (error.status) throw error
    reject(503, '자동 준비가 지연되고 있습니다. 다시 확인해 주세요.')
  }
}
