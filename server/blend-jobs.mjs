import { randomUUID } from 'node:crypto'
import { mat4 } from 'gl-matrix'
import { webRoomName } from '../shared/web-package.mjs'
import { inspectBakedPackage } from '../shared/baked-package.mjs'
import {
  allowSwitch,
  requireCurrent,
  stageChecked,
} from './web-publication.mjs'

export const sourceLimit = 96 * 1024 * 1024
// One full central record (including both comments) and one local header.
export const tailSize = 46 + 512 + 65535 * 3 + 22
export const headSize = 30 + 512 + 65535
export const conversionFailure =
  '원본을 준비하지 못했습니다. 전체 카메라와 내장된 이미지, 방 이름을 확인한 뒤 다시 올려 주세요.'
export const packingFailure =
  '웹용 모델을 만들지 못했습니다. 해상도와 방 구성을 확인한 뒤 다시 올려 주세요.'
const stale = '이미 종료되었거나 다른 작업이 진행 중입니다. 새로 확인해 주세요.'
function fail(status, message) {
  throw Object.assign(Error(message), { status })
}

// Check both records using bounded ranges before dispatch. CRC and actual
// decompression are checked by the isolated worker before opening the scene.
export function checkArchive(tail, size, head = tail) {
  const bad = () =>
    fail(422, '폴더와 암호 없이 .blend 원본 하나만 담은 ZIP을 올려 주세요.')
  if (size > sourceLimit) fail(413, '원본 ZIP은 96MB까지 올릴 수 있습니다.')
  if (!Number.isSafeInteger(size) || size < 100 || tail.length < 22) bad()
  head = head.subarray(0, headSize)
  tail = tail.subarray(-tailSize)
  let i = tail.length - 22
  while (
    i >= Math.max(0, tail.length - 65557) &&
    (tail.readUInt32LE(i) !== 0x06054b50 ||
      tail.readUInt16LE(i + 20) !== tail.length - i - 22)
  )
    i--
  if (
    i < Math.max(0, tail.length - 65557) ||
    tail.readUInt32LE(i + 4) !== 0 ||
    tail.readUInt32LE(i + 8) !== 0x10001
  )
    bad()
  const d = i - tail.readUInt32LE(i + 12)
  if (
    d < 0 ||
    d + 46 > i ||
    tail.readUInt32LE(i + 16) !== size - tail.length + d ||
    tail.readUInt32LE(d) !== 0x02014b50
  )
    bad()
  const u = (j) => tail.readUInt16LE(d + j),
    n = (j) => tail.readUInt32LE(d + j)
  const name = tail.toString('utf8', d + 46, d + 46 + u(28))
  if (
    d + 46 + u(28) + u(30) + u(32) !== i ||
    u(6) >= 45 ||
    u(8) & ~0x80e ||
    u(28) > 512 ||
    (u(10) === 0 && n(20) !== n(24)) ||
    ![0, 8].includes(u(10)) ||
    u(34) ||
    n(42) ||
    ![0, 8].includes(n(38) >>> 28) ||
    !n(20) ||
    n(20) + 30 + u(28) > tail.readUInt32LE(i + 16) ||
    !n(24) ||
    n(24) > 512 * 1024 ** 2 ||
    !/^[^.].*\.blend$/i.test(name) ||
    /[\x00-\x1f\x7f\\/:%]/.test(name)
  )
    bad()
  if (
    head.length < 30 ||
    head.readUInt32LE(0) !== 0x04034b50 ||
    head.readUInt16LE(4) >= 45 ||
    head.readUInt16LE(6) !== u(8) ||
    head.readUInt16LE(8) !== u(10) ||
    head.readUInt16LE(26) !== u(28) ||
    !head.subarray(30, 30 + u(28)).equals(tail.subarray(d + 46, d + 46 + u(28)))
  )
    bad()
  const extra = head.readUInt16LE(28)
  const descriptor = tail.readUInt32LE(i + 16) - 30 - u(28) - extra - n(20)
  if (
    u(8) & 8
      ? ![12, 16].includes(descriptor)
      : descriptor !== 0 ||
        !head.subarray(14, 26).equals(tail.subarray(d + 16, d + 28))
  )
    bad()
  function fields(buffer, offset, length) {
    const limit = offset + length
    if (limit > buffer.length) bad()
    while (offset < limit) {
      if (offset + 4 > limit || buffer.readUInt16LE(offset) === 1) bad()
      offset += 4 + buffer.readUInt16LE(offset + 2)
      if (offset > limit) bad()
    }
  }
  fields(tail, d + 46 + u(28), u(30))
  fields(head, 30 + u(28), extra)
}

export function startBake(state, token, indexOnly = false) {
  if (
    indexOnly &&
    (!state.published.webModel?.baked || state.published.webModel.author)
  )
    fail(409, '이미 연결했거나 연결할 수 없는 모델입니다.')
  requireCurrent(state, token)
  allowSwitch(state)
  if (state.webReview)
    fail(409, '검토 중인 파일을 먼저 공개하거나 취소해 주세요.')
  return {
    ...state,
    webToken: randomUUID(),
    bake: {
      id: randomUUID(),
      base: state.published.id,
      ...(indexOnly && { indexOnly: true }),
      deadline: Date.now() + 20 * 60000,
      stage: 'queued',
    },
  }
}
export function expectBake(state, id, stage) {
  const job = state.bake
  if (
    !job ||
    job.id !== id ||
    job.stage === 'failed' ||
    (stage && stage !== job.stage) ||
    job.deadline < Date.now() ||
    job.base !== state.published.id ||
    state.webReview
  )
    fail(409, stale)
  return job
}
export function progressBake(state, id, stage) {
  if (!['rendering', 'packing'].includes(stage)) fail(409, stale)
  const job = expectBake(
    state,
    id,
    stage === 'rendering' ? 'queued' : 'rendering',
  )
  const deadline =
    stage === 'rendering' ? Date.now() + 185 * 60000 : job.deadline
  return { ...state, bake: { ...job, stage, deadline } }
}
export function failBake(state, id, error) {
  const job = expectBake(state, id)
  return {
    ...state,
    bake: {
      ...job,
      stage: 'failed',
      error:
        error || (job.stage === 'packing' ? packingFailure : conversionFailure),
    },
  }
}
export function cancelBake(state, id) {
  if (!id || state.bake?.id !== id) fail(409, stale)
  return { ...state, bake: null, webToken: randomUUID() }
}

export function finishBake(state, id, bytes, model) {
  expectBake(state, id, 'packing')
  const { rooms, items, frame, ranges } = inspectBakedPackage(bytes, {
    includeRanges: true,
  })
  const result = stageChecked({ ...state, bake: null }, bytes, model, {
    baked: true,
    tiles: ranges,
    rooms: rooms.map(({ id, position, label }) => ({
      id,
      name: label || webRoomName(id),
      matrix: mat4.fromTranslation([], position),
    })),
    items: Object.fromEntries(items.map((item) => [item.id, item])),
    cameras: {
      '00_World': {
        position: frame.eye,
        forward: frame.forward,
        up: frame.up,
        width: frame.span[0],
        aspect: frame.span[0] / frame.span[1],
      },
    },
  })
  const { source, controls, edits } = state.bake
  if (controls)
    result.next.webReview.webModel.author = {
      source: source ?? id,
      controls,
      edits: edits ?? [],
    }
  else if (source || state.unified)
    fail(422, '원본 편집 정보를 받지 못했습니다.')
  return result
}
