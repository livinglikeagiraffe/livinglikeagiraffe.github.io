import { Buffer } from 'node:buffer'
import {
  changeDraft,
  requireRevision,
  versionName,
  versionRecord,
} from '../server/draft-versions.mjs'
import { publishedState } from '../server/world-views.mjs'
import { jobAfterEdit } from './review-job.mjs'

export function reject(status, message) {
  throw Object.assign(new Error(message), { status })
}
// Another request was saved between reading the world and writing it. A person
// has to look again; a helper sends the same thing once more.
function rejectConflict() {
  throw Object.assign(
    new Error('다른 변경이 먼저 저장되었습니다. 다시 확인하세요.'),
    { status: 409, retry: true },
  )
}
// How long a helper's permission for one job lasts: while nobody has taken it,
// and once a computer works on it. Slow ones bake for hours and may sleep in
// between, and an editor can cancel or take over a job at any time.
export const waitingDeadline = () => Date.now() + 2 * 3600000
export const workingDeadline = () => Date.now() + 24 * 3600000

export async function world(db) {
  const row = await db
    .prepare('SELECT version,data FROM world WHERE id=1')
    .first()
  if (!row) reject(503, '클라우드 월드를 준비 중입니다.')
  return { version: row.version, state: JSON.parse(row.data) }
}

const metadata = 'id, kind, title, createdAt, revision, model'

export async function listVersions(db) {
  const { results } = await db
    .prepare(
      'SELECT ' +
        metadata +
        ' FROM draft_versions ORDER BY createdAt DESC, rowid DESC',
    )
    .all()
  return results
}

export async function readVersion(db, id) {
  const row = await db
    .prepare('SELECT revision,model,layout FROM draft_versions WHERE id=?')
    .bind(id)
    .first()
  if (!row) reject(404, '버전을 찾을 수 없습니다.')
  return { id: row.revision, model: row.model, layout: JSON.parse(row.layout) }
}

function insertVersion(db, record, layout, expectedVersion = null) {
  return db
    .prepare(
      "INSERT OR IGNORE INTO draft_versions (id,kind,title,createdAt,revision,model,layout) SELECT ?,?,?,?,?,?,? WHERE (SELECT json_extract(data,'$.draft.id') FROM world WHERE id=1)=? AND (? IS NULL OR (SELECT version FROM world WHERE id=1)=?)",
    )
    .bind(
      record.id,
      record.kind,
      record.title,
      record.createdAt,
      record.revision,
      record.model,
      JSON.stringify(layout),
      record.revision,
      expectedVersion,
      expectedVersion,
    )
}

export async function nameVersion(db, { state }, expected, name) {
  requireRevision(state.draft, expected)
  const record = versionRecord(state.draft, 'named', versionName(name))
  // A named save leaves the draft revision and active review untouched.
  await insertVersion(db, record, state.draft.layout).run()
  const saved = await db
    .prepare('SELECT ' + metadata + ' FROM draft_versions WHERE id=?')
    .bind(record.id)
    .first()
  if (!saved)
    reject(409, '다른 변경이 먼저 저장되었습니다. 다시 열어 확인하세요.')
  return saved
}

export async function saveDraft(
  db,
  { state, version },
  expected,
  model,
  layout,
  reason,
) {
  const { next, records } = changeDraft(state, expected, model, layout, reason)
  next.job = jobAfterEdit(state.job, next.draft)
  if (reason === 'import') next.incoming = null
  await commit(
    db,
    version,
    next,
    null,
    null,
    records.map((record) =>
      insertVersion(db, record, state.draft.layout, version),
    ),
  )
  return next.draft
}

const filePartSize = 512 * 1024
const fileBatchParts = 8
const stagePrefix = 'upload-stage/'

function fileRows(db, name, bytes, version, from = 0, to = bytes.length) {
  const rows = []
  for (let offset = from; offset < to; offset += filePartSize)
    rows.push(
      db
        .prepare('INSERT OR IGNORE INTO files SELECT ?,?,? WHERE (SELECT version FROM world WHERE id=1)=?')
        .bind(name, offset / filePartSize, bytes.subarray(offset, offset + filePartSize).toString('base64'), version),
    )
  return rows
}

// Full Blender files outgrow D1. With an R2 binding they live there under the
// same names; the D1 transaction still decides which state references them.
// The binding is deployment configuration, identical for every request.
let bucket = null
// Which file already went there, for a request that has to run again.
const uploaded = new WeakMap()
export function useLargeFiles(binding) {
  bucket = binding ?? null
}
const blobName = /^(source|blend)\//
export const largeFile = (name) => !!bucket && blobName.test(name)
export const largeFileLimit = 96 * 1024 * 1024

// Large files cross D1 in bounded requests under an unservable name. Only the
// final transaction makes their complete bytes and referencing state visible.
export async function commit(db, version, state, file, setting, records = []) {
  if (file && largeFile(file.name)) {
    // Content outlives a failed commit only until the next draft save sweeps it.
    if (uploaded.get(file.bytes) !== file.name) {
      await bucket.put(file.name, file.bytes)
      uploaded.set(file.bytes, file.name)
    }
    return commitWorld(db, version, state, null, setting, records)
  }
  if (file && blobName.test(file.name) && file.bytes.length > 16 * 1024 * 1024)
    reject(413, '이 크기의 Blender 파일을 보관할 저장소가 연결되지 않았습니다.')
  let staged
  try {
    if (file?.bytes.length > 2 * fileBatchParts * filePartSize) {
      staged = stagePrefix + Date.now() + '/' + crypto.randomUUID()
      const expiry = stagePrefix + (Date.now() - 60 * 60 * 1000) + '/'
      await db.prepare('DELETE FROM files WHERE name >= ? AND name < ?').bind(stagePrefix, expiry).run()
      const groupSize = fileBatchParts * filePartSize
      for (let start = 0; start < file.bytes.length; start += groupSize) {
        const rows = fileRows(db, staged, file.bytes, version, start, Math.min(file.bytes.length, start + groupSize))
        const results = await db.batch(rows)
        if (results.some((r) => !r.meta.changes))
          rejectConflict()
      }
    }
    await commitWorld(db, version, state, file, setting, records, staged)
  } finally {
    if (staged) {
      try {
        await db.prepare('DELETE FROM files WHERE name=?').bind(staged).run()
      } catch {
        // A future upload also cleans expired staging rows.
      }
    }
  }
}

async function commitWorld(db, version, state, file, setting, records, staged) {
  const data = JSON.stringify(state)
  if (Buffer.byteLength(data) > 1850000)
    reject(413, '저장할 월드 데이터가 너무 큽니다.')
  const statements = [...records]
  if (staged)
    statements.push(
      db.prepare('INSERT OR IGNORE INTO files SELECT ?,part,content FROM files WHERE name=? AND (SELECT version FROM world WHERE id=1)=?')
        .bind(file.name, staged, version),
    )
  else if (file)
    statements.push(...fileRows(db, file.name, file.bytes, version))
  if (setting)
    statements.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO settings SELECT ?,? WHERE (SELECT version FROM world WHERE id=1)=?',
        )
        .bind(setting.name, setting.value, version),
    )
  statements.push(
    db
      .prepare(
        'UPDATE world SET version=version+1,data=? WHERE id=1 AND version=?',
      )
      .bind(data, version),
  )
  const change = statements.length - 1
  // Retain exactly the current, previous and review assets in this transaction.
  statements.push(
    db.prepare(`DELETE FROM files WHERE name >= 'baked/' AND name < 'baked0'
    AND name NOT IN (
      SELECT 'baked/' || coalesce(json_extract(data,'$.published.asset'),'') FROM world
      UNION SELECT 'baked/' || coalesce(json_extract(data,'$.previous.asset'),'') FROM world
      UNION SELECT 'baked/' || coalesce(json_extract(data,'$.recovery.asset'),'') FROM world
      UNION SELECT 'baked/' || coalesce(json_extract(data,'$.baked.asset'),'') FROM world
      UNION SELECT 'baked/' || coalesce(json_extract(data,'$.job.asset'),'') FROM world
      UNION SELECT 'baked/' || coalesce(json_extract(data,'$.job.reuseAsset'),'') FROM world
    )`),
  )
  // Old draft versions still need their Blender source, catalog and editor mesh.
  for (const prefix of ['source/', 'editor/', 'catalog/']) {
    const table = prefix === 'catalog/' ? 'settings' : 'files'
    statements.push(
      db
        .prepare(
          `DELETE FROM ${table} WHERE name GLOB ?
      AND substr(name,?) NOT IN (
        SELECT coalesce(json_extract(data,'$.draft.model'),'') FROM world UNION
        SELECT coalesce(json_extract(data,'$.published.model'),'') FROM world UNION
        SELECT coalesce(json_extract(data,'$.previous.model'),'') FROM world UNION
        SELECT coalesce(json_extract(data,'$.recovery.model'),'') FROM world UNION
        SELECT coalesce(json_extract(data,'$.incoming.id'),'') FROM world UNION
        SELECT model FROM draft_versions)`,
        )
        .bind(
          prefix + '????????-????-????-????-????????????',
          prefix.length + 1,
        ),
    )
  }
  statements.push(
    db.prepare(`DELETE FROM files WHERE name GLOB 'blend/*' AND name NOT IN (
    SELECT coalesce(json_extract(data,'$.published.blend'),'') FROM world UNION
    SELECT coalesce(json_extract(data,'$.previous.blend'),'') FROM world UNION
    SELECT coalesce(json_extract(data,'$.recovery.blend'),'') FROM world UNION
    SELECT coalesce(json_extract(data,'$.job.blend'),'') FROM world)`),
  )
  const results = await db.batch(statements)
  if (!results[change].meta.changes)
    rejectConflict()
  await sweepLargeFiles(db).catch(() => {})
}

// Names a draft, publication, review or saved version can still reach.
async function referencedLarge(db) {
  const { results } = await db
    .prepare(`SELECT 'source/' || value AS name FROM (
      SELECT json_extract(data,'$.draft.model') AS value FROM world UNION
      SELECT json_extract(data,'$.published.model') FROM world UNION
      SELECT json_extract(data,'$.previous.model') FROM world UNION
      SELECT json_extract(data,'$.recovery.model') FROM world UNION
      SELECT json_extract(data,'$.incoming.id') FROM world UNION
      SELECT model FROM draft_versions)
    UNION SELECT value FROM (
      SELECT json_extract(data,'$.published.blend') AS value FROM world UNION
      SELECT json_extract(data,'$.previous.blend') FROM world UNION
      SELECT json_extract(data,'$.recovery.blend') FROM world UNION
      SELECT json_extract(data,'$.job.blend') FROM world)
    UNION SELECT 'web/' || json_extract(data,'$.published.asset') FROM world
    UNION SELECT 'web/' || json_extract(data,'$.previous.asset') FROM world
    UNION SELECT 'web/' || json_extract(data,'$.recovery.asset') FROM world
    UNION SELECT 'bake-source/' || json_extract(data,'$.published.webModel.author.source') || '.zip' FROM world
    UNION SELECT 'bake-source/' || json_extract(data,'$.previous.webModel.author.source') || '.zip' FROM world
    UNION SELECT 'bake-source/' || json_extract(data,'$.webReview.webModel.author.source') || '.zip' FROM world
    UNION SELECT 'bake-source/' || json_extract(data,'$.bake.source') || '.zip' FROM world
    UNION SELECT 'bake-source/' || json_extract(data,'$.bake.id') || '.zip' FROM world
    UNION SELECT 'web/web-' || json_extract(data,'$.webReview.id') FROM world`)
    .all()
  return new Set(results.map((r) => r.name))
}

export async function sweepLargeFiles(db) {
  if (!bucket) return
  const keep = await referencedLarge(db)
  for (const prefix of ['source/', 'blend/', 'web/web-', 'bake-source/']) {
    let cursor
    do {
      const page = await bucket.list({ prefix, cursor })
      // An upload is written before the commit that references it.
      const stale = page.objects
        .filter((o) => !keep.has(o.key) && Date.now() - o.uploaded > (prefix === 'bake-source/' ? 4 : 1) * 3600000)
        .map((o) => o.key)
      if (stale.length) await bucket.delete(stale)
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
  }
}

export async function asset(db, name, publicAsset = false) {
  if (largeFile(name)) {
    const object = await bucket.get(name)
    // Files stored before R2 remain in D1 until their revision is dropped.
    if (object)
      return new Response(object.body, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(object.size),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      })
  }
  const { results } = await db
    .prepare('SELECT content FROM files WHERE name=? ORDER BY part')
    .bind(name)
    .all()
  if (!results.length) reject(404, '파일이 없습니다.')
  return new Response(
    Buffer.concat(results.map((r) => Buffer.from(r.content, 'base64'))),
    {
      headers: {
        'Content-Type': name.startsWith('source/')
          ? 'application/octet-stream'
          : 'model/gltf-binary',
        'Cache-Control': publicAsset
          ? 'public, max-age=31536000, immutable'
          : 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  )
}

export function reviewed(state, id) {
  const j = state.job
  if (
    j?.id !== id ||
    j.kind !== 'review' ||
    j.revision !== state.draft.id ||
    j.status !== '검토 가능'
  )
    reject(409, '최신 초안의 공개 전 미리보기를 다시 만드세요.')
  return {
    ...state.draft,
    asset: j.asset,
    blend: j.blend,
    ...(j.bakeKey && { bakeKey: j.bakeKey }),
    ...(j.cast && { cast: j.cast }),
  }
}

export function complete(state, assetId) {
  const snapshot = {
    ...state.draft,
    asset: assetId,
    blend: state.job.blend,
    ...(state.job.bakeKey && { bakeKey: state.job.bakeKey }),
    ...(state.job.cast && { cast: state.job.cast }),
  }
  const job = {
    ...state.job,
    token: undefined,
    attempt: undefined,
    asset: assetId,
    status: '검토 가능',
  }
  const next = { ...state, job }
  return job.kind === 'publish' ? publishedState(next, snapshot) : next
}
