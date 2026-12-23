import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fakeBlender } from './fake-blender.mjs'

async function until(check, message) {
  for (let n = 0; n < 200; n++) {
    if (check()) return
    await wait(50)
  }
  assert.fail(message)
}

test(
  '로컬 서버는 쓸모없어진 굽기만 멈추고 새 작업과 만들어 둔 조명을 지킨다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const runtime = await fakeBlender(
      t,
      'echo $$ > "$3/started"\nexec sleep 30\n',
    )
    process.env.RIRAGI_DATA = path.join(runtime.root, 'data')
    const { put, modelDir, buildDir } = await runtime.load(
      'server/world-files.mjs',
    )
    const { assetKey } = await runtime.load('server/visitor-asset.mjs')
    const { WorldStore } = await runtime.load('server/store.mjs')
    const { Jobs } = await runtime.load('server/jobs.mjs')
    const lamp = {
      id: 'lamp',
      label: '등',
      room: 'room',
      position: [0, 1, 0],
      color: '#ffffff',
      energy: 1,
    }
    const layout = (energy, title = '글') => ({
      items: [],
      spots: [],
      lights: [{ ...lamp, energy }],
      pages: [{ id: 'page', title, summary: '', body: '', url: '' }],
    })
    put(path.join(modelDir('initial'), 'catalog.json'), {
      rooms: [{ id: 'room', label: '방' }],
      items: [],
    })
    fs.writeFileSync(path.join(modelDir('initial'), 'source.blend'), '')
    const old = { id: 'old', model: 'initial', layout: layout(9) }
    const draft = { id: 'draft', model: 'initial', layout: layout(1) }
    put(path.join(process.env.RIRAGI_DATA, 'state.json'), {
      draft,
      published: { ...old, asset: 'a' },
      previous: { ...old, id: 'older', asset: 'b' },
      job: null,
    })
    const store = new WorldStore()
    const jobs = new Jobs(store)
    const baking = buildDir(assetKey(draft))
    const work = () =>
      fs.existsSync(baking)
        ? fs.readdirSync(baking).filter((name) => name.startsWith('work-'))
        : []
    const started = () =>
      work().some((dir) => fs.existsSync(path.join(baking, dir, 'started')))
    const edit = (...args) =>
      store.edit(store.state.draft.id, 'initial', layout(...args))

    const first = jobs.prepareReview('draft')
    await until(started, '굽기를 시작하지 않음')
    // The public scene and the draft are different things.
    store.restore()
    assert.equal(store.state.published.id, 'older')
    assert.equal(store.state.job?.id, first)
    assert.equal(store.state.job.status, '베이크')

    // The new text needs the same light, so what is baked by now is worth keeping.
    const pid = Number(
      fs.readFileSync(path.join(baking, work()[0], 'started'), 'utf8'),
    )
    edit(1, '고친 글')
    assert.equal(store.state.job, null)
    await wait(200)
    assert.doesNotThrow(() => process.kill(pid, 0))

    // Another light: nobody will ever look at this bake.
    const next = edit(2)
    const ready = path.join(buildDir(assetKey(next)), 'world.glb')
    fs.mkdirSync(path.dirname(ready), { recursive: true })
    fs.writeFileSync(ready, 'ready')
    const second = jobs.prepareReview(next.id)
    await until(
      () => store.state.job.status === '검토 가능',
      '새 작업이 옛 굽기를 기다림',
    )
    assert.equal(store.state.job.id, second)
    assert.equal(store.state.job.error, undefined)
    assert.throws(() => process.kill(pid, 0))
    assert.deepEqual(fs.readdirSync(baking), [])
    assert.equal(fs.readFileSync(ready, 'utf8'), 'ready')

    // A finished publication says nothing about the scene that is public now.
    store.approveReview(second)
    store.restore()
    assert.equal(store.state.job, null)
  },
)

test(
  '로컬 서버는 편집용 월드를 만드는 동안 얼마나 됐는지 알리고, 끝나면 잊는다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const runtime = await fakeBlender(
      t,
      `printf 042 > "$3/bake.percent"
while [ ! -f "$3/go" ]; do sleep 0.1; done
echo made > "$3/raw.glb"
`,
    )
    process.env.RIRAGI_DATA = path.join(runtime.root, 'data')
    const { put, modelDir } = await runtime.load('server/world-files.mjs')
    const { Jobs } = await runtime.load('server/jobs.mjs')
    const dir = modelDir('initial')
    put(path.join(dir, 'catalog.json'), { rooms: [], items: [] })
    fs.writeFileSync(path.join(dir, 'source.blend'), '')
    const jobs = new Jobs({})
    assert.equal(jobs.preparation('initial'), null)

    const made = jobs.studioAsset('initial')
    await until(
      () => jobs.preparation('initial')?.bakePercent === 42,
      '진행률을 알리지 않음',
    )
    assert.equal(jobs.preparation('initial').stage, '편집용 월드 준비')
    const work = fs.readdirSync(dir).find((name) => /^studio-\w+$/.test(name))
    fs.writeFileSync(path.join(dir, work, 'go'), '')
    assert.equal(fs.readFileSync(await made, 'utf8'), 'made\n')
    assert.equal(jobs.preparation('initial'), null)
  },
)
