// Switch the cloud studio to a world model prepared locally with
// scripts/import-world.mjs. The previous publication stays restorable and the
// previous draft is kept as a named version. Characters start empty.
//
//   node scripts/release-world-cloud.mjs <model-id> [--execute]
//
// Without --execute it writes the release folder only. With it, the remote D1
// is exported first, Blender files go to R2 and one guarded SQL transaction
// swaps the world. Requires an R2 bucket bound to the Pages project as FILES.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { catalog, modelDir, buildDir, root } from '../server/world-files.mjs'
import { studioFile, buildStudioAsset } from '../server/studio-asset.mjs'
import { buildVisitorAsset } from '../server/visitor-asset.mjs'
import { exportHandoff } from '../server/blend-handoff.mjs'
import { validate } from '../server/layout.mjs'
import { versionRecord } from '../server/draft-versions.mjs'

const BUCKET = 'giraffe-files'
const DATABASE = 'giraffe-studio'
const [model] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
const execute = process.argv.includes('--execute')
if (!model || !fs.existsSync(path.join(modelDir(model), 'source.blend')))
  throw Error(
    '사용법: node scripts/release-world-cloud.mjs <모델 ID> [--execute]',
  )

const wrangler = (...args) =>
  execFileSync('npx', ['--yes', 'wrangler@4.167.0', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const quote = (value) => "'" + String(value).replaceAll("'", "''") + "'"

const out = path.join(
  root,
  'releases',
  new Date().toISOString().replace(/[:.]/g, '-'),
)
fs.mkdirSync(out, { recursive: true })
const [{ results }] = JSON.parse(
  wrangler(
    'd1',
    'execute',
    DATABASE,
    '--remote',
    '--json',
    '--command',
    'SELECT version,data FROM world WHERE id=1',
  ),
)
const { version, data } = results[0]
const remote = JSON.parse(data)
if (remote.job?.token && remote.job.deadline > Date.now())
  throw Error('운영 스튜디오에서 진행 중인 작업이 끝난 뒤 다시 실행하세요.')

const model_catalog = catalog(model)
const layout = validate(
  {
    ...(remote.draft.layout.defaults && {
      defaults: remote.draft.layout.defaults,
    }),
    items: model_catalog.items,
    spots: [],
    pages: remote.draft.layout.pages ?? [],
    characters: [],
  },
  model_catalog,
)
const draft = { id: randomUUID(), model, layout }
console.log('관람 모델과 Blender 파일 준비')
const editor = fs.readFileSync(await buildStudioAsset(model))
const visitor = fs.readFileSync(
  path.join(buildDir(await buildVisitorAsset(draft)), 'world.glb'),
)
const blendFile = await exportHandoff(
  draft,
  path.join(modelDir(model), 'source.blend'),
  path.join(out, 'blend'),
)
const blend = 'blend/' + sha(fs.readFileSync(blendFile))
const published = { ...draft, asset: sha(visitor), blend }
const record = versionRecord(remote.draft, 'named', '새 월드 전환 전 초안')
const next = {
  ...remote,
  draft,
  published,
  previous: remote.published,
  job: null,
  incoming: null,
}

const sql = []
const line = (s) => sql.push(s + ';')
function file(name, bytes) {
  for (let start = 0, part = 0; start < bytes.length; start += 48000, part++)
    line(
      'INSERT OR IGNORE INTO files VALUES (' +
        [name, part, bytes.subarray(start, start + 48000).toString('base64')]
          .map(quote)
          .join(',') +
        ')',
    )
}
file('editor/' + model, editor)
file('baked/' + published.asset, visitor)
line(
  'INSERT OR REPLACE INTO settings VALUES (' +
    quote('catalog/' + model) +
    ',' +
    quote(JSON.stringify(model_catalog)) +
    ')',
)
line(
  'INSERT OR IGNORE INTO draft_versions (id,kind,title,createdAt,revision,model,layout) VALUES (' +
    [
      record.id,
      record.kind,
      record.title,
      record.createdAt,
      record.revision,
      record.model,
      JSON.stringify(remote.draft.layout),
    ]
      .map(quote)
      .join(',') +
    ')',
)
// A concurrent edit fails the whole transaction through world.data NOT NULL.
line(
  'UPDATE world SET data=CASE WHEN version=' +
    version +
    ' THEN ' +
    quote(JSON.stringify(next)) +
    ' ELSE NULL END, version=version+1 WHERE id=1',
)
fs.writeFileSync(path.join(out, 'release.sql'), sql.join('\n'))
fs.writeFileSync(
  path.join(out, 'next.json'),
  JSON.stringify({ version, draft: draft.id, model, published }, null, 2),
)
console.log('준비 완료:', out)
if (!execute) process.exit(0)

console.log('운영 D1 백업')
wrangler(
  'd1',
  'export',
  DATABASE,
  '--remote',
  '--output',
  path.join(out, 'before.sql'),
)
console.log('Blender 파일을 R2에 올리기')
const r2 = (key, file) =>
  wrangler(
    'r2',
    'object',
    'put',
    BUCKET + '/' + key,
    '--file',
    file,
    '--remote',
  )
r2('source/' + model, path.join(modelDir(model), 'source.blend'))
r2(blend, blendFile)
console.log('운영 월드 교체')
wrangler(
  'd1',
  'execute',
  DATABASE,
  '--remote',
  '--yes',
  '--file',
  path.join(out, 'release.sql'),
)
console.log(
  '교체했습니다. 직전 공개본:',
  remote.published.id,
  '→ 새 공개본:',
  draft.id,
)
