import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeItems, seed, validate } from '../server/layout.mjs'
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

test('발행 데이터는 고아 링크, 잘못된 변환, 외부 스크립트 주소를 거부한다', () => {
  for (const mutate of [
    (d) => d.items.push(bench),
    (d) => (d.items[0].scale[0] = 0),
    (d) => (d.items[0].rotation = [0, 0, 0, 0]),
    (d) => (d.spots[0].anchor = 'missing'),
    (d) => (d.spots[0].action.page = 'missing'),
    (d) => (d.spots[0].action = { type: 'url', url: 'javascript:alert(1)' }),
  ]) {
    const d = seed(catalog)
    mutate(d)
    assert.throws(() => validate(d, catalog))
  }
})
test('독립 변경은 보존하고, 양쪽에서 다른 색이나 삭제를 선택하면 충돌로 남긴다', () => {
  const web = { ...bench, color: '#ff0000' },
    file = { ...bench, position: [4, 0, 1] }
  assert.deepEqual(mergeItems([bench], [web], [file]).items, [
    { ...web, position: file.position },
  ])
  const other = { ...bench, color: '#001122' }
  assert.equal(
    mergeItems([bench], [web], [other]).conflicts[0].key,
    'sauna-bench.color',
  )
  assert.deepEqual(
    mergeItems([bench], [web], [other], { 'sauna-bench.color': 'file' }).items,
    [other],
  )
  assert.equal(mergeItems([bench], [web], []).conflicts[0].file, null)
  assert.deepEqual(
    mergeItems([bench], [web], [], { 'sauna-bench': 'file' }).items,
    [],
  )
})
test('편집 이력은 반환값의 외부 변경과 취소 후 분기에서 보호된다', () => {
  const h = new EditHistory({ x: 1 })
  h.value.x = 9
  assert.equal(h.value.x, 1)
  h.change((d) => (d.x = 2))
  h.undo()
  assert.equal(h.value.x, 1)
  h.change((d) => (d.x = 3))
  h.redo()
  assert.equal(h.value.x, 3)
})
test('되돌리기는 편집 전 선택을, 다시 실행은 되돌릴 때의 선택을 돌려준다', () => {
  const h = new EditHistory({ items: ['bench'] })
  h.change((d) => d.items.push('copy'), 'bench')
  assert.equal(h.undo('copy'), 'bench')
  assert.deepEqual(h.value.items, ['bench'])
  assert.equal(h.redo('bench'), 'copy')
  assert.deepEqual(h.value.items, ['bench', 'copy'])
  h.change((d) => d.items.push('copy'), 'other')
  assert.equal(h.redo('x'), undefined)
})
test('가구 종류의 허용 옵션을 서버에서 검사한다', () => {
  const d = seed(catalog)
  const limited = {
    ...catalog,
    options: {
      bench: { colors: ['original', '#226655'], finishes: ['original'] },
    },
  }
  d.items[0].finish = 'gloss'
  assert.throws(() => validate(d, limited))
  d.items[0].finish = 'original'
  d.items[0].color = '#226655'
  assert.deepEqual(validate(d, limited), d)
})
test('Blender 왕복 반올림과 동등한 쿼터니언은 충돌로 표시하지 않는다', () => {
  const web = { ...bench, rotation: [0, 0.6, 0, 0.8], position: [4, 0, 1] }
  const file = { ...bench, rotation: [0, 0, 0, -1], position: [0.00001, 0, 0] }
  assert.deepEqual(mergeItems([bench], [web], [file]), {
    items: [web],
    conflicts: [],
  })
})

test('조명 모양 계약과 굽기 캐시는 기존 점광원·방향·켜짐을 구분한다', async () => {
  const { lightingInput } = await import('../shared/lighting-input.mjs')
  const draft = seed(catalog)
  const original = {
    id: 'lamp',
    room: 'sauna',
    label: '램프',
    position: [0, 3, 0],
    color: '#ffffff',
    energy: 400,
  }
  const withLamp = (patch) => ({
    ...draft,
    lights: [{ ...original, ...patch }],
  })
  assert.deepEqual(
    seed({ ...catalog, webLights: [original] }).lights,
    validate(withLamp({}), catalog).lights,
  )
  assert.deepEqual(
    lightingInput(withLamp({})),
    lightingInput(validate(withLamp({}), catalog)),
  )
  assert.deepEqual(
    lightingInput(withLamp({ enabled: false })),
    lightingInput(draft),
  )
  const cone = { type: 'spot', rotation: [0, 0, 0, 1], angle: 45, blend: 0.5 }
  assert.notDeepEqual(
    lightingInput(withLamp({ shape: cone })),
    lightingInput(withLamp({ shape: { ...cone, angle: 60 } })),
  )
  for (const shape of [
    { ...cone, width: 3 },
    { ...cone, angle: 0 },
    { ...cone, blend: 2 },
    { type: 'area', width: 1, height: -1, rotation: [0, 0, 0, 1] },
  ])
    assert.throws(() => validate(withLamp({ shape }), catalog))
})

test('원본 조명은 수정한 값만 저장하고 복원하면 원래 굽기 키로 돌아간다', async () => {
  const { editSource } = await import('../shared/source-lights.mjs')
  const { lightingInput } = await import('../shared/lighting-input.mjs')
  const native = {
    id: 'native-demo',
    label: 'Fill',
    room: null,
    shape: { type: 'area', rotation: [0, 0, 0, 1] },
    position: [3, 24, 9],
    energy: 15000,
    enabled: true,
    color: '#ffffff',
  }
  const model = { ...catalog, sourceLights: [native] },
    d = seed(model)
  const initial = lightingInput(d)
  editSource(d, native, { rotation: [0, 0, 0, -1], energy: 17000 })
  assert.deepEqual(validate(d, model).sourceLights, [
    { id: native.id, energy: 17000 },
  ])
  assert.notDeepEqual(initial, lightingInput(d))
  assert.throws(() =>
    validate({ ...d, sourceLights: [{ id: 'missing', energy: 1 }] }, model),
  )
  editSource(d, native, null)
  assert.deepEqual(initial, lightingInput(d))
})

test('캐릭터 옷의 색과 핏은 형식과 범위를 검증하고 그대로 저장한다', () => {
  const character = (look) => ({
    id: 'riri',
    room: 'sauna',
    label: '리리',
    position: [0, 0, 0],
    yaw: 0,
    scale: 1,
    wear: ['track-pants'],
    ...look,
  })
  const saved = (look) =>
    validate({ ...seed(catalog), characters: [character(look)] }, catalog)
      .characters[0]
  const look = {
    colors: { 'track-pants': '#336655' },
    fit: { 'track-pants': { leg_width: 0.6, body_ease: 0 } },
  }
  const parts = { pants: { belt: '#662233', main: '#336655' } }
  assert.deepEqual(saved({ colors: parts }).colors, parts)
  assert.deepEqual({ colors: saved(look).colors, fit: saved(look).fit }, look)
  for (const wrong of [
    { colors: { 'track-pants': { 'bad id': '#112233' } } },
    { colors: { 'track-pants': { cuff: 'red' } } },
    { colors: { 'track-pants': 'red' } },
    { colors: { 'track-pants': '#ABCDEF' } },
    { fit: { 'track-pants': { leg_width: 1.5 } } },
    { fit: { 'track-pants': { body_ease: -0.2 } } },
    { fit: { 'track-pants': { shoulder_up: 0.5 } } },
  ])
    assert.throws(() => saved(wrong), JSON.stringify(wrong))
})
