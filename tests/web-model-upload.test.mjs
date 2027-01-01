import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webModelBody, uploadWebModel } from '../web/studio/web-model-upload.js'

test('웹 모델 업로드는 한글이 든 정보의 실제 바이트 수와 합본 하나만 보낸다', async () => {
  const metadata = { items: { name: '빈티지 숍' }, cameras: {}, manifest: {} }
  const model = new Blob([Uint8Array.of(0, 1, 127, 128, 255)])
  const body = webModelBody('revision', { metadata, model, ignored: 'skip' })
  assert.equal(body.type, 'application/octet-stream')
  const bytes = Buffer.from(await body.arrayBuffer())
  const offset = 4 + bytes.readUInt32LE()
  assert.deepEqual(JSON.parse(bytes.subarray(4, offset)), {
    token: 'revision',
    metadata,
  })
  assert.deepEqual(
    bytes.subarray(offset),
    Buffer.from(await model.arrayBuffer()),
  )
})

test('취소한 업로드는 재로그인 후에도 다시 보내지 않는다', async () => {
  const signal = AbortSignal.abort()
  await assert.rejects(
    uploadWebModel('admin/web-model', new Blob(), signal, () => {}),
    { name: 'AbortError' },
  )
})
