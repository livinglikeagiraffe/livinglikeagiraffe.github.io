import {
  Badge,
  Button,
  Callout,
  DevicePreview,
  PanelList,
  PanelNote,
  Segmented,
  StatusText,
  Toggle,
  el,
  renderKeepingFocus,
} from '../ds/index.js'

const devices = [
  { value: 'desktop', label: '데스크톱' },
  { value: 'mobile', label: '모바일' },
]

function connections({ rooms, warnings, cameraCount, baked }) {
  const rows = rooms.map(({ name, from, renamed, stories }) => {
    const title = renamed ? from + ' → ' + name : name
    return el(
      'div',
      { class: 'web-model__room' },
      el('strong', {}, title),
      !from && Badge({ label: '새 공간', tone: 'accent' }),
      renamed && Badge({ label: '연결 제안', tone: 'warning' }),
      stories.length
        ? el(
            'div',
            { class: 'web-model__stories' },
            PanelNote(stories.join(' · ')),
          )
        : PanelNote('공간만 표시'),
    )
  })
  return el(
    'aside',
    { class: 'web-model__connections', 'aria-label': '방과 행사 연결' },
    el('strong', {}, '방과 행사 연결'),
    PanelNote(
      baked
        ? '방 ' + rooms.length + '개 · 전체 시점 1개'
        : `방 ${rooms.length}개 · 방 시점 ${cameraCount}개 · 전체 보기 1개`,
    ),
    baked &&
      PanelNote(
        '원본에 담긴 조명과 그림자를 한 시점에서 보여 주는 고정 배경입니다. 방을 옮겨 가며 글과 사진을 확인하세요.',
      ),
    ...warnings.map((message) => Callout({ message, tone: 'warning' })),
    PanelList({ label: '새 모델의 방과 연결할 글', items: rows }),
    PanelNote(
      '공개 중인 글과 사진, 공유 주소와 순서를 유지합니다. 연결이 다르면 교체를 취소하고 제작자에게 수정을 요청하세요.',
    ),
  )
}

// One live visitor at a time. A frame's load event alone doesn't mean the
// 3D scene rendered. Remember only successful views of this exact candidate.
export function reviewWebModel(dialog, review, { publish, cancel }) {
  const screens = new Set()
  const picker = el('div', { class: 'web-model__picker' })
  const feedback = el('div', { role: 'status' })
  const viewport = el('div', { class: 'web-model__viewport' })
  const confirmation = el('div')
  const apply = Button({
    label: '공개하기',
    icon: 'publish',
    variant: 'primary',
    disabled: true,
    onClick: () => {
      if (!apply.disabled && screens.size === devices.length) publish()
    },
  })
  let frame, device, timer
  function dispose() {
    clearTimeout(timer)
    frame?.dispose()
    window.removeEventListener('message', receive)
  }
  function failed() {
    dispose()
    screens.delete(device)
    apply.disabled = true
    confirmation.replaceChildren()
    feedback.replaceChildren(
      StatusText({ label: '미리보기를 열지 못했습니다', tone: 'danger' }),
    )
    viewport.replaceChildren(
      el(
        'div',
        { class: 'web-model__retry' },
        Callout({
          tone: 'danger',
          title: '아직 공개되지 않았습니다.',
          message:
            '연결 상태를 확인한 뒤 다시 시도하세요. 계속 열리지 않으면 창을 닫고 다시 로그인하거나 제작자에게 새 ZIP을 요청하세요.',
        }),
        Button({ label: '미리보기 다시 시도', onClick: () => open(device) }),
      ),
    )
  }
  function receive(event) {
    if (event.data?.id !== review.id || !frame.sent(event)) return
    if (event.data.type === 'web-preview-error') return failed()
    if (event.data.type !== 'web-preview-ready' || screens.has(device)) return
    clearTimeout(timer)
    screens.add(device)
    const next = devices.find(({ value }) => !screens.has(value))
    feedback.replaceChildren(
      StatusText({
        label: next
          ? next.label + ' 화면도 열어 보세요'
          : '두 화면을 모두 열었습니다',
        tone: next ? 'neutral' : 'success',
      }),
    )
    if (!next)
      confirmation.replaceChildren(
        Toggle({
          label: '방과 행사 연결을 확인했습니다',
          onChange: (checked) => {
            apply.disabled = !checked
          },
        }),
      )
  }
  function open(value) {
    dispose()
    apply.disabled = true
    confirmation.replaceChildren()
    device = value
    screens.delete(device)
    const label = devices.find((entry) => entry.value === device).label
    renderKeepingFocus(picker, () => [
      Segmented({
        label: '미리볼 화면',
        value: device,
        options: devices,
        onChange: open,
      }),
    ])
    feedback.replaceChildren(
      StatusText({ label: label + ' 화면을 여는 중…', pulse: true }),
    )
    frame = DevicePreview({
      label: label + ' 미리보기',
      src: '/?webPreview=' + encodeURIComponent(review.id),
      device,
    })
    window.addEventListener('message', receive)
    timer = setTimeout(failed, 120_000)
    viewport.replaceChildren(frame.element)
  }

  dialog.setSize('xl')
  dialog.body.replaceChildren(
    el(
      'div',
      { class: 'web-model__review' },
      el(
        'section',
        { class: 'web-model__screens' },
        el(
          'div',
          { class: 'web-model__toolbar' },
          Badge({ label: '비공개', tone: 'warning', dot: true }),
          picker,
          feedback,
        ),
        viewport,
        PanelNote(
          '두 화면에서 방과 글을 눌러 보세요. 창을 닫으면 나중에 이어서 확인할 수 있습니다.',
        ),
      ),
      connections(review),
    ),
  )
  dialog.setFooter(
    el(
      'div',
      { class: 'web-model__actions' },
      Button({ label: '교체 취소', variant: 'ghost', onClick: cancel }),
      el('span', { class: 'dialog-spacer' }),
      confirmation,
      apply,
    ),
  )
  open('desktop')
  return dispose
}
