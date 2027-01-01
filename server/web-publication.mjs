import { protectSource } from './blend-author.mjs'
import { randomUUID } from 'node:crypto'
import {
  validateWebPackage,
  WEB_METADATA_LIMIT,
  WEB_MODEL_LIMIT,
} from '../shared/web-package.mjs'
import { webScene } from '../shared/web-scene.mjs'
import { restoredState } from './world-views.mjs'

const headerLimit = WEB_METADATA_LIMIT + 1024
export const webUploadLimit = 4 + headerLimit + WEB_MODEL_LIMIT
export const webPath = 'admin/web-model'
export const webKey = (id) => 'web-' + id

function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

export function webStatus(state) {
  const review = state.webReview
  return {
    ...(state.bake && {
      bake:
        state.bake.deadline < Date.now() && state.bake.stage !== 'failed'
          ? {
              id: state.bake.id,
              stage: 'failed',
              error: '준비 시간이 지났습니다. 다시 올려 주세요.',
            }
          : {
              id: state.bake.id,
              stage: state.bake.stage,
              ...(state.bake.source && { editing: true }),
              ...(state.bake.indexOnly && { linking: true }),
              error: state.bake.error,
            },
    }),
    token: state.webToken ?? state.published.id,
    published: !!state.published.webModel,
    previous: !!state.previous,
    ...(state.unified && { unified: true }),
    ...(state.recovery &&
      ![state.previous?.id, state.published.id].includes(state.recovery.id) && {
        recovery: true,
      }),
    review: review ? { id: review.id, ...review.report } : null,
  }
}

export function requireCurrent(state, token) {
  if (!token || webStatus(state).token !== token)
    fail(
      409,
      '다른 창에서 작업이 바뀌었습니다. 창을 닫고 다시 열어 확인하세요.',
    )
}

export function allowSwitch({ job, bake }) {
  if (bake)
    fail(409, '원본을 준비하고 있습니다. 작업을 먼저 취소하거나 완료해 주세요.')
  if (
    job &&
    ['대기', '베이크', '최적화'].includes(job.status) &&
    (!job.deadline || job.deadline > Date.now())
  )
    fail(409, '원본 발행 작업이 진행 중입니다. 끝난 뒤 다시 시도하세요.')
}

// Keep the exact source layout for handoff and repeated replacements. Store
// only the visitor differences so large stories are not copied into the review.
function stage(state, bytes, model) {
  if (bytes.length < 4) fail(422, '파일을 다시 선택하세요.')
  const length = bytes.readUInt32LE(0)
  if (!length || length > headerLimit || 4 + length >= bytes.length)
    fail(422, '모델 정보가 손상되었습니다. 파일을 다시 선택하세요.')
  let input
  try {
    input = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        bytes.subarray(4, 4 + length),
      ),
    )
  } catch {
    fail(422, '모델 정보를 읽지 못했습니다. 파일을 다시 선택하세요.')
  }
  requireCurrent(state, input?.token)
  if (state.bake) allowSwitch(state)
  if (state.webReview)
    fail(
      409,
      '이미 검토 중인 파일이 있습니다. 미리보기를 확인하거나 교체를 취소하세요.',
    )
  const data = bytes.subarray(4 + length)
  if (data.length > WEB_MODEL_LIMIT) fail(413, '모델이 너무 큽니다.')
  const checked = validateWebPackage(input.metadata, data)
  return stageChecked(state, data, model, checked)
}

export function stageChecked(state, data, model, checked) {
  const base = state.published
  const { layout, view, rooms, report } = webScene(
    { layout: base.layout, rooms: model.rooms },
    checked,
    model,
    base.webModel?.rooms,
  )
  const patch = Object.fromEntries(
    Object.entries(layout).filter(
      ([key, value]) =>
        JSON.stringify(value) !== JSON.stringify(base.layout[key]),
    ),
  )
  const id = randomUUID()
  const webModel = {
    ...(checked.baked && { baked: true, tiles: checked.tiles }),
    addedRooms: rooms
      .filter(
        ({ id }) =>
          !model.rooms.some(
            (r) =>
              r.id === id ||
              (r.id === 'vintage' &&
                id === 'shop' &&
                !rooms.some((room) => room.id === 'vintage')),
          ),
      )
      .map((r) => r.id),
    rooms,
    view,
    patch,
    size: data.length,
    sourceId: base.webModel?.sourceId ?? base.id,
  }
  const webReview = { id, report, webModel }
  return {
    next: { ...state, webToken: randomUUID(), webReview },
    upload: { key: webKey(id), data },
  }
}

function reviewed(state, id) {
  if (!id || state.webReview?.id !== id)
    fail(409, '검토할 모델이 바뀌었습니다. 창을 닫고 다시 확인하세요.')
  const { webModel } = state.webReview
  const { model, layout, blend, cast } = state.published
  return {
    id,
    model,
    layout,
    asset: webKey(id),
    webModel,
    ...(blend && { blend }),
    ...(cast !== undefined && { cast }),
  }
}

function requireAvailable(ok) {
  if (!ok)
    fail(
      409,
      '모델이나 캐릭터 파일을 찾지 못했습니다. 현재 공개본은 그대로입니다. 파일을 확인하고 다시 시도하세요.',
    )
}

// Both servers call this only behind the studio session and origin checks.
// The caller commits next atomically with a compare against the state it read.
export async function webRequest(state, method, route, io) {
  try {
    return await handle(state, method, route, io)
  } catch (error) {
    if (error.status || /^D1_/.test(error.message)) throw error
    // Disk errors include the host's file paths. Keep them out of the UI.
    fail(
      503,
      '웹 모델을 읽거나 저장하지 못했습니다. 최신 상태를 확인하고 다시 시도하세요. 계속되면 사이트 담당자에게 알려 주세요.',
    )
  }
}

async function handle(state, method, route, io) {
  if (route === webPath) {
    if (method === 'GET') return io.json(webStatus(state))
    if (method === 'POST') {
      const { next, upload } = stage(
        state,
        await io.upload(),
        await io.catalog(state.published.model),
      )
      await io.save(next, upload)
      return io.json(webStatus(next))
    }
  }
  if (route === webPath + '/recovery' && method === 'POST') {
    requireCurrent(state, (await io.input())?.token)
    allowSwitch(state)
    if (!webStatus(state).recovery || state.webReview)
      fail(409, '복원 대상을 다시 확인하세요.')
    requireAvailable(await io.available(state.recovery))
    const next = restoredState({ ...state, previous: state.recovery })
    await io.save(next)
    return io.json(webStatus(next))
  }
  if (route === webPath + '/restore' && method === 'POST') {
    requireCurrent(state, (await io.input())?.token)
    allowSwitch(state)
    if (!state.previous) fail(409, '직전 공개본이 없습니다.')
    requireAvailable(await io.available(state.previous))
    const next = restoredState(state)
    await io.save(next)
    return io.json(webStatus(next))
  }
  const match =
    /^admin\/web-model\/([a-f0-9-]{36})(?:\/(asset|publish))?$/.exec(route)
  if (!match) fail(404, '요청을 찾을 수 없습니다.')
  const [, id, action] = match
  const snap = reviewed(state, id)
  if (method === 'GET' && !action)
    return io.preview(snap, '/api/' + webPath + '/' + id + '/asset')
  if (method === 'GET' && action === 'asset')
    return io.file(snap.asset, snap.webModel)
  let next
  if (method === 'DELETE' && !action) {
    next = { ...state, webReview: null, webToken: randomUUID() }
  } else if (method === 'POST' && action === 'publish') {
    const input = await io.input()
    if (state.webReview.storyGuard) requireCurrent(state, input?.token)
    if (input?.confirmed !== true)
      fail(422, '두 화면과 방 연결을 확인해 주세요.')
    allowSwitch(state)
    requireAvailable(await io.available(snap))
    next = {
      ...state,
      ...(snap.webModel.author && protectSource(state)),
      previous: state.published,
      published: snap,
      webReview: null,
      webToken: randomUUID(),
      job: null,
    }
  } else fail(404, '요청을 찾을 수 없습니다.')
  await io.save(next)
  return io.json(webStatus(next))
}
