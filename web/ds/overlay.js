import { el, cx, renderKeepingFocus } from './dom.js'
import { options, is, invariant } from './contract.js'
import { Button, IconButton } from './button.js'
import { Icon } from './icon.js'

// ---- Overlay mediator ----
// Popovers and menus never listen to the document themselves. They register
// with this mediator, which owns the single outside-click and Escape handlers
// and closes overlays from the top of the stack down. Views therefore cannot
// leak listeners or leave two popovers fighting over Escape.
//
// A question asked from a popover (confirmDialog) stands above it. While it is
// open, presses and Escape belong to it, so only overlays inside it react.
const stack = []
const dialogs = []
const reachable = (overlay) =>
  !dialogs.length || dialogs.at(-1).contains(overlay.element)
let wired = false
function wire() {
  if (wired) return
  wired = true
  document.addEventListener(
    'pointerdown',
    (e) => {
      for (const overlay of [...stack])
        if (reachable(overlay) && !overlay.element.contains(e.target))
          overlay.close()
    },
    true,
  )
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape' || !stack.length || !reachable(stack.at(-1)))
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      stack.at(-1).close({ restoreFocus: true })
    },
    true,
  )
}
export const overlays = Object.freeze({
  /** True when a popover or menu is open. */
  get active() {
    return stack.length > 0
  },
  closeAll() {
    for (const overlay of [...stack]) overlay.close()
  },
})

const PLACEMENTS = [
  'bottom-start',
  'bottom-end',
  'top-start',
  'top-end',
  'top',
  'bottom',
]

/**
 * Anchors a floating panel to a trigger button. Returns a frozen controller;
 * `content` may be a function so the panel is rebuilt each time it opens.
 */
export function Popover(props) {
  const o = options('Popover', props, {
    trigger: is.node().required,
    label: is.string().required,
    content: is.any().required,
    role: is.oneOf(['dialog', 'menu'], 'dialog'),
    placement: is.oneOf(PLACEMENTS, 'bottom-end'),
    width: is.oneOf(['auto', 'sm', 'md', 'lg'], 'auto'),
    // Fills the panel to its edges and scrolls inside its own parts.
    flush: is.boolean(),
    onOpen: is.func(),
    onClose: is.func(),
    className: is.string(),
  })
  invariant(
    o.trigger.tagName === 'BUTTON',
    'Popover',
    'trigger는 Button 또는 IconButton이어야 합니다.',
  )
  const panel = el('div', {
    class: cx(
      'ui-popover',
      'ui-popover--' + o.placement,
      'ui-popover--' + o.width,
      o.flush && 'ui-popover--flush',
    ),
    role: o.role,
    'aria-label': o.label,
    tabindex: -1,
    hidden: true,
  })
  const wrap = el(
    'div',
    { class: cx('ui-popover-anchor', o.className) },
    o.trigger,
    panel,
  )
  o.trigger.setAttribute('aria-haspopup', o.role)
  o.trigger.setAttribute('aria-expanded', 'false')
  let isOpen = false,
    pressed = false,
    stale = false
  // Replacing a button between press and release would swallow the click.
  panel.addEventListener('pointerdown', () => {
    pressed = true
    const release = () =>
      setTimeout(() => {
        removeEventListener('pointerup', release)
        removeEventListener('pointercancel', release)
        pressed = false
        if (stale) controller.refresh()
      })
    addEventListener('pointerup', release)
    addEventListener('pointercancel', release)
  })
  const entry = {
    element: wrap,
    close: ({ restoreFocus } = {}) => controller.close({ restoreFocus }),
  }
  const fill = () => {
    if (typeof o.content === 'function')
      renderKeepingFocus(panel, () => [].concat(o.content(controller)))
    else if (!panel.firstChild) panel.append(o.content)
  }
  const controller = Object.freeze({
    element: wrap,
    panel,
    get isOpen() {
      return isOpen
    },
    open() {
      if (isOpen) return
      wire()
      isOpen = true
      fill()
      panel.hidden = false
      o.trigger.setAttribute('aria-expanded', 'true')
      stack.push(entry)
      o.onOpen?.()
      if (o.role === 'menu')
        panel.querySelector('[role="menuitem"]:not(:disabled)')?.focus()
    },
    close({ restoreFocus = false } = {}) {
      if (!isOpen) return
      isOpen = false
      panel.hidden = true
      o.trigger.setAttribute('aria-expanded', 'false')
      stack.splice(stack.indexOf(entry), 1)
      if (restoreFocus) o.trigger.focus()
      o.onClose?.()
    },
    toggle() {
      isOpen ? controller.close() : controller.open()
    },
    /** Rebuilds the panel content while it is open. */
    refresh() {
      stale = pressed
      if (isOpen && !pressed) fill()
    },
  })
  o.trigger.addEventListener('click', () => controller.toggle())
  return controller
}

/**
 * A popover listing actions. Arrow keys move between items.
 * Pass `items` (with an optional `heading`) for one list, or `sections`
 * — `[{ heading, items }]` — when one menu adds several kinds of things.
 * Either may be a function so the menu is rebuilt each time it opens.
 */
export function Menu(props) {
  const o = options('Menu', props, {
    trigger: is.node().required,
    label: is.string().required,
    heading: is.string(),
    items: is.any(),
    sections: is.any(),
    empty: is.string('항목이 없습니다.'),
    placement: is.oneOf(PLACEMENTS, 'bottom-end'),
    width: is.oneOf(['sm', 'md'], 'sm'),
  })
  invariant(
    (o.items === undefined) !== (o.sections === undefined),
    'Menu',
    'items와 sections 중 하나만 지정합니다.',
  )
  invariant(
    !(o.sections && o.heading),
    'Menu',
    'sections를 쓰면 각 구역에 heading을 둡니다.',
  )
  const item = (menu, entry) => {
    const i = options('Menu.item', entry, {
      label: is.string().required,
      hint: is.string(),
      icon: is.string(),
      onSelect: is.func().required,
      danger: is.boolean(),
      disabled: is.boolean(),
    })
    const node = el(
      'button',
      {
        type: 'button',
        role: 'menuitem',
        class: cx('ui-menu__item', i.danger && 'ui-menu__item--danger'),
        tabindex: '-1',
        onclick: () => {
          menu.close({ restoreFocus: true })
          i.onSelect()
        },
      },
      i.icon ? Icon(i.icon, 'sm') : null,
      el('span', { class: 'ui-menu__label' }, i.label),
      i.hint ? el('span', { class: 'ui-menu__hint' }, i.hint) : null,
    )
    if (i.disabled) {
      node.disabled = true
      node.setAttribute('aria-disabled', 'true')
    }
    return node
  }
  const heading = (text) =>
    el('div', { class: 'ui-menu__heading', role: 'presentation' }, text)
  const build = (menu) => {
    const read = (v) => (typeof v === 'function' ? v() : v)
    const sections = o.sections
      ? read(o.sections).map((s) =>
          options('Menu.section', s, {
            heading: is.string().required,
            items: is.array().required,
          }),
        )
      : [{ heading: o.heading, items: read(o.items) }]
    const groups = sections
      .filter((s) => s.items.length)
      .map((s) =>
        el(
          'div',
          { class: 'ui-menu__group', role: 'group', 'aria-label': s.heading },
          s.heading ? heading(s.heading) : null,
          ...s.items.map((entry) => item(menu, entry)),
        ),
      )
    return groups.length
      ? groups
      : [el('p', { class: 'ui-menu__empty' }, o.empty)]
  }
  const menu = Popover({
    trigger: o.trigger,
    label: o.label,
    role: 'menu',
    placement: o.placement,
    width: o.width,
    content: (m) => build(m),
  })
  menu.panel.addEventListener('keydown', (e) => {
    const items = [
      ...menu.panel.querySelectorAll('[role="menuitem"]:not(:disabled)'),
    ]
    const at = items.indexOf(document.activeElement)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      items[(at + step + items.length) % items.length]?.focus()
    }
  })
  return menu
}

const dialogSize = is.oneOf(['sm', 'md', 'lg', 'xl'], 'md')

/**
 * Modal dialog built on <dialog>. The dialog removes itself when closed, so
 * build a new one each time it opens.
 */
export function Dialog(props) {
  const o = options('Dialog', props, {
    title: is.string().required,
    description: is.content(),
    size: dialogSize,
    headerActions: is.children(),
    children: is.children(),
    footer: is.children(),
    onClose: is.func(),
    flush: is.boolean(),
    // Asked from an open popover, which stays open behind it.
    question: is.boolean(),
  })
  const body = el(
    'div',
    { class: cx('ui-dialog__body', o.flush && 'ui-dialog__body--flush') },
    ...o.children,
  )
  const footer = el(
    'footer',
    { class: 'ui-dialog__footer', hidden: !o.footer.length },
    ...o.footer,
  )
  const dismiss = IconButton({
    icon: 'close',
    label: '닫기',
    onClick: () => dialog.close(),
  })
  let size = o.size
  const dialog = el(
    'dialog',
    { class: cx('ui-dialog', 'ui-dialog--' + o.size), 'aria-label': o.title },
    el(
      'header',
      { class: 'ui-dialog__header' },
      el(
        'div',
        { class: 'ui-dialog__heading' },
        el('h2', { class: 'ui-dialog__title' }, o.title),
        o.description
          ? el('p', { class: 'ui-dialog__description' }, o.description)
          : null,
      ),
      el('div', { class: 'ui-dialog__actions' }, ...o.headerActions, dismiss),
    ),
    body,
    footer,
  )
  dialog.addEventListener('cancel', (event) => {
    if (dismiss.disabled) event.preventDefault()
  })
  dialog.addEventListener('close', () => {
    dialogs.splice(dialogs.indexOf(dialog), 1)
    o.onClose?.()
    dialog.remove()
  })
  // A press that starts and ends on the backdrop closes the dialog.
  let downOnBackdrop = false
  dialog.addEventListener(
    'pointerdown',
    (e) => (downOnBackdrop = e.target === dialog),
  )
  dialog.addEventListener('click', (e) => {
    if (!dismiss.disabled && downOnBackdrop && e.target === dialog)
      dialog.close()
  })
  return Object.freeze({
    element: dialog,
    body,
    footer,
    get isOpen() {
      return dialog.open
    },
    open() {
      if (!o.question) overlays.closeAll()
      document.body.append(dialog)
      dialogs.push(dialog)
      dialog.showModal()
    },
    close() {
      dialog.close()
    },
    setSize(next) {
      const value = dialogSize.required(next, 'Dialog', 'size')
      dialog.classList.replace('ui-dialog--' + size, 'ui-dialog--' + value)
      size = value
    },
    // Only while a requested change can no longer be cancelled.
    setDismissible(value) {
      dismiss.disabled = !is.boolean().required(value, 'Dialog', 'dismissible')
    },
    setFooter(...nodes) {
      footer.replaceChildren(...nodes.filter(Boolean))
      footer.hidden = !footer.childElementCount
    },
  })
}

/**
 * Asks before something that cannot be undone. Resolves to true only when the
 * operator pressed `action`; name it after what it does, never "확인".
 */
export function confirmDialog(props) {
  const o = options('confirmDialog', props, {
    title: is.string().required,
    message: is.string().required,
    action: is.string().required,
    cancel: is.string('취소'),
  })
  return new Promise((resolve) => {
    let agreed = false
    const dialog = Dialog({
      title: o.title,
      description: o.message,
      size: 'sm',
      question: true,
      footer: [
        Button({
          label: o.cancel,
          variant: 'ghost',
          onClick: () => dialog.close(),
        }),
        Button({
          label: o.action,
          variant: 'primary',
          onClick: () => {
            agreed = true
            dialog.close()
          },
        }),
      ],
      onClose: () => resolve(agreed),
    })
    dialog.body.hidden = true
    dialog.open()
  })
}
