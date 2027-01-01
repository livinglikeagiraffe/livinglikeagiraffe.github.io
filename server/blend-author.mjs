import { randomUUID } from 'node:crypto'
import {
  checkBakedScene,
  inspectBakedPackage,
} from '../shared/baked-package.mjs'

function check(ok, message = '원본의 가구와 조명, 수정 범위를 확인하세요.') {
  if (!ok) throw Object.assign(Error(message), { status: 422 })
}

export function sourceEditor({
  published,
  sourceDraft,
  recovery,
  webToken,
  bake,
  webReview,
}) {
  const model = published.webModel
  const author = model?.author
  const retry = author && sourceDraft?.base === published.id
  return {
    id: published.id,
    token: webToken ?? published.id,
    busy: !!(bake || webReview),
    rooms: model?.rooms.map(({ id, label }) => ({ id, label })) ?? [],
    linked: !!author,
    protectedLegacy: !!recovery,
    canLink: !!model?.baked && !author,
    controls: author?.controls ?? [],
    edits: retry ? sourceDraft.edits : (author?.edits ?? []),
    saved: author?.edits ?? [],
    retry: !!retry,
  }
}

export function editJob(next, edits) {
  const author = next.published.webModel?.author
  check(author && Array.isArray(edits) && edits.length <= 1024)
  const controls = new Map(author.controls.map((c) => [c.key, c.kind]))
  const seen = new Set()
  const clean = []
  for (const edit of edits) {
    const key = edit?.key
    check(controls.has(key) && !seen.has(key))
    seen.add(key)
    const fields = { x: 1200, y: 1200, z: 600, angle: 360 }
    if (controls.get(key) === 'light') fields.power = 500
    const row = { key }
    for (const [k, n] of Object.entries(edit)) {
      if (k === 'key') continue
      check(
        Object.hasOwn(fields, k) &&
          Number.isInteger(n) &&
          Math.abs(n) <= fields[k] &&
          (k !== 'power' || n >= 0),
      )
      if (n !== (k === 'power' ? 100 : 0)) row[k] = n
    }
    if (Object.keys(row).length > 1) clean.push(row)
  }
  next.sourceDraft = { base: next.published.id, edits: clean }
  next.bake.source = author.source
  next.bake.edits = clean
  return next
}

function controlsOf({ controls, rooms, items, frame }) {
  checkBakedScene(rooms, items, frame)
  check(Array.isArray(controls) && controls.length <= 1536)
  const names = new Set()
  const targets = new Map(items.map((i) => [i.id, i.room]))
  const rows = controls.map(({ key, label, kind, room }) => {
    check(
      typeof key === 'string' &&
        !names.has(key) &&
        typeof label === 'string' &&
        label.trim() &&
        label.length <= 200 &&
        !/[\u0000-\u001f\u007f]/.test(label),
    )
    names.add(key)
    if (kind === 'item') {
      check(targets.has(key) && targets.get(key) === room)
      targets.delete(key)
    } else
      check(
        kind === 'light' &&
          /^light:[a-f0-9]{24}$/.test(key) &&
          (room === null || rooms.some((r) => r.id === room)),
      )
    return { key, label, kind, room }
  })
  check(!targets.size)
  return rows
}

export function protectSource(state) {
  const legacy = [state.published, state.previous].find((s) => s && !s.webModel)
  return {
    unified: true,
    recovery: state.recovery ?? legacy ?? null,
    sourceDraft: null,
  }
}

// A retained ZIP belongs to a source revision, never to a disposable rebake.
export function acceptControls(next, info, currentBytes) {
  const job = next.bake
  const controls = controlsOf(info)
  if (job.source) {
    const original = next.published.webModel?.author
    check(
      original?.source === job.source &&
        JSON.stringify(controls) === JSON.stringify(original.controls),
    )
  }
  if (!job.indexOnly) {
    job.controls = controls
    return next
  }
  const live = inspectBakedPackage(currentBytes)
  const near = (a, b) =>
    a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 0.001)
  const same = (a, b) => {
    const ids = new Map(b.map((r) => [r.id, r]))
    return (
      a.length === b.length &&
      a.every((r) => {
        const other = ids.get(r.id)
        return (
          other && other.room === r.room && near(r.position, other.position)
        )
      })
    )
  }
  check(
    next.published.webModel?.baked &&
      !next.published.webModel.author &&
      same(live.rooms, info.rooms) &&
      same(live.items, info.items) &&
      Object.entries(live.frame).every(([k, v]) =>
        Array.isArray(v) ? near(v, info.frame[k]) : v === info.frame[k],
      ),
    '공개 중인 모델과 방·가구·카메라가 다릅니다. 공개할 때 쓴 원본 ZIP을 선택하세요.',
  )
  const author = { source: job.id, controls, edits: [] }
  const published = {
    ...next.published,
    webModel: { ...next.published.webModel, author },
  }
  return {
    ...next,
    ...protectSource(next),
    published,
    bake: null,
    webToken: randomUUID(),
  }
}
