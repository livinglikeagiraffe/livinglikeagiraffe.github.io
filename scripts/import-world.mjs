// Replace the local draft's world with a new artist file. The previous draft
// stays in version history; characters start empty and furniture follows the artist file.
//
//   node scripts/import-world.mjs <artist.blend> [rooms.json] [--publish]
//   node scripts/import-world.mjs --publish
//
// rooms.json may name each room collection's id and label and list collections
// to leave out: {"rooms": {"Shop": {"id": "vintage", "label": "빈티지 숍"}},
// "remove": ["03_Giraffe_Worker"]}. --publish bakes and publishes the draft
// (the visitor scene, without characters). Stop the local server first: it
// keeps the world state in memory.
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { blender } from '../server/blender.mjs'
import { buildStudioAsset } from '../server/studio-asset.mjs'
import { modelDir, catalog } from '../server/world-files.mjs'
import { WorldStore } from '../server/store.mjs'
import { Jobs } from '../server/jobs.mjs'

const args = process.argv.slice(2)
const publish = args.includes('--publish')
const [artist, request] = args.filter((a) => a !== '--publish')
if (artist && !fs.existsSync(artist))
  throw Error(
    '사용법: node scripts/import-world.mjs <원본.blend> [방.json] [--publish]',
  )

const store = new WorldStore()
if (artist) await importWorld()
if (publish) await publishDraft()

async function publishDraft() {
  const { draft } = store.state
  if (draft.layout.characters?.length)
    throw Error('캐릭터가 있는 초안은 스튜디오에서 발행하세요.')
  console.log('조명 굽기와 발행')
  new Jobs(store).publish(draft.id)
  while (!['공개 완료', '실패'].includes(store.state.job?.status))
    await new Promise((resolve) => setTimeout(resolve, 1000))
  if (store.state.job.status === '실패') throw Error(store.state.job.error)
  console.log('공개했습니다:', store.state.published.id)
}

async function importWorld() {
  const { draft } = store.state
  const model = randomUUID()
  const dir = modelDir(model)
  fs.mkdirSync(path.dirname(dir), { recursive: true })
  const work = fs.mkdtempSync(dir + '-import-')
  try {
    console.log('원본 확인과 방 인식')
    // The sandboxed worker reads only its source and output folder.
    const options = request && path.join(work, 'import.json')
    if (options) fs.copyFileSync(request, options)
    await blender('import', artist, work, options)
    if (options) fs.rmSync(options)
    fs.renameSync(work, dir)
  } catch (error) {
    fs.rmSync(work, { recursive: true, force: true })
    throw error
  }
  console.log('편집용 장면 만들기')
  await buildStudioAsset(model)
  store.nameVersion(draft.id, '새 월드 전환 전 초안')
  const next = store.edit(
    draft.id,
    model,
    {
      ...(draft.layout.defaults && { defaults: draft.layout.defaults }),
      items: catalog(model).items,
      spots: [],
      pages: draft.layout.pages ?? [],
      characters: [],
    },
    'import',
  )
  console.log('초안을 새 월드로 바꿨습니다:', next.id, '모델', model)
}
