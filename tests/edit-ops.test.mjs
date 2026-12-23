import test from 'node:test'
import assert from 'node:assert/strict'
import * as ops from '../web/studio/edit-ops.js'
import { Autosave } from '../web/studio/autosave.js'
import { seed, validate } from '../server/layout.mjs'
import { EditHistory } from '../web/studio/history.js'

const bench = {
  id: 'sauna-bench',
  kind: 'bench',
  room: 'sauna',
  label: '벤치',
  position: [0, 0, 0],
  rotation: [0, 0, 0, 1],
  scale: [1, 1, 1],
  color: 'original',
  finish: 'original',
}
const catalog = { rooms: [{ id: 'sauna' }, { id: 'sports' }], items: [bench] }

test('복제본은 새 ID·옵션·옆 위치를 갖고 원본과 서버 검증을 함께 통과한다', () => {
  const d = seed(catalog)
  d.items[0].color = '#113355'
  const copy = ops.duplicateItem(d, 'sauna-bench', 'copy-1')
  assert.equal(copy.color, '#113355')
  assert.equal(copy.label, '벤치 2')
  assert.deepEqual(copy.position, [1, 0, 1])
  assert.deepEqual(d.items[0].position, [0, 0, 0])
  assert.equal(ops.duplicateItem(d, 'copy-1', 'copy-2').label, '벤치 3')
  validate(d, catalog)
})

test('가구 삭제는 연결 영역을 함께 지우고 되돌리기 한 번으로 모두 복구한다', () => {
  const h = new EditHistory(seed(catalog))
  let removed
  h.change((d) => (removed = ops.deleteItem(d, 'sauna-bench')))
  assert.equal(removed, 1)
  assert.equal(h.value.items.length, 0)
  validate(h.value, catalog)
  h.undo()
  assert.equal(h.value.items.length, 1)
  assert.equal(ops.spotsOn(h.value, 'sauna-bench').length, 1)
})

test('페이지 삭제는 그 페이지에 연결된 영역만 지운다', () => {
  const d = seed(catalog)
  assert.equal(ops.deletePage(d, 'mental-sauna'), 1)
  assert.deepEqual(
    d.spots.map((s) => s.id),
    ['sports-day'],
  )
  validate(d, catalog)
})

test('새 캐릭터는 정한 자리 가까이에서 다른 캐릭터와 겹치지 않는다', () => {
  const d = seed(catalog)
  const near = [11, 0, -4]
  const first = ops.addCharacter(d, { id: 'c-1', room: 'sports', near })
  assert.deepEqual(first.position, near)
  const second = ops.addCharacter(d, { id: 'c-2', room: 'sports', near })
  assert.deepEqual(second.position, [13, 0, -4])
  // A copy stands beside its original, not at the room's origin.
  const copy = ops.duplicateCharacter(d, 'c-2', 'c-3')
  assert.deepEqual(copy.position, [15, 0, -4])
})

test('추가한 가구와 영역은 서버 규칙을 만족한다', () => {
  const d = seed(catalog)
  ops.addItem(d, { id: 'new-1', kind: 'bench', label: '벤치', room: 'sports' })
  const page = ops.addPage(d, { id: 'page-1' })
  ops.addSpot(d, {
    id: 'spot-1',
    anchor: 'new-1',
    page,
    position: [0, 1, 0],
  })
  validate(d, catalog)
  ops.moveToRoom(d, 'sauna-bench', 'sports', [4, 0, 2])
  assert.equal(d.items[0].room, 'sports')
  assert.deepEqual(d.items[0].position, [4, 0, 2])
})

test('회전은 위쪽 축 기준으로 누적되고 기울기를 보존한다', () => {
  let q = [0, 0, 0, 1]
  q = ops.rotateBy(q, 15)
  q = ops.rotateBy(q, 15)
  assert.equal(ops.yawOf(q), 30)
  assert.equal(ops.yawOf(ops.withYaw(q, -90)), -90)
  assert.equal(ops.yawOf(ops.rotateBy([0, 0, 0, 1], 180)), 180)
  const tilted = ops.normalize([0.1, 0, 0, 1])
  const turned = ops.rotateBy(tilted, 90)
  assert.ok(Math.abs(Math.hypot(...turned) - 1) < 1e-9)
  assert.ok(Math.abs(ops.yawOf(turned) - 90) < 0.5)
})

test('입력 검증은 서버의 이름·주소 규칙과 맞는다', () => {
  assert.ok(ops.labelError('  '))
  assert.equal(ops.labelError('벤치'), null)
  assert.ok(ops.urlError(''))
  assert.equal(ops.urlError('', { optional: true }), null)
  assert.ok(ops.urlError('javascript:alert(1)'))
  assert.equal(ops.urlError('https://example.com/a'), null)
  assert.equal(ops.snap(1.13), 1.25)
  assert.equal(ops.clampScale(0), 0.01)
})

test('자동 저장은 연속 변경을 합치고 순서대로 한 번씩 저장한다', async () => {
  const calls = []
  let release
  const save = () =>
    new Promise((r) => {
      calls.push(Date.now())
      release = r
    })
  const states = []
  const a = new Autosave({ save, delay: 5, onState: (s) => states.push(s) })
  a.schedule()
  a.schedule()
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(calls.length, 1)
  a.schedule()
  const done = a.flush()
  release()
  await new Promise((r) => setTimeout(r, 5))
  release()
  await done
  assert.equal(calls.length, 2)
  assert.equal(a.state, 'saved')
  assert.equal(states.at(-1), 'saved')
})

test('자동 저장은 409에서 멈추고 이후 변경을 보내지 않는다', async () => {
  let count = 0
  const a = new Autosave({
    save: async () => {
      count++
      throw Object.assign(Error('conflict'), { status: 409 })
    },
    delay: 1,
  })
  await assert.rejects(a.flush())
  assert.equal(a.state, 'conflict')
  a.schedule()
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(count, 1)
})

test('캐릭터 생김새 편집은 모델과 다른 값만 남긴다', () => {
  const d = { characters: [{ id: 'riri', proportions: { neck: 1.2 } }] }
  const riri = () => d.characters[0]
  ops.setProportion(d, 'riri', 'legs', 1.1)
  ops.setProportion(d, 'riri', 'neck', 1)
  assert.deepEqual(riri().proportions, { legs: 1.1 })
  ops.setProportion(d, 'riri', 'legs', null)
  assert.equal('proportions' in riri(), false)
  ops.setWearColor(d, 'riri', 'pants', '#336655')
  ops.setWearFit(d, 'riri', 'pants', 'leg_width', 0.6)
  ops.setWearFit(d, 'riri', 'pants', 'leg_length', -0.2)
  ops.setWearColor(d, 'riri', 'pants', '#fedcba', 'belt')
  assert.deepEqual(riri().colors.pants, { main: '#336655', belt: '#fedcba' })
  ops.setWearColor(d, 'riri', 'pants', null, 'belt')
  assert.deepEqual(riri().colors, { pants: '#336655' })
  assert.deepEqual(riri().fit, { pants: { leg_width: 0.6, leg_length: -0.2 } })
  ops.setWearColor(d, 'riri', 'pants', null)
  ops.setWearFit(d, 'riri', 'pants', 'leg_width', 0)
  ops.setWearFit(d, 'riri', 'pants', 'leg_length', null)
  assert.deepEqual(riri(), { id: 'riri' })
})

test('옷을 입히면 영역이 겹치거나 함께 못 입는 옷만 벗긴다', async () => {
  const { dressWith, wearSlot } = await import('../shared/wear-slots.mjs')
  const wearables = [
    'crew-tee',
    'blue-overshirt',
    'navy-suit',
    'slacks',
    'baseball-cap',
    'rolled-towel',
    'plum-shades',
  ].map((id) => ({ id, ...wearSlot(id) }))
  const d = {
    characters: [
      {
        id: 'riri',
        wear: ['crew-tee', 'blue-overshirt', 'slacks', 'rolled-towel'],
      },
    ],
  }
  // The suit top holds a shirt and tie: tee and overshirt come off.
  assert.deepEqual(ops.wearItem(d, 'riri', 'navy-suit', wearables), [
    'crew-tee',
    'blue-overshirt',
  ])
  assert.deepEqual(d.characters[0].wear, [
    'slacks',
    'rolled-towel',
    'navy-suit',
  ])
  // Two head accessories clash; shades on the eyes stay.
  ops.wearItem(d, 'riri', 'plum-shades', wearables)
  assert.deepEqual(ops.wearItem(d, 'riri', 'baseball-cap', wearables), [
    'rolled-towel',
  ])
  assert.deepEqual(d.characters[0].wear, [
    'slacks',
    'navy-suit',
    'plum-shades',
    'baseball-cap',
  ])
  // A model's own properties win over the defaults; unknown items are
  // accessories covering only themselves.
  assert.deepEqual(
    wearSlot('cap', { wearCategory: 'accessory', wearAreas: 'head, ears' }),
    { category: 'accessory', areas: ['head', 'ears'], excludes: [] },
  )
  // Outerwear is made with its inner layer: a new one takes the top off.
  assert.deepEqual(wearSlot('new-coat', { wearCategory: 'outer' }).areas, [
    'outer',
    'torso',
  ])
  assert.deepEqual(wearSlot('navy-blazer').areas, ['outer'])
  assert.deepEqual(wearSlot('mystery'), {
    category: 'accessory',
    areas: ['mystery'],
    excludes: [],
  })
  assert.deepEqual(
    dressWith(['a'], 'b', [
      { id: 'a', ...wearSlot('a') },
      { id: 'b', ...wearSlot('b', { wearExcludes: 'a' }) },
    ]).removed,
    ['a'],
  )
  assert.throws(() => ops.wearItem(d, 'riri', 'nope', wearables))
})
