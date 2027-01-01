import { guideHeaders, guideKey, guideLimit, isGuide } from './studio-guide.mjs'
import { modelOnly, publicCards, publicSceneRevision } from './story-layout.mjs'
import { photoLimit } from './story-photos.mjs'
import { roomLayer } from '../shared/room-layers.mjs'
import { mountBlendZip } from './local-blend.mjs'
import express from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import {
  requireCurrent,
  webPath,
  webStatus,
  webUploadLimit,
} from './web-publication.mjs'
import { WorldStore, conflict } from './store.mjs'
import {
  handoffCandidate,
} from './compare-handoff.mjs'
import { prepareHandoff, requireHandoffInspection } from './prepare-handoff.mjs'
import { buildDir, root, modelDir, catalog, json, versionFile, writeAtomic } from './world-files.mjs'
import * as views from './world-views.mjs'
import { cachedLighting } from './baked-lighting.mjs'
import { Jobs } from './jobs.mjs'
import { StudioSessions, sessionLifetime } from './studio-sessions.mjs'
import { localCharacterDelivery } from './character-delivery.mjs'
import { characterLibrary, localCharacterByteLimit } from './characters.mjs'
// A second server must never race the first writer's atomic state-file swaps.
if (!fs.existsSync(modelDir('initial')))
  throw Error('npm run prepare:world를 먼저 실행하세요.')
const { default: lockfile } = await import('proper-lockfile')
await lockfile.lock(root, { stale: 120000, update: 10000 })
const { ensureSourceCatalog } = await import('./model-catalog.mjs')
for (const model of fs.readdirSync(path.join(root, 'models')))
  if (fs.existsSync(path.join(modelDir(model), 'source.blend')))
    await ensureSourceCatalog(model)
const store = new WorldStore((cast) => delivery.castAvailable(cast))
if (
  !fs.existsSync(path.join(buildDir(store.state.published.asset), 'world.glb'))
)
  throw Error(
    '공개 모델을 찾을 수 없습니다. 월드 저장소와 prepare:world 결과를 확인하세요.',
  )
const app = express(),
  server = createServer(app)
const tokenPath = path.join(root, 'admin-key')
if (!process.env.RIRAGI_ADMIN_KEY && !fs.existsSync(tokenPath))
  fs.writeFileSync(tokenPath, randomBytes(24).toString('base64url'), {
    mode: 0o600,
    flag: 'wx',
  })
const key =
  process.env.RIRAGI_ADMIN_KEY || fs.readFileSync(tokenPath, 'utf8').trim()
const sessions = new StudioSessions(root, key)
const hash = (s) => createHash('sha256').update(s).digest()
app.disable('x-powered-by')
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  if (
    req.method !== 'GET' &&
    req.headers.origin &&
    new URL(req.headers.origin).host !== req.headers.host
  )
    return res.sendStatus(403)
  next()
})
app.use(express.json({ limit: '2mb' }))
app.post('/api/login', (req, res) => {
  if (
    typeof req.body?.key !== 'string' ||
    !timingSafeEqual(hash(key), hash(req.body.key))
  )
    return res.sendStatus(403)
  res
    .cookie('riragi', sessions.issue(), {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure,
      maxAge: sessionLifetime,
      path: '/api',
    })
    .json({ ok: true })
})
app.use('/api/admin', (req, res, next) => {
  const sid = /\briragi=([a-f0-9]{64})\b/.exec(req.headers.cookie || '')?.[1]
  if (!sessions.accepts(sid)) return res.sendStatus(401)
  next()
})
const guidePath = path.join(root, guideKey)
app.get('/api/admin/studio-guide', (_req, res) =>
  res.json({ ready: fs.existsSync(guidePath) }),
)
app.put('/api/admin/studio-guide.pdf', express.raw({ type: 'application/octet-stream', limit: guideLimit }), (req, res) => {
  if (!isGuide(req.body)) return res.status(400).json({ error: '이번 개정판 PDF를 선택하세요.' })
  writeAtomic(guidePath, req.body)
  res.json({ ready: true })
})
app.get('/api/admin/studio-guide.pdf', (_req, res) => {
  if (!fs.existsSync(guidePath)) return res.sendStatus(404)
  res.set(guideHeaders).sendFile(guidePath, { cacheControl: false, dotfiles: 'allow' })
})
const editorView = (snap) => views.editorView(snap, catalog(snap.model))
const visitorView = (snap, asset) =>
  views.visitorView(snap, catalog(snap.model), asset)
app.get('/api/world', async (req, res) => {
  const snap = store.state.published
  const cast = Object.hasOwn(snap, 'cast')
    ? snap.cast
    : await characters.published(snap.webModel?.sourceId ?? snap.id, snap.layout)
  res.json({
    ...visitorView(snap, '/api/world/' + snap.asset),
    ...(cast && {
      characters: { ...cast, base: '/api/world/characters/' },
    }),
  })
})
// Unpublished previews show the library as it is now.
async function withCast(view, layout, fixed) {
  const cast = fixed === undefined ? await delivery.publish(layout) : fixed
  return cast
    ? { ...view, characters: { ...cast, base: '/api/admin/characters/files/' } }
    : view
}
// Character files of the current and previous published worlds only.
app.get('/api/world/characters/:file', (req, res) => {
  const name = req.params.file.replace(/\.glb$/, '')
  const { published, previous } = store.state
  const file = characters.file(name)
  if (
    !file ||
    ![published, previous].some(
      (snap) =>
        snap &&
        (Object.hasOwn(snap, 'cast')
          ? snap.cast?.files.includes(name)
          : characters.servesPublished([snap.webModel?.sourceId ?? snap.id], name)),
    )
  )
    return res.sendStatus(404)
  res
    .set('Cache-Control', 'public, max-age=31536000, immutable')
    .type('model/gltf-binary')
    .sendFile(file, { dotfiles: 'allow' })
})
function sendWorld(req, res, file) {
  const room = req.query.room
  if (room === undefined && req.query.base === undefined)
    return res.sendFile(file, { dotfiles: 'allow' })
  const bytes = roomLayer(fs.readFileSync(file), room ?? null)
  if (!bytes) return res.sendStatus(404)
  res.type(room ? 'image/webp' : 'model/gltf-binary').send(bytes)
}
app.get('/api/world/:id', (req, res) => {
  // Only assets which have completed publication receive a public route.
  if (!/^(initial|[a-f0-9]{64}|web-[a-f0-9-]{36})$/.test(req.params.id))
    return res.sendStatus(404)
  const { published, previous } = store.state
  if (![published.asset, previous?.asset].includes(req.params.id))
    return res.sendStatus(404)
  const file = path.join(buildDir(req.params.id), 'world.glb')
  if (!fs.existsSync(file)) return res.sendStatus(404)
  res.set('Cache-Control', 'public, max-age=31536000, immutable')
  const selected = [published, previous].find((s) => s?.asset === req.params.id)
  if (req.params.id.startsWith('web-') && !selected.webModel?.baked)
    return res
      .type('model/gltf-binary')
      .set('X-Content-Type-Options', 'nosniff')
      .sendFile(file, { dotfiles: 'allow' })
  sendWorld(req,res,file)
})
app.use('/api/admin',(req,res,next)=>{
  if(store.state.unified && /^\/(publish|reviews|import|versions|handoff|download|upload)(\/|$)/.test(req.path))
    return res.status(409).json({error:'이전 장면은 복원 전용입니다. 고급 → 원본 편집을 이용하세요.'})
  next()
})
app.get('/api/admin/draft', (req, res) =>
  res.json({ ...editorView(store.state.draft), unified:!!store.state.unified, publicWebModel: !!store.state.published.webModel, publicCards: publicCards(store.state.published) }),
)
app.get('/api/admin/versions', (_req, res) => res.json(store.versions()))
app.post('/api/admin/versions', (req, res) =>
  res.json(store.nameVersion(req.body.revision, req.body.name)),
)
app.get('/api/admin/versions/:id', (req, res) =>
  res.json(editorView(store.version(req.params.id))),
)
app.post('/api/admin/versions/:id/restore', (req, res) =>
  res.json(editorView(store.restoreVersion(req.body.revision, req.params.id))),
)
app.get('/api/admin/model/:id', async (req, res) => {
  if (!/^(initial|[a-f0-9-]{36})$/.test(req.params.id))
    return res.sendStatus(404)
  if (!fs.existsSync(path.join(modelDir(req.params.id), 'source.blend')))
    return res.sendStatus(404)
  res.sendFile(await jobs.studioAsset(req.params.id), {
    dotfiles: 'allow',
  })
})
app.get('/api/admin/model/:id/progress', (req, res) =>
  res.json(jobs.preparation(req.params.id)),
)
// ---- Character library: rigged models and motion files for their skeletons.
// Drafts, saved versions and the published world retain their library references.
const characters = characterLibrary(undefined, {
  layouts: () => {
    const state = store.state
    const revisions = new Set((state.versions ?? []).map((entry) => entry.revision))
    const saved = Array.from(revisions, (revision) =>
      json(versionFile(revision)).layout,
    )
    return [
      state.draft.layout,
      state.published.layout,
      ...(state.previous ? [state.previous.layout] : []),
      ...(state.recovery ? [state.recovery.layout] : []),
      ...saved,
    ]
  },
})
const delivery = localCharacterDelivery(
  path.join(root, 'characters'),
  characters,
)
const jobs = new Jobs(store, (layout, sheet) => delivery.publish(layout, sheet))
async function editorResult(value) {
  const result = await value
  if (result.library)
    return { ...result, library: await delivery.editor(result.library) }
  return delivery.editor(result)
}
const glb = express.raw({ type: 'application/octet-stream', limit: localCharacterByteLimit })
const fileName = (req, fallback) =>
  String(req.query.name || fallback).replace(/\.glb$/i, '')
const glbBody = (req, res) => {
  if (Buffer.isBuffer(req.body)) return true
  res.sendStatus(415)
}
app.get('/api/admin/characters', async (req, res) =>
  res.json(await editorResult(characters.list())),
)
app.post('/api/admin/characters/prepare', async (_req, res) =>
  res.json(await delivery.checkEditor()),
)
app.post('/api/admin/characters/imports', glb, async (req, res) => {
  if (req.is('application/json'))
    return res.json(await editorResult(characters.importFolderFile(req.body?.folderFile, req.query.target)))
  if (glbBody(req, res))
    res.json(await editorResult(characters.importFile(req.body, fileName(req, '캐릭터'), req.query.target)))
})
app.post('/api/admin/characters/models', glb, async (req, res) => {
  if (glbBody(req, res))
    res.json(await editorResult(characters.addModel(req.body, fileName(req, '캐릭터 모델'))))
})
app.post('/api/admin/characters/models/:id/file', glb, async (req, res) => {
  if (glbBody(req, res))
    res.json(await editorResult(characters.replaceModel(req.params.id, req.body, { wardrobe: req.query.update === 'wardrobe' })))
})
app.patch('/api/admin/characters/models/:id', async (req, res) =>
  res.json(await editorResult(characters.updateModel(req.params.id, req.body ?? {}))),
)
app.delete('/api/admin/characters/models/:id', async (req, res) =>
  res.json(await editorResult(characters.removeModel(req.params.id))),
)
app.post('/api/admin/characters/motions', glb, async (req, res) => {
  if (glbBody(req, res))
    res.json(await editorResult(characters.addMotion(req.body, fileName(req, '동작'))))
})
app.delete('/api/admin/characters/motions/:id', async (req, res) =>
  res.json(await editorResult(characters.removeMotion(req.params.id))),
)
app.get('/api/admin/characters/files/:file', (req, res) => {
  const file = characters.file(req.params.file.replace(/\.glb$/, ''))
  if (!file) return res.sendStatus(404)
  res.type('model/gltf-binary').sendFile(file, { dotfiles: 'allow' })
})
app.put('/api/admin/draft', (req, res) =>
  res.json(
    editorView(
      store.edit(req.body.revision, store.state.draft.model, req.body.layout),
    ),
  ),
)
mountBlendZip(app, store)
const webIO = (req, res) => ({
  json: (value) => res.json(value),
  input: () => req.body,
  upload: () => {
    if (!Buffer.isBuffer(req.body))
      throw Object.assign(Error('웹 모델 파일을 선택하세요.'), { status: 415 })
    return req.body
  },
  preview: async (snap, url) => {
    const cast = Object.hasOwn(snap, 'cast')
      ? snap.cast
      : await characters.published(snap.webModel?.sourceId ?? snap.id, snap.layout)
    res.json(await withCast(visitorView(snap, url), snap.layout, cast))
  },
  file: (key, model) =>
    model.baked ? sendWorld(req, res, path.join(buildDir(key), 'world.glb')) : res
      .type('model/gltf-binary')
      .set('X-Content-Type-Options', 'nosniff')
      .sendFile(path.join(buildDir(key), 'world.glb'), { dotfiles: 'allow' }),
})
app.use(
  '/api/' + webPath,
  express.raw({
    type: 'application/octet-stream',
    limit: webUploadLimit,
    inflate: false,
  }),
  (req, res) =>
    store.webRequest(
      req.method,
      webPath + (req.path === '/' ? '' : req.path),
      webIO(req, res),
    ),
)
const photoPath = (id) => path.join(root, 'story-photos', id + '.jpg')
app.use(
  ['/api/admin/stories', '/api/admin/story-photos', '/api/world/story-photos'],
  express.raw({ type: 'image/jpeg', limit: photoLimit, inflate: false }),
  (req, res) => {
    const io = webIO(req, res)
    const route = req.baseUrl.slice('/api/'.length) + (req.path === '/' ? '' : req.path)
    return store.storyRequest(req.method, route, {
      ...io,
      query: req.query,
      jpeg: !!req.is('image/jpeg'),
      preview: (snap) => io.preview(snap, '/api/world/' + snap.asset),
      put: (id, bytes) => writeAtomic(photoPath(id), bytes),
      exists: (id) => fs.statSync(photoPath(id), { throwIfNoEntry: false })?.size > 0,
      file: (id) => {
        if (!fs.existsSync(photoPath(id))) return res.sendStatus(404)
        res.set('X-Content-Type-Options', 'nosniff')
          .sendFile(photoPath(id), { dotfiles: 'allow' })
      },
    })
  },
)
app.get('/api/admin/status', (req, res) => {
  const s = store.state
  res.json({
    published: s.published.id,
    sceneRevision: publicSceneRevision(s),
    webModel: !!s.published.webModel,
    webToken: webStatus(s).token,
    previous: !!s.previous,
    baked: !!cachedLighting(s.draft),
    job: s.job,
  })
})
app.post('/api/admin/publish', async (req, res) => {
  const sheet = await characters.sheet(store.state.draft.layout)
  if (store.state.published.webModel)
    throw conflict('공개 전 미리보기에서 웹 모델 교체를 확인하세요.')
  res.status(202).json({ job: jobs.publish(req.body.revision, sheet) })
})
// This endpoint can build a private asset, but cannot create or approve a publication.
app.post('/api/admin/lighting', async (req, res) => {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  const snapshot = await jobs.previewLighting(
    req.body.revision,
    controller.signal,
  )
  res.json(
    await withCast(
      visitorView(snapshot, '/api/admin/lighting/' + snapshot.asset),
      snapshot.layout,
      snapshot.cast,
    ),
  )
})
app.get('/api/admin/lighting/:asset', (req, res) => {
  if (!/^[a-f0-9]{64}$/.test(req.params.asset)) return res.sendStatus(404)
  if (cachedLighting(store.state.draft) !== req.params.asset)
    return res.sendStatus(404)
  const file = path.join(buildDir(req.params.asset), 'world.glb')
  if (!fs.existsSync(file)) return res.sendStatus(404)
  res.sendFile(file, { dotfiles: 'allow' })
})
app.post('/api/admin/reviews', async (req, res) =>
  res
    .status(202)
    .json({
      job: jobs.prepareReview(
        req.body.revision,
        await characters.sheet(store.state.draft.layout),
      ),
    }),
)
app.get('/api/admin/reviews/:id', async (req, res) => {
  const snapshot = modelOnly(store.state.published, store.reviewedSnapshot(req.params.id))
  res.json(
    await withCast(
      visitorView(snapshot, '/api/admin/reviews/' + req.params.id + '/asset'),
      snapshot.layout,
      snapshot.cast,
    ),
  )
})
app.get('/api/admin/reviews/:id/asset', (req, res) => {
  const snapshot = store.reviewedSnapshot(req.params.id)
  sendWorld(req,res,path.join(buildDir(snapshot.asset), 'world.glb'))
})
app.post('/api/admin/reviews/:id/publish', (req, res) => {
  if (store.state.published.webModel || req.body?.replaceWebModel)
    requireCurrent(store.state, req.body?.replaceWebModel)
  store.approveReview(req.params.id)
  res.json({ ok: true })
})
app.post('/api/admin/restore', (req, res) => {
  const s = store.state
  if (s.published.webModel || s.previous?.webModel)
    return store.webRequest('POST', webPath + '/restore', webIO(req, res))
  if (req.body?.token) requireCurrent(s, req.body.token)
  store.restore()
  res.json({ ok: true })
})
app.get('/api/admin/download/:which', async (req, res) => {
  if (!['draft', 'published'].includes(req.params.which))
    return res.sendStatus(404)
  const snap = store.state[req.params.which]
  if (snap.webModel) {
    if (req.query.source !== '1')
      throw conflict('웹 모델을 교체하기 전의 원본 받기를 선택하세요.')
    snap.id = snap.webModel.sourceId
    delete snap.webModel
  }
  res.download(
    await jobs.download(snap),
    'riragi-' + snap.id.slice(0, 8) + '.blend',
    { dotfiles: 'allow' },
  )
})
app.post(
  '/api/admin/upload',
  express.raw({ type: 'application/octet-stream', limit: '250mb' }),
  async (req, res) => {
    if (!Buffer.isBuffer(req.body)) return res.sendStatus(415)
    res.json(await jobs.upload(req.body))
  },
)
const handoffInput = {
  catalog,
  editor: async (id) => fs.promises.readFile(await jobs.studioAsset(id)),
  library: () => characters.list(),
}
app.post('/api/admin/import', async (req, res) => {
  const { model, choices, inspection } = req.body
  const { draft, published } = store.state
  const result = jobs.compare(model, choices)
  const prepared = await prepareHandoff(draft, result, req.body, handoffInput)
  requireHandoffInspection(prepared, inspection)
  if (store.state.published.id !== published.id)
    throw conflict('공개본이 바뀌었습니다. 가져오기 결과를 다시 확인하세요.')
  const { candidate } = prepared
  res.json(editorView(store.edit(candidate.id, candidate.model, candidate.layout, 'import')))
})
app.get('/api/admin/compare/:id', (req, res) =>
  res.json(jobs.compare(req.params.id)),
)
async function showCandidate(req, res) {
  const result = jobs.compare(req.params.id, req.body?.choices)
  const { draft } = store.state
  if (req.body?.inspect) {
    const prepared = await prepareHandoff(draft, result, req.body, handoffInput)
    return res.json({
      ...editorView(prepared.candidate),
      impact: prepared.impact,
      inspection: prepared.inspection,
    })
  }
  res.json(editorView(handoffCandidate(draft, result, req.body?.spots)))
}
app.route('/api/admin/candidate/:id').get(showCandidate).post(showCandidate)

app.use('/api', (req, res) => res.sendStatus(404))
app.use((err, req, res, next) =>
  res.status(err.status || 400).json({ error: err.message }),
)
if (process.argv.includes('--production')) {
  const dist = path.resolve(process.env.RIRAGI_DIST || 'dist')
  app.use(express.static(dist))
  app.get('/{*path}', (req, res) =>
    res.sendFile(path.join(dist, 'index.html'), { dotfiles: 'allow' }),
  )
} else {
  const { createServer: createVite } = await import('vite')
  const vite = await createVite({
    server: { middlewareMode: true, hmr: { server } },
    appType: 'spa',
  })
  app.use(vite.middlewares)
}
// Only the character bench opens the server to the local network, for phones.
server.listen(
  Number(process.env.PORT || 4173),
  process.env.RIRAGI_HOST || '127.0.0.1',
  () => console.log('리라지 월드 http://127.0.0.1:' + server.address().port),
)
