// Make the world file that the cloud studio edits in again, with this
// checkout's lighting and materials. Drafts, versions and the publication only
// name the model, so none of them change.
//
//   node scripts/refresh-cloud-editor.mjs [model-id] [--execute]
//
// Without a model it takes the one of the current draft. Without --execute it
// writes the release folder only: refresh.sql, and restore.sql to go back.
import fs from 'node:fs'
import path from 'node:path'
import { renderEditor } from '../server/render-editor.mjs'
import { root } from '../server/world-files.mjs'
import {
  BUCKET,
  DATABASE,
  fileStatements,
  quote,
  rows,
  wrangler,
} from './cloud-database.mjs'

const execute = process.argv.includes('--execute')
const model =
  process.argv.slice(2).find((arg) => !arg.startsWith('--')) ??
  rows("SELECT json_extract(data,'$.draft.model') model FROM world")[0].model
if (!/^(initial|[a-f0-9-]{36})$/.test(model)) throw Error('모델 ID 확인 필요')

const name = 'editor/' + model
const stored = (file) =>
  Buffer.concat(
    rows(
      'SELECT content FROM files WHERE name=' + quote(file) + ' ORDER BY part',
    ).map((part) => Buffer.from(part.content, 'base64')),
  )
const before = stored(name)
const [setting] = rows(
  'SELECT value FROM settings WHERE name=' + quote('catalog/' + model),
)
if (!before.length || !setting) throw Error('클라우드에 없는 모델입니다.')

const out = path.join(
  root,
  'releases',
  new Date().toISOString().replace(/[:.]/g, '-') + '-editor',
)
const work = path.join(out, 'work')
fs.mkdirSync(work, { recursive: true })
const source = path.join(out, 'source.blend')
// Files from before R2 stay in D1 until their last version is gone.
const early = stored('source/' + model)
if (early.length) fs.writeFileSync(source, early)
else
  wrangler(
    'r2',
    'object',
    'get',
    BUCKET + '/source/' + model,
    '--file',
    source,
    '--remote',
  )
console.log('편집용 월드 굽기', model)
const output = path.join(out, 'editor.glb')
await renderEditor(
  source,
  work,
  output,
  JSON.parse(setting.value).rooms.map((room) => room.id),
)
fs.rmSync(work, { recursive: true })
const after = fs.readFileSync(output)
const replacement = (bytes) =>
  [
    'DELETE FROM files WHERE name=' + quote(name) + ';',
    ...fileStatements(name, bytes),
  ].join('\n')
fs.writeFileSync(path.join(out, 'refresh.sql'), replacement(after))
fs.writeFileSync(path.join(out, 'restore.sql'), replacement(before))
console.log('준비 완료:', out, before.length, '→', after.length, '바이트')
if (!execute) process.exit(0)

wrangler(
  'd1',
  'execute',
  DATABASE,
  '--remote',
  '--yes',
  '--file',
  path.join(out, 'refresh.sql'),
)
if (!stored(name).equals(after))
  throw Error('올린 파일이 다릅니다. restore.sql로 되돌리세요: ' + out)
console.log('교체했습니다.')
