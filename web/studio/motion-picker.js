import {
  Button,
  Dialog,
  EmptyState,
  Select,
  TextInput,
  TreeItem,
  el,
  renderKeepingFocus,
} from '../ds/index.js'
import { motionChoices, motionGroups } from '../../shared/motion-picker.mjs'

// 동작 고르기: a clip is searched, seen on a figure and only then used.

const RECOMMENDED = '이 방 추천'

const duration = (choice) =>
  typeof choice.duration === 'number' ? choice.duration.toFixed(1) + '초' : ''

/**
 * `model` limits the clips to those that fit it. `actor`, a character of the
 * scene, plays the choice beside the list. `onSelect(value)` runs once, when
 * the operator uses the choice.
 */
export function openMotionPicker(editor, { model, actor, onSelect }) {
  let query = ''
  let group = ''
  let choice = null
  const list = el('div', { class: 'motion-picker__list' })
  const preview = el('div', { class: 'motion-picker__preview' })
  const status = el(
    'p',
    { class: 'motion-picker__status', role: 'status' },
    '동작을 고르면 여기서 재생됩니다.',
  )
  const audition = actor ? editor.characters.audition(actor, preview) : null
  const apply = Button({
    label: '적용',
    variant: 'primary',
    disabled: true,
    onClick() {
      const { value } = choice
      dialog.close()
      onSelect(value)
    },
  })

  function choose(next) {
    choice = next
    status.textContent = [next.label, duration(next)]
      .filter(Boolean)
      .join(' · ')
    apply.disabled = false
    audition?.play(next.value)
    render()
  }
  const row = (item) =>
    TreeItem({
      label: item.label,
      key: 'pick-motion-' + item.value,
      meta: duration(item),
      flat: true,
      selected: choice?.value === item.value,
      onSelect: () => choose(item),
    })
  // Until something is searched or filtered, what suits the room comes first
  // and is not repeated in its own group.
  function sections() {
    const choices = motionChoices(editor.library.value, {
      model,
      room: audition?.room,
      query,
    }).filter((item) => !group || item.group === group)
    const browsing = !group && !query
    const recommended = browsing ? choices.filter((c) => c.recommended) : []
    return [
      [RECOMMENDED, recommended],
      ...motionGroups.map((name) => [
        name,
        choices.filter((c) => c.group === name && !recommended.includes(c)),
      ]),
    ].filter(([, items]) => items.length)
  }
  function render() {
    renderKeepingFocus(list, () => {
      const shown = sections()
      if (!shown.length)
        return [
          EmptyState({
            icon: 'search',
            title: '맞는 동작이 없습니다',
            description: '다른 말로 찾거나 분류를 전체로 바꿔 보세요.',
          }),
        ]
      return shown.map(([name, items]) =>
        el(
          'section',
          { class: 'motion-picker__group', 'aria-label': name },
          el('h3', { class: 'motion-picker__heading' }, name),
          ...items.map(row),
        ),
      )
    })
  }

  const dialog = Dialog({
    title: '동작 고르기',
    size: audition ? 'lg' : 'sm',
    flush: true,
    children: [
      el(
        'div',
        { class: 'motion-picker__filter' },
        TextInput({
          label: '동작 검색',
          type: 'search',
          placeholder: '예: 방석, 그루브, DJ',
          onInput(value) {
            query = value
            render()
          },
        }),
        Select({
          label: '동작 분류',
          value: '',
          options: [
            { value: '', label: '전체' },
            ...motionGroups.map((name) => ({ value: name, label: name })),
          ],
          onChange(value) {
            group = value
            render()
          },
        }),
      ),
      el(
        'div',
        { class: 'motion-picker__body' },
        list,
        audition &&
          el('div', { class: 'motion-picker__stage' }, preview, status),
      ),
    ],
    footer: [
      Button({
        label: '취소',
        variant: 'ghost',
        onClick: () => dialog.close(),
      }),
      apply,
    ],
    onClose: () => audition?.close(),
  })
  render()
  dialog.open()
  dialog.body.querySelector('input').focus()
}
