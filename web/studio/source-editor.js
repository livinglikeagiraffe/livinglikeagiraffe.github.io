import { stage, api } from '../ui.js'
import { openVisitorScene } from '../scene.js'
import {
  Button,
  NumberInput,
  PanelNote,
  PropertyRow,
  Select,
  el,
} from '../ds/index.js'

// The published image is a reference. The private render is the only
// authoritative preview of a lighting or position change.
export function sourceEditor(dialog, data, message, submit) {
  const { controls, rooms, saved } = data
  const byKey = new Map(controls.map((c) => [c.key, c]))
  const edits = new Map(data.edits.map((e) => [e.key, { ...e }]))
  const groups = rooms.map(({ id, label }) => ({ value: id, label }))
  if (controls.some((c) => !c.room))
    groups.push({ value: '', label: '공통 조명' })
  let selected =
    byKey.get(data.edits[0]?.key) ??
    controls.find((c) => c.room === 'sauna' && c.kind === 'item') ??
    controls[0]
  let room = selected?.room ?? ''
  const viewport = el('div', { class: 'web-model__viewport' })
  const panel = el('aside', {
    class: 'web-model__connections',
    'aria-label': '원본 설정',
  })
  const status = el('div', { 'aria-live': 'polite' })
  const fields = el('div', { class: 'web-model__meter' })
  const save = Button({
    label: '저장하고 자동 베이킹',
    variant: 'primary',
    onClick: () => submit([...edits.values()]),
  })
  const view = stage()
  viewport.append(view.host)
  let frame,
    closed = false
  async function reference() {
    try {
      const model = await api('world?verify=' + encodeURIComponent(data.id))
      if (closed) return
      if (model.id !== data.id) throw Error()
      frame = await openVisitorScene(
        view,
        { ...model, asset: model.asset + '?base=1', layerURL: model.asset },
        { tour: true, firstRoom: room || undefined },
      )
      if (closed) return frame.dispose()
      frame.selectRoom(room || null, { instant: true })
    } catch {
      view.loading.textContent = '공개 모델을 다시 열어 확인하세요.'
    }
  }
  function update() {
    const invalid = [...edits.values()].some((row) =>
      Object.values(row).some(
        (n) => typeof n === 'number' && !Number.isInteger(n),
      ),
    )
    const changed = controls.filter(({ key }) => {
      const original = saved.find((s) => s.key === key)
      return ['x', 'y', 'z', 'angle', 'power'].some(
        (k) => original?.[k] !== edits.get(key)?.[k],
      )
    })
    status.replaceChildren(
      PanelNote(
        invalid
          ? '정수로 입력하세요.'
          : changed.length
            ? '공개본과 다른 항목 ' +
              changed.length +
              '개 · ' +
              changed
                .slice(0, 3)
                .map((c) => c.label)
                .join(', ') +
              (changed.length > 3 ? ' 외' : '')
            : '현재 공개본과 같습니다.',
      ),
    )
    save.disabled = invalid || !changed.length
  }
  function pick() {
    if (!selected) {
      fields.replaceChildren(
        PanelNote('이 방에는 수정 가능한 항목이 없습니다.'),
      )
      return
    }
    const { key, kind } = selected
    const number = (k, label, limit, suffix, initial = 0) =>
      PropertyRow({
        label,
        children: [
          NumberInput({
            label,
            key: k,
            value: edits.get(key)?.[k] ?? initial,
            min: k === 'power' ? 0 : -limit,
            max: limit,
            step: 1,
            suffix,
            onCommit: (n) => {
              const edit = edits.get(key) ?? { key }
              if (n === initial) delete edit[k]
              else edit[k] = n
              if (Object.keys(edit).length === 1) edits.delete(key)
              else edits.set(key, edit)
              update()
            },
          }),
        ],
      })
    fields.replaceChildren(
      number('x', '좌우 X', 1200, 'cm'),
      number('y', '앞뒤 Y', 1200, 'cm'),
      number('z', '높이 Z', 600, 'cm'),
      number('angle', '회전', 360, '°'),
      kind === 'light'
        ? number('power', '밝기', 500, '%', 100)
        : PanelNote('가구와 함께 연결된 조명도 이동합니다.'),
      Button({
        label: '이 항목을 제작 원본대로',
        onClick: () => {
          edits.delete(key)
          pick()
          update()
        },
      }),
      PanelNote(
        '제작 원본 기준의 이동 거리와 회전 각도입니다. 화면은 비스듬해 이동 방향이 다르게 보일 수 있습니다. 조명은 원래 밝기가 100%입니다.',
      ),
    )
  }
  function build() {
    const available = controls.filter((c) => (c.room ?? '') === room)
    panel.replaceChildren(
      el('strong', {}, '방 선택'),
      Select({
        label: '편집할 방',
        value: room,
        options: groups,
        onChange: (value) => {
          room = value
          selected = controls.find((c) => (c.room ?? '') === room)
          frame?.selectRoom(room || null)
          build()
        },
      }),
      el('strong', {}, '가구와 조명'),
      Select({
        label: '편집할 항목',
        value: selected?.key ?? '',
        options: available.map((c) => ({
          value: c.key,
          label: c.label,
          group: c.kind === 'item' ? '가구' : '조명',
        })),
        onChange: (value) => {
          selected = byKey.get(value)
          pick()
        },
      }),
      fields,
    )
    if (data.protectedLegacy)
      panel.append(PanelNote('이전 원본은 복원용으로 보관 중입니다.'))
    pick()
  }
  dialog.setSize('xl')
  dialog.body.replaceChildren(
    el(
      'div',
      { class: 'web-model__review' },
      el(
        'section',
        { class: 'web-model__screens' },
        message ??
          el(
            'strong',
            {},
            data.retry
              ? '마지막으로 저장한 수정값을 불러왔습니다.'
              : '현재 공개 화면',
          ),
        viewport,
        PanelNote(
          '지금은 방문자에게 보이는 모습입니다. 저장하면 자동으로 다시 굽습니다. 두 화면을 미리 보고 직접 공개할 때까지 방문자 화면은 유지됩니다.',
        ),
      ),
      panel,
    ),
  )
  dialog.setFooter(status, el('span', { class: 'dialog-spacer' }), save)
  reference()
  build()
  update()
  return () => {
    closed = true
    frame?.dispose()
  }
}
