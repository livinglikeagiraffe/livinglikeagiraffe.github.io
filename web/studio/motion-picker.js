import {
  Button,
  Chips,
  Dialog,
  EmptyState,
  TextInput,
  el,
  renderKeepingFocus,
} from '../ds/index.js'
import { motionChoices, motionGroups } from '../../shared/motion-picker.mjs'
import { motionShelf, seconds } from './motion-shelf.js'

// 동작 고르기: a clip is searched, seen on a figure and only then used.

/**
 * `model` limits the clips to those that fit it. `actor`, a character of the
 * scene, plays the choice beside the list. `onSelect(value)` runs once, when
 * the operator uses the choice.
 */
export function openMotionPicker(editor, { model, actor, onSelect }) {
  let query = ''
  let group = ''
  let choice = null
  const pictured = editor.library.model(model) ?? editor.library.models[0]
  const list = el('div', { class: 'motion-picker__list' })
  const filter = el('div')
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
    status.textContent = [next.label, seconds(next)]
      .filter(Boolean)
      .join(', ')
    apply.disabled = false
    audition?.play(next.value)
    render()
  }
  // Until something is searched or filtered, what suits the room comes first
  // and is not repeated in its own group.
  function render() {
    renderKeepingFocus(list, () => {
      const choices = motionChoices(editor.library.value, {
        model,
        room: audition?.room,
        query,
      }).filter((item) => !group || item.group === group)
      if (!choices.length)
        return [
          EmptyState({
            icon: 'search',
            title: '맞는 동작이 없습니다',
            description: '다른 말로 찾거나 분류를 전체로 바꿔 보세요.',
          }),
        ]
      return motionShelf(editor, {
        model: pictured,
        choices,
        current: choice?.value,
        first: !group &&
          !query && { label: '이 방 추천', takes: (c) => c.recommended },
        onPick: (value) => choose(choices.find((c) => c.value === value)),
      })
    })
    renderKeepingFocus(filter, () => [
      Chips({
        label: '동작 분류',
        value: group,
        options: [
          { value: '', label: '전체' },
          ...motionGroups.map((name) => ({ value: name, label: name })),
        ],
        onChange(value) {
          group = value
          list.scrollTop = 0
          render()
        },
      }),
    ])
  }

  const dialog = Dialog({
    title: '동작 고르기',
    size: audition ? 'xl' : 'lg',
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
        filter,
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
