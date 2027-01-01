import test from 'node:test'
import assert from 'node:assert/strict'
import { cardOrder, tourRooms } from '../web/room-stories.js'
import { nameSourceLights } from '../web/studio/commands/lights.js'
import { createDraft } from '../web/studio/draft.js'
import { areaOf, WORLD } from '../web/studio/entities.js'
import { createModes } from '../web/studio/modes.js'
import { runShortcut, shortcutHelp } from '../web/studio/shortcuts.js'
import { createViewState } from '../web/studio/view-state.js'

const record = () => ({ id: 'r1', layout: { items: [{ id: 'a', x: 0 }] } })
const stored = () => {
  const calls = []
  const store = async (revision, layout) => {
    calls.push([revision, structuredClone(layout)])
    return { id: 'r' + (calls.length + 1), layout }
  }
  return { calls, store }
}

test('미리 보기는 보이기만 하고 기록과 저장에는 남지 않는다', async () => {
  const { calls, store } = stored()
  const shown = []
  const draft = createDraft(record(), { store, onShow: (e) => shown.push(e) })
  const version = draft.version
  draft.preview((d) => (d.items[0].x = 5))
  assert.equal(draft.layout.items[0].x, 5)
  assert.equal(draft.recorded.items[0].x, 0)
  assert.equal(draft.version, version)
  assert.ok(draft.previewing && !draft.canUndo)
  draft.settle()
  assert.equal(draft.layout.items[0].x, 0)
  await draft.flush()
  assert.deepEqual(calls, [])
  assert.deepEqual(
    shown.map((e) => e.preview),
    [true, false],
  )
})

test('편집은 한 번 기록·저장되고 되돌리면 편집 전 선택이 돌아온다', async () => {
  const { calls, store } = stored()
  const draft = createDraft(record(), { store })
  assert.equal(
    draft.change((d) => (d.items[0].x = 3), 'bench'),
    3,
  )
  await draft.flush()
  assert.equal(draft.saved.id, 'r2')
  assert.equal(calls[0][0], 'r1')
  // Storing again without an edit makes no new revision.
  await draft.flush()
  assert.equal(calls.length, 1)
  assert.equal(draft.undo('elsewhere'), 'bench')
  assert.equal(draft.layout.items[0].x, 0)
  draft.redo('bench')
  assert.equal(draft.layout.items[0].x, 3)
  await draft.flush()
})

test('경로 계획은 기록하는 편집과 미리 보기에 모두 들어간다', async () => {
  const { store } = stored()
  const draft = createDraft(record(), { store })
  draft.planWith((d) => (d.plan = d.items[0].x * 2))
  draft.preview((d) => (d.items[0].x = 1))
  assert.equal(draft.layout.plan, 2)
  draft.change((d) => (d.items[0].x = 4))
  assert.equal(draft.recorded.plan, 8)
  await draft.flush()
})

test('캔버스 조작은 한 번에 하나이고 끝날 때 담당이 한 번만 정리한다', () => {
  const modes = createModes()
  const log = []
  modes.own('route', {
    finish: () => {
      log.push('finish')
      modes.leave()
    },
    leave: () => {
      log.push('leave')
      // Selecting while tidying up must not leave twice.
      modes.leave()
    },
    press: (at) => log.push(at),
  })
  modes.own('light', { press() {} })
  assert.equal(modes.finish(), false)
  assert.equal(modes.press('floor'), false)
  modes.enter('route', { id: 'g', added: [] })
  assert.ok(modes.is('route', 'g') && !modes.is('route', 'other'))
  assert.ok(modes.aiming)
  assert.equal(modes.press('floor'), true)
  assert.match(modes.bar.hint, /눌러/)
  modes.update({ added: [1, 2] })
  assert.match(modes.bar.hint, /2개/)
  // Another mode ends the one in progress.
  modes.enter('light', { id: 'lamp', does: 'aim' })
  assert.deepEqual(log, ['floor', 'leave'])
  assert.equal(modes.cancel(), true)
  assert.ok(modes.idle && modes.bar === null)
  assert.throws(() => modes.enter('place'), /담당이 없는/)
  assert.throws(() => modes.own('fly', {}), /알 수 없는/)
  assert.throws(() => modes.own('route', {}), /이미/)
})

test('선택하면 그것을 고치는 영역이 열리고 이전 선택의 화면 상태는 끝난다', () => {
  const state = createViewState({ areaOf })
  state.select({ type: 'light', id: 'lamp' })
  state.set({ lightTool: 'turn', query: '조명' })
  state.select({ type: 'page', id: 'talk' })
  assert.equal(state.area, 'content')
  assert.equal(state.get('lightTool'), 'move')
  // Selecting nothing stays in the area being worked in.
  state.select(null)
  assert.equal(state.area, 'content')
  assert.deepEqual(state.selection, WORLD)
  // So does selecting the world itself, as undo and F do.
  state.select(WORLD)
  assert.equal(state.area, 'content')
  state.select({ type: 'card', id: 'sauna' })
  // An area opens where it was left.
  state.open('scene')
  assert.deepEqual(state.selection, { type: 'light', id: 'lamp' })
  state.open('library')
  assert.deepEqual(state.selection, WORLD)
  state.open('content')
  assert.deepEqual(state.selection, { type: 'card', id: 'sauna' })
  assert.equal(state.get('query'), '')
  assert.throws(() => state.set({ zoom: 1 }), /알 수 없는 화면 상태/)
})

test('접거나 편 묶음은 그대로 남는다', () => {
  const state = createViewState({ areaOf })
  assert.equal(state.isOpen('world-lights', false), false)
  state.fold('world-lights', true)
  assert.ok(state.isOpen('world-lights', false))
  state.fold('world-lights', false)
  assert.equal(state.isOpen('world-lights', true), false)
})

test('단축키는 입력 중에 끼어들지 않고 도움말에 모두 나온다', () => {
  const done = []
  const editor = {
    act: (...args) => done.push(args),
    can: (verb) => verb !== 'remove',
    undo: () => done.push(['undo']),
    escape: ({ typing }) => (typing ? false : done.push(['escape'])),
  }
  const press = (key, more = {}) => {
    let prevented = false
    const handled = runShortcut(editor, {
      key,
      target: { tagName: 'DIV' },
      preventDefault: () => (prevented = true),
      ...more,
    })
    assert.equal(handled, prevented)
    return handled
  }
  assert.ok(press('d', { metaKey: true }))
  assert.ok(press('e', { shiftKey: true }))
  assert.ok(press('ArrowLeft'))
  assert.ok(press('ArrowUp', { altKey: true }))
  assert.ok(press('ArrowDown', { altKey: true, shiftKey: true }))
  assert.deepEqual(done, [
    ['duplicate'],
    ['rotate', 90],
    ['nudge', 'ArrowLeft', 0.25],
    ['raise', 0.25],
    ['raise', -1],
  ])
  // Nothing to delete: the browser keeps the key.
  assert.equal(press('Delete'), false)
  const typing = { target: { tagName: 'INPUT' } }
  assert.equal(press('d', { ...typing, metaKey: true }), false)
  assert.equal(press('Escape', typing), false)
  assert.equal(press('z', { metaKey: true, defaultPrevented: true }), false)
  assert.equal(done.length, 5)
  const says = shortcutHelp.flatMap((group) => group.rows.map((r) => r.says))
  assert.equal(new Set(says).size, says.length)
  assert.ok(says.includes('복제') && says.includes('삭제'))
})

test('Blender 조명 이름은 월드에서 겹치지 않고 방 안에서 번호가 이어진다', () => {
  const named = nameSourceLights([
    { id: '1', room: 'sauna', label: 'V10_a', shape: { type: 'spot' } },
    { id: '2', room: 'roof', label: 'V10_b', shape: { type: 'spot' } },
    { id: '3', room: 'sauna', label: 'V10_c', shape: { type: 'spot' } },
    { id: '4', room: null, label: 'Fill' },
  ])
  assert.deepEqual(
    named.map((l) => l.label),
    [
      '기본 스포트라이트 1',
      '기본 스포트라이트 3',
      '기본 스포트라이트 2',
      '기본 점광원 1',
    ],
  )
  assert.equal(named[1].fileName, 'V10_b')
})

test('방 카드 순서는 둘러보기와 스튜디오가 같은 규칙을 쓴다', () => {
  assert.equal(cardOrder('sauna'), 1)
  assert.equal(cardOrder('shop'), 100)
  assert.equal(cardOrder('sauna', { order: 5 }), 5)
  const rooms = ['shop', 'sauna', 'sports'].map((id) => ({ id, label: id }))
  const order = (roomTours) =>
    tourRooms({ rooms, layout: { roomTours } }, []).map((r) => r.id)
  assert.deepEqual(order(), ['sauna', 'sports', 'shop'])
  assert.deepEqual(order([{ room: 'shop', order: 0 }]), [
    'shop',
    'sauna',
    'sports',
  ])
})

test('공개 화면은 원본 편집과 콘텐츠 선택을 서로 섞지 않는다', () => {
  const state = createViewState({ live: true, areaOf: () => 'scene' })
  assert.equal(state.area, 'live')
  state.open('scene')
  state.select({ type: 'room', id: 'sauna' })
  state.open('live')
  assert.equal(state.selection.type, 'world')
  state.open('scene')
  assert.equal(state.selection.id, 'sauna')
})
