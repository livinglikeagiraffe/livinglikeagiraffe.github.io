import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtemp, rm, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import express from 'express'
import { archive } from './zip-fixture.mjs'

test('로컬 변환 실패와 중단은 원본 임시 파일만 정리하고 다시 올릴 수 있다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-bake-'))
  process.env.RIRAGI_DATA = dir
  // Never depend on the developer's Blender or on valid scene data here.
  process.env.BLEND_ZIP_PYTHON = join(dir, 'missing')
  const { mountBlendZip } = await import('../server/local-blend.mjs')
  const published = { id: 'original' }
  const store = {
    state: { published },
    updateBake(change) {
      this.state = change(this.state).next
    },
  }
  const app = express()
  mountBlendZip(app, store)
  app.use((error, req, res, next) =>
    res.status(error.status || 500).json({ error: error.message }),
  )
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await rm(dir, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const url =
    'http://127.0.0.1:' + server.address().port + '/api/admin/blend-zip'
  const upload = () =>
    fetch(url + '?token=' + (store.state.webToken || published.id), {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: archive([{ path: 'model.blend', data: Buffer.from('bad') }]),
    })
  const clear = (id) => fetch(url + '/' + id, { method: 'DELETE' })
  async function cleaned() {
    for (let i = 0; i < 300; i++) {
      if (!(await readdir(join(dir, 'blend-zip'))).length) return
      await delay(50)
    }
    assert.fail('temporary file remained')
  }
  const first = await (await upload()).json()
  assert.equal(first.bake.stage, 'queued')
  await cleaned()
  assert.equal(store.state.bake.stage, 'failed')
  assert.ok(!store.state.bake.error.includes(dir))
  assert.equal((await clear(first.bake.id)).status, 200)
  const retry = await (await upload()).json()
  assert.notEqual(retry.bake.id, first.bake.id)
  assert.equal((await clear(first.bake.id)).status, 409)
  assert.equal((await clear(retry.bake.id)).status, 200)
  await cleaned()
  assert.equal(store.state.bake, null)
  assert.equal(store.state.published, published)
  assert.ok(!store.state.webReview)
})
