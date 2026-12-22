import test from 'node:test'
import assert from 'node:assert/strict'
import { sceneResolution } from '../web/scene-resolution.js'

test('연속 프레임으로만 해상도를 바꾸고 캐릭터 편집에서는 즉시 복원한다', () => {
  const scales = []
  const policy = sceneResolution((scale) => scales.push(scale))
  let now = 0
  const frames = (n, ms) => {
    for (let i = 0; i < n; i++) policy.frame((now += ms))
  }
  for (let i = 0; i < 50; i++) {
    policy.pause()
    frames(1, 1000)
  }
  assert.deepEqual(scales, [])
  frames(24, 50)
  policy.focus(true)
  policy.focus(false)
  frames(25, 16)
  assert.deepEqual(scales, [1.25, 1, 1.25, 1])
})

test('고밀도 화면은 기기 배율로 시작하고 느려지면 그 배율에서 낮춘다', () => {
  const scales = []
  const policy = sceneResolution((scale) => scales.push(scale), 3)
  policy.start()
  let now = 0
  for (let i = 0; i < 25; i++) policy.frame((now += 50))
  policy.focus(true)
  assert.deepEqual(scales, [0.5, 0.625, 0.5])
})

test('느린 탐색도 마지막 정지 화면은 한 번만 선명하게 그리고 다음 탐색에서 이전 단계를 쓴다', () => {
  const scales = []
  const policy = sceneResolution((scale) => scales.push(scale), 2)
  policy.start()
  assert.equal(policy.settle(), false)
  for (let i = 0; i < 50; i++) policy.frame(i * 50)
  assert.equal(policy.settle(), true)
  assert.equal(policy.settle(), false)
  assert.deepEqual(scales, [0.5, 0.625, 0.8, 0.5])
  policy.frame(50000)
  assert.equal(scales.at(-1), 0.8)
  for (let i = 1; i <= 24; i++) policy.frame(50000 + i * 16)
  assert.equal(scales.at(-1), 0.625)
})

test('모니터 배율 변경은 탐색 단계와 정지·집중 화면의 원본 배율을 구분한다', () => {
  const scales = []
  const policy = sceneResolution((scale) => scales.push(scale))
  for (let i = 0; i < 25; i++) policy.frame(i * 50)
  assert.equal(policy.density(2), true)
  assert.equal(policy.density(3), false)
  assert.equal(policy.settle(), true)
  policy.density(1)
  policy.focus(true)
  policy.density(2)
  assert.equal(policy.settle(), false)
  assert.equal(scales.at(-1), 0.5)
  policy.focus(false)
  assert.equal(scales.at(-1), 0.625)
})
