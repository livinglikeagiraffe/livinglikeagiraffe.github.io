import { asset, commit, largeFile, largeFileLimit, reject, saveDraft, waitingDeadline } from './state.mjs'
import {
  compareHandoff,
  handoffCandidate,
} from '../server/compare-handoff.mjs'
import { prepareHandoff, requireHandoffInspection } from '../server/prepare-handoff.mjs'
import { characterListing } from './characters.mjs'
import { editorView } from '../server/world-views.mjs'
import { validateResult } from './glb.mjs'
import { studioLights } from '../server/layout.mjs'
import { lightLimit } from '../shared/studio-lights.mjs'

export function checkBlend(bytes) {
  // Blender writes plain, gzip, or Zstandard-compressed project files.
  if (
    bytes.length < 12 ||
    !(
      bytes.subarray(0, 7).toString() === 'BLENDER' ||
      bytes.readUInt16BE(0) === 0x1f8b ||
      bytes.readUInt32LE(0) === 0xfd2fb528
    )
  )
    reject(422, 'Blender에서 저장한 .blend 파일을 선택하세요.')
}

export function availableImport(state) {
  const incoming = state.incoming
  if (!incoming || incoming.publication !== state.published.id) return null
  return incoming
}

export async function uploadedScene(db, current, req, route, io) {
  const { state, version } = current
  const { draft, published } = state
  const { json, body, input, limit, secret, catalog } = io
  const incoming = availableImport(state)
  if (route === 'admin/download/published' && req.method === 'GET') {
    if (
      published.webModel &&
      new URL(req.url).searchParams.get('source') !== '1'
    )
      reject(409, '웹 모델을 교체하기 전의 원본 받기를 선택하세요.')
    const sourceId = published.webModel?.sourceId ?? published.id
    const response = await asset(
      db,
      published.blend || 'legacy/' + sourceId,
    )
    response.headers.set('Content-Type', 'application/octet-stream')
    response.headers.set(
      'Content-Disposition',
      'attachment; filename="giraffe-' + sourceId.slice(0, 8) + '.blend"',
    )
    return response
  }
  if (route === 'admin/upload' && req.method === 'POST') {
    const bytes = await body(req, largeFile('source/') ? largeFileLimit : limit)
    checkBlend(bytes)
    const id = crypto.randomUUID()
    const next = {
      id,
      publication: published.id,
      status: '대기',
      kind: 'inspect',
      token: secret(),
      deadline: waitingDeadline(),
    }
    await commit(
      db,
      version,
      { ...state, incoming: next },
      { name: 'source/' + id, bytes },
    )
    return json({ id }, 202)
  }
  if (route === 'admin/upload-status' && req.method === 'GET') {
    if (!incoming) return json(null)
    const active = incoming.token && incoming.deadline > Date.now()
    const expired = incoming.token && !active
    return json({
      id: incoming.id,
      status: expired ? '실패' : incoming.status,
      error: expired
        ? '작업 시간이 만료되었습니다. 파일을 다시 올리세요.'
        : incoming.error,
      helper: active
        ? new URL(req.url).origin +
          '/api/helper/' +
          incoming.id +
          '#' +
          incoming.token
        : null,
    })
  }
  const match = /^admin\/(compare|candidate|model)\/([a-f0-9-]+)$/.exec(route)
  if (
    !incoming ||
    incoming.status !== '검토 가능' ||
    (!match && route !== 'admin/import') ||
    (match && match[2] !== incoming.id)
  )
    reject(
      409,
      '검토할 파일이 바뀌었습니다. 현재 공개본을 기준으로 다시 올리세요.',
    )
  const fileModel = await catalog(db, incoming.id)
  if (match?.[1] === 'model' && req.method === 'GET')
    return asset(db, 'editor/' + incoming.id)
  const values = req.method === 'POST' ? await input(req) : {}
  const differentSource = draft.model !== published.model
  // Meshes in independently revised Blender files cannot be merged by the layout contract.
  // Keep the current web pages and links, and require an explicit choice of the new geometry.
  const result = differentSource
    ? {
        model: incoming.id,
        revision: draft.id,
        publication: published.id,
        rooms: fileModel.rooms,
        items: fileModel.items,
        lights: fileModel.webLights ?? [],
        sourceLights: [],
        sourceCatalog: fileModel.sourceLights,
        conflicts:
          values.choices?.['blender-source'] === 'file'
            ? []
            : [{ key: 'blender-source', replaceModel: true }],
      }
    : compareHandoff(
        incoming.id,
        fileModel,
        published,
        await catalog(db, published.model),
        draft,
        published,
        values.choices,
      )
  if (match?.[1] === 'compare' && req.method === 'GET') return json(result)
  const preview = match?.[1] === 'candidate'
  if (preview && !values.inspect)
    return json(editorView(handoffCandidate(draft, result, values.spots), fileModel))
  if (!preview && (route !== 'admin/import' || req.method !== 'POST'))
    reject(404, '요청을 찾을 수 없습니다.')
  const prepared = await prepareHandoff(draft, result, values, {
    catalog: (id) => id === incoming.id ? fileModel : catalog(db, id),
    editor: async (id) => Buffer.from(await (await asset(db, 'editor/' + id)).arrayBuffer()),
    library: (layout) => characterListing(db, layout),
  })
  const { candidate, inspection, impact } = prepared
  if (preview) return json({ ...editorView(candidate, fileModel), inspection, impact })
  requireHandoffInspection(prepared, values.inspection)
  const next = await saveDraft(db, current, candidate.id, candidate.model, candidate.layout, 'import')
  return json({ ...editorView(next, fileModel), publishing: 'helper' })
}

// Blender lets an artist go beyond what the studio can edit and compare.
function requireStudioLights(lights) {
  const [issue] = studioLights.safeParse(lights).error?.issues ?? []
  if (!issue) return
  if (lights.length > lightLimit)
    reject(422, `웹 조명은 ${lightLimit}개까지 쓸 수 있습니다. 파일에는 ${lights.length}개가 있습니다.`)
  const light = lights[issue.path[0]]
  const name = light?.label ?? light?.id ?? '웹 조명'
  reject(
    422,
    issue.path[1] === 'energy'
      ? `‘${name}’ 조명의 세기를 0~10000W로 맞춰 다시 올리세요.`
      : `‘${name}’ 조명에 스튜디오가 쓸 수 없는 값이 있습니다(${issue.path.slice(1).join('.')}). Blender에서 고쳐 다시 올리세요.`,
  )
}

export async function inspectResult(db, current, req, io) {
  const { state, version } = current
  const incoming = availableImport(state)
  const bytes = await io.body(req, io.limit + 650000)
  // One message ties the catalog to the exact editor GLB. Both become visible together.
  if (bytes.length < 4) reject(422, '검토 결과가 비어 있습니다.')
  const length = bytes.readUInt32BE(0)
  if (length > 650000 || length + 4 >= bytes.length)
    reject(422, '검토 결과가 올바르지 않습니다.')
  const model = JSON.parse(bytes.toString('utf8', 4, 4 + length))
  if (
    model.handoff !== (state.published.webModel?.sourceId ?? state.published.id)
  )
    reject(
      409,
      '현재 공개본에서 받은 .blend를 선택하세요. 공개본이 바뀌었다면 다시 내려받으세요.',
    )
  if (
    !model.rooms?.length ||
    !Array.isArray(model.items) ||
    !Array.isArray(model.sourceLights) ||
    !model.options
  )
    reject(422, '파일의 방과 가구 정보를 확인하세요.')
  requireStudioLights(model.webLights ?? [])
  const glb = bytes.subarray(4 + length)
  if (glb.length > io.limit) reject(413, '검토용 모델이 16 MiB를 넘었습니다.')
  validateResult(glb, model.rooms, model.items)
  await commit(
    db,
    version,
    {
      ...state,
      incoming: {
        ...incoming,
        status: '검토 가능',
        token: undefined,
        attempt: undefined,
      },
    },
    { name: 'editor/' + incoming.id, bytes: glb },
    { name: 'catalog/' + incoming.id, value: JSON.stringify(model) },
  )
  return io.json({ ok: true })
}
