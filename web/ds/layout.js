import { el, cx } from './dom.js'
import { Icon } from './icon.js'
import { options, is, invariant, viewClass } from './contract.js'
import { Button, IconButton } from './button.js'
import { Menu } from './overlay.js'

// Building blocks for property panels and toolbars. A panel reads top to
// bottom as PanelHeader → PanelSection* and every labelled control sits in a
// PropertyRow, so all inspectors share one rhythm.

/**
 * Title area of a side panel: what is selected and what can be done to it.
 * `path` says where it sits (Breadcrumbs), `media` shows it (a small
 * ObjectPreview; its slot disappears while the preview is hidden).
 */
export function PanelHeader(props) {
  const o = options('PanelHeader', props, {
    title: is.content().required,
    path: is.node(),
    media: is.node(),
    actions: is.children(),
    description: is.content(),
  })
  return el(
    'header',
    { class: 'ui-panel-header' },
    o.path || o.actions.length
      ? el(
          'div',
          { class: 'ui-panel-header__top' },
          o.path ?? el('span'),
          o.actions.length
            ? el('div', { class: 'ui-panel-header__actions' }, ...o.actions)
            : null,
        )
      : null,
    el(
      'div',
      { class: 'ui-panel-header__subject' },
      o.media
        ? el('div', { class: 'ui-panel-header__media' }, o.media)
        : null,
      el(
        'div',
        { class: 'ui-panel-header__text' },
        typeof o.title === 'string'
          ? el('h2', { class: 'ui-panel-header__title' }, o.title)
          : o.title,
        o.description
          ? el('p', { class: 'ui-panel-header__description' }, o.description)
          : null,
      ),
    ),
  )
}

/**
 * A titled group of rows inside a panel. With `onToggle` the title folds it;
 * `summary` then says what is inside while it is closed. `action` is one
 * small button for the whole group.
 */
export function PanelSection(props) {
  const o = options('PanelSection', props, {
    title: is.string().required,
    meta: is.string(),
    summary: is.string(),
    open: is.boolean(true),
    onToggle: is.func(),
    key: is.string(),
    action: is.node(),
    children: is.children().required,
  })
  const folds = !!o.onToggle
  invariant(
    folds || (o.open && !o.summary),
    'PanelSection',
    'open과 summary는 onToggle이 있는 구역에만 씁니다.',
  )
  const note = o.open ? o.meta : (o.summary ?? o.meta)
  const label = [
    folds ? Icon(o.open ? 'chevron-down' : 'chevron-right', 'xs') : null,
    el('span', {}, o.title),
  ]
  return el(
    'section',
    { class: cx('ui-panel-section', !o.open && 'ui-panel-section--closed') },
    el(
      'div',
      { class: 'ui-panel-section__head' },
      el(
        'h3',
        { class: 'ui-panel-section__title' },
        folds
          ? el(
              'button',
              {
                type: 'button',
                class: 'ui-panel-section__toggle',
                'aria-expanded': String(o.open),
                'data-key': 'section:' + (o.key ?? o.title),
                onclick: () => o.onToggle(!o.open),
              },
              ...label,
            )
          : label,
      ),
      note ? el('span', { class: 'ui-panel-section__meta' }, note) : null,
      o.action,
    ),
    o.open
      ? el('div', { class: 'ui-panel-section__body' }, ...o.children)
      : null,
  )
}

/** Names that can only be read, one to a line. */
export function PanelList(props) {
  const o = options('PanelList', props, {
    label: is.string().required,
    items: is.array().required,
  })
  return el(
    'ul',
    { class: 'ui-panel-list', 'aria-label': o.label },
    ...o.items.map((text) => el('li', {}, text)),
  )
}

/** One quiet sentence about the controls around it. */
export function PanelNote(text) {
  invariant(
    typeof text === 'string' && text,
    'PanelNote',
    '문장이 필요합니다.',
  )
  return el('p', { class: 'ui-panel-note' }, text)
}

/**
 * Label on the left, one or more controls on the right.
 *
 * Values can be inherited from a wider scope (a Blender original, the model's
 * own material, later the world defaults). When this row's value replaces the
 * inherited one, pass `override: { from, onReset }`: the row is marked and
 * offers a reset to the inherited value. Pass nothing (or a falsy value) while
 * the row still follows its source, so every editor shows overrides the same
 * way.
 */
export function PropertyRow(props) {
  const o = options('PropertyRow', props, {
    label: is.string(''),
    // Plain text instead of a control, for what can only be read.
    value: is.string(),
    children: is.children(),
    stack: is.boolean(),
    override: is.any(),
  })
  const override = o.override
    ? options('PropertyRow.override', o.override, {
        from: is.string().required,
        onReset: is.func().required,
        subject: is.string(),
      })
    : null
  invariant(
    !override || o.label || override.subject,
    'PropertyRow',
    '덮어쓴 행에는 label 또는 override.subject가 필요합니다.',
  )
  const subject = override?.subject || o.label
  const reset = override
    ? el(
        'span',
        { class: 'ui-property__reset' },
        IconButton({
          icon: 'reset',
          label: subject + ' ' + override.from + ' 값으로 되돌리기',
          size: 'sm',
          onClick: override.onReset,
        }),
      )
    : null
  return el(
    'div',
    {
      class: cx(
        'ui-property',
        o.stack && 'ui-property--stack',
        override && 'ui-property--overridden',
      ),
    },
    el(
      'span',
      {
        class: 'ui-property__label',
        title: override ? override.from + ' 값을 덮어썼습니다' : null,
      },
      o.label,
    ),
    // A stacked row keeps its reset on the label line, beside the subject
    // it resets, instead of wrapping under a full-width control.
    o.stack ? reset : null,
    el(
      'div',
      { class: 'ui-property__controls' },
      o.value === undefined
        ? null
        : el('span', { class: 'ui-property__value' }, o.value),
      ...o.children,
      o.stack ? null : reset,
    ),
  )
}

/**
 * A row of controls. `floating` sits over the 3D canvas, `inverse` is the
 * dark selection toolbar, `bar` is the application top bar.
 */
export function Toolbar(props) {
  const o = options('Toolbar', props, {
    label: is.string().required,
    children: is.children().required,
    appearance: is.oneOf(['floating', 'inverse', 'bar'], 'floating'),
    className: is.string(),
    hidden: is.boolean(),
  })
  return el(
    'div',
    {
      role: 'toolbar',
      'aria-label': o.label,
      class: cx(
        'ui-toolbar',
        'ui-toolbar--' + o.appearance,
        viewClass('Toolbar', o.className),
      ),
      hidden: o.hidden,
    },
    ...o.children,
  )
}

export const ToolbarDivider = () =>
  el('span', {
    class: 'ui-toolbar__divider',
    role: 'separator',
    'aria-orientation': 'vertical',
  })

/**
 * What a click on the canvas does right now, and the way out of it. Shown
 * over the canvas only while a mode is on, with at most one primary action.
 */
export function ModeBar(props) {
  const o = options('ModeBar', props, {
    title: is.string().required,
    hint: is.string(),
    actions: is.children().required,
  })
  return el(
    'div',
    { class: 'ui-mode-bar', role: 'region', 'aria-label': o.title },
    el('strong', { class: 'ui-mode-bar__title' }, o.title),
    o.hint
      ? el('span', { class: 'ui-mode-bar__hint', role: 'status' }, o.hint)
      : null,
    el('div', { class: 'ui-mode-bar__actions' }, ...o.actions),
  )
}

/**
 * Files kept in a library (a model, a motion): one row each with an icon,
 * the name, a detail line and an optional delete button. A row with
 * `onSelect` is a toggle button; `selected` marks the one whose settings are
 * open. `empty` shows when there are none.
 */
export function FileList(props) {
  const o = options('FileList', props, {
    label: is.string().required,
    items: is.array().required,
    empty: is.string('파일이 없습니다.'),
  })
  if (!o.items.length) return el('p', { class: 'ui-file-list__empty' }, o.empty)
  return el(
    'ul',
    { class: 'ui-file-list', 'aria-label': o.label },
    ...o.items.map((item) => {
      const i = options('FileList.item', item, {
        name: is.string().required,
        icon: is.string().required,
        detail: is.string(),
        removeLabel: is.string(),
        removeIcon: is.oneOf(['delete', 'close'], 'delete'),
        onRemove: is.func(),
        onSelect: is.func(),
        selected: is.boolean(),
        key: is.string(),
      })
      invariant(
        !i.onRemove || i.removeLabel,
        'FileList',
        'onRemove에는 removeLabel이 필요합니다.',
      )
      const text = el(
        'span',
        { class: 'ui-file-list__text' },
        el('span', { class: 'ui-file-list__name' }, i.name),
        i.detail
          ? el('span', { class: 'ui-file-list__detail' }, i.detail)
          : null,
      )
      const body = i.onSelect
        ? el(
            'button',
            {
              type: 'button',
              class: 'ui-file-list__select',
              title: i.name,
              'aria-pressed': String(!!i.selected),
              'data-key': i.key && i.key + '-select',
              onclick: () => i.onSelect(),
            },
            Icon(i.icon, 'sm'),
            text,
          )
        : [Icon(i.icon, 'sm'), text]
      return el(
        'li',
        {
          class: cx(
            'ui-file-list__item',
            i.onSelect && 'ui-file-list__item--selectable',
            i.selected && 'ui-file-list__item--selected',
          ),
        },
        ...[body].flat(),
        i.onRemove
          ? IconButton({
              icon: i.removeIcon,
              label: i.removeLabel,
              size: 'sm',
              key: i.key,
              onClick: i.onRemove,
            })
          : null,
      )
    }),
  )
}

/**
 * A short ordered list the operator edits in place. Every row has the same
 * drag handle and delete button: drag a row by its handle to insert it at
 * another place (Esc cancels), or press ↑/↓ on the handle to move it one
 * place. An add menu appends to the end. The list owns how rows move and how
 * many fit; `onChange(next, op)` gives the new values and the operation —
 * `{ type: 'move', from, to }`, `{ type: 'remove', index }` or
 * `{ type: 'add', value }` — so a view either stores the list or sends the
 * operation to its own command.
 *
 * A row is one `control`, or a `title` line above several `children` rows
 * when each item has settings of its own. `name` names a row for its
 * buttons. `ordered: false` says the order does not matter: rows then have
 * neither numbers nor handles.
 */
export function OrderedList(props) {
  const o = options('OrderedList', props, {
    label: is.string().required,
    items: is.array().required,
    onChange: is.func().required,
    key: is.string(),
    ordered: is.boolean(true),
    limit: is.number(Infinity),
    // False when rows only change places.
    removable: is.boolean(true),
    empty: is.string('항목이 없습니다.'),
    add: is.any(),
  })
  const items = o.items.map((item) =>
    options('OrderedList.item', item, {
      value: is.any(),
      name: is.string(),
      control: is.node(),
      title: is.string(),
      children: is.children(),
    }),
  )
  const titled = items.some((i) => i.title !== undefined)
  invariant(
    items.every((i) =>
      titled
        ? i.title !== undefined && !i.control
        : i.control && !i.children.length,
    ),
    'OrderedList',
    '항목은 모두 control 하나를 갖거나, 모두 title과 children을 갖습니다.',
  )
  const values = items.map((i) => i.value)
  const full = values.length >= o.limit
  const sortable = o.ordered && items.length > 1
  const keyOf = (i, part) => o.key && o.key + '-' + i + '-' + part
  const emit = (op) => {
    const next = [...values]
    if (op.type === 'move') next.splice(op.to, 0, ...next.splice(op.from, 1))
    if (op.type === 'remove') next.splice(op.index, 1)
    if (op.type === 'add') next.push(op.value)
    o.onChange(next, op)
  }
  // The view re-renders after a move; giving the focused handle the key of
  // its new place keeps focus on the row that moved.
  const move = (handle, from, to) => {
    if (to === from || to < 0 || to >= items.length) return
    if (o.key) handle.dataset.key = keyOf(to, 'handle')
    emit({ type: 'move', from, to })
  }
  const list = el('ol', {
    class: 'ui-ordered-list__items',
    'aria-label': o.label,
  })
  const rows = []

  function drag(e, from) {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.focus({ preventScroll: true })
    handle.setPointerCapture(e.pointerId)
    const row = rows[from]
    const startY = e.clientY
    const rects = rows.map((r) => r.getBoundingClientRect())
    let slot = from
    list.classList.add('ui-ordered-list__items--dragging')
    row.classList.add('ui-ordered-list__item--lifted')
    // A line in the gap the row would drop into; none where it already is.
    const mark = () => {
      const moved = slot !== from && slot !== from + 1
      rows.forEach((r, k) => {
        r.classList.toggle(
          'ui-ordered-list__item--drop-before',
          moved && k === slot,
        )
        r.classList.toggle(
          'ui-ordered-list__item--drop-after',
          moved && slot === rows.length && k === rows.length - 1,
        )
      })
    }
    const follow = (ev) => {
      row.style.transform = 'translateY(' + (ev.clientY - startY) + 'px)'
      const at = rects.findIndex((r) => ev.clientY < r.top + r.height / 2)
      slot = at < 0 ? rects.length : at
      mark()
    }
    // Ends the drag; `to` is where the row goes, or null when cancelled.
    const end = (to) => {
      handle.removeEventListener('pointermove', follow)
      handle.removeEventListener('pointerup', drop)
      handle.removeEventListener('pointercancel', cancel)
      handle.removeEventListener('keydown', escape)
      row.style.transform = ''
      list.classList.remove('ui-ordered-list__items--dragging')
      row.classList.remove('ui-ordered-list__item--lifted')
      slot = from
      mark()
      if (to !== null) move(handle, from, to)
    }
    const drop = () => end(slot > from ? slot - 1 : slot)
    const cancel = () => end(null)
    const escape = (ev) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      cancel()
    }
    handle.addEventListener('pointermove', follow)
    handle.addEventListener('pointerup', drop)
    handle.addEventListener('pointercancel', cancel)
    handle.addEventListener('keydown', escape)
  }

  items.forEach((item, i) => {
    const n = i + 1
    const name = item.name ?? o.label + ' ' + n + '번'
    let handle = null
    if (sortable) {
      handle = IconButton({
        icon: 'grip',
        label: name + ' 순서 옮기기',
        size: 'sm',
        key: keyOf(i, 'handle'),
      })
      handle.classList.add('ui-ordered-list__handle')
      handle.addEventListener('pointerdown', (e) => drag(e, i))
      handle.addEventListener('keydown', (e) => {
        const step = { ArrowUp: -1, ArrowDown: 1 }[e.key]
        if (!step || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return
        // The arrow is this row's move, not a page shortcut (the studio
        // nudges the selection with arrows).
        e.preventDefault()
        e.stopPropagation()
        move(handle, i, i + step)
      })
    }
    const remove = o.removable && IconButton({
      icon: 'delete',
      label: name + ' 삭제',
      size: 'sm',
      key: keyOf(i, 'delete'),
      onClick: () => emit({ type: 'remove', index: i }),
    })
    const row = titled
      ? el(
          'li',
          { class: 'ui-ordered-list__item ui-ordered-list__item--titled' },
          el(
            'div',
            { class: 'ui-ordered-list__header' },
            handle,
            el('span', { class: 'ui-ordered-list__title' }, item.title),
            remove || null,
          ),
          el('div', { class: 'ui-ordered-list__body' }, ...item.children),
        )
      : el(
          'li',
          { class: 'ui-ordered-list__item' },
          handle,
          sortable &&
            el(
              'span',
              { class: 'ui-ordered-list__marker', 'aria-hidden': 'true' },
              String(n),
            ),
          item.control,
          remove || null,
        )
    rows.push(row)
    list.append(row)
  })
  let add = null
  if (o.add) {
    const a = options('OrderedList.add', o.add, {
      label: is.string().required,
      items: is.func(),
      choose: is.func(),
      empty: is.string(),
    })
    invariant(!!a.items !== !!a.choose, 'OrderedList', 'items와 choose 중 하나만 지정합니다.')
    add = full
      ? el(
          'p',
          { class: 'ui-ordered-list__note' },
          '최대 ' + o.limit + '개까지 넣을 수 있습니다.',
        )
      : a.choose ? Button({
          label: a.label,
          icon: 'add',
          size: 'sm',
          variant: 'ghost',
          key: o.key && o.key + '-add',
          onClick: () => a.choose(value => emit({ type: 'add', value })),
        })
      : Menu({
          trigger: Button({
            label: a.label,
            icon: 'add',
            size: 'sm',
            variant: 'ghost',
            key: o.key && o.key + '-add',
          }),
          label: a.label,
          width: 'md',
          placement: 'bottom-start',
          empty: a.empty,
          items: () =>
            a.items().map((entry) => ({
              label: entry.label,
              onSelect: () => emit({ type: 'add', value: entry.value }),
            })),
        }).element
  }
  return el(
    'div',
    { class: 'ui-ordered-list' },
    rows.length ? list : el('p', { class: 'ui-ordered-list__empty' }, o.empty),
    add,
  )
}

// `size: 'stage'` fills a large area with one tall subject (a character
// being made) instead of sitting beside a panel's title.
const previewSizes = Object.freeze({
  panel: [192, 192],
  stage: [1280, 1600],
})
export function ObjectPreview(props) {
  const o = options('ObjectPreview', props, {
    label: is.string().required,
    onOrbit: is.func(),
    size: is.oneOf(Object.keys(previewSizes), 'panel'),
  })
  const hint = o.onOrbit && '드래그하거나 방향키를 눌러 모델을 돌려보세요.'
  const [width, height] = previewSizes[o.size]
  const canvas = el('canvas', {
    class: cx('ui-object-preview', 'ui-object-preview--' + o.size),
    role: 'img',
    'aria-label': o.label,
    'aria-description': hint,
    title: hint,
    tabindex: o.onOrbit ? 0 : null,
    width,
    height,
    hidden: true,
  })
  if (o.onOrbit) turnBy(canvas, o.onOrbit)
  return canvas
}

/**
 * A clear sheet over a subject the 3D canvas itself draws: dragging and the
 * arrow keys turn it, the wheel comes closer and a double click faces it again.
 */
export function Turntable(props) {
  const o = options('Turntable', props, {
    label: is.string().required,
    onOrbit: is.func().required,
    onZoom: is.func().required,
    onReset: is.func().required,
    className: is.string(),
  })
  const sheet = el('div', {
    class: cx('ui-turntable', viewClass('Turntable', o.className)),
    role: 'img',
    'aria-label': o.label,
    'aria-description': '드래그하거나 방향키를 누르면 돌아갑니다.',
    tabindex: 0,
    ondblclick: o.onReset,
  })
  turnBy(sheet, o.onOrbit)
  sheet.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      o.onZoom(Math.exp(-Math.max(-200, Math.min(200, e.deltaY)) * 0.002))
    },
    { passive: false },
  )
  return sheet
}

/** Drags and arrow keys on `node` as turns, in radians. */
function turnBy(node, onOrbit) {
  let drag = null
  node.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return
    node.setPointerCapture(e.pointerId)
    node.focus({ preventScroll: true })
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY }
  })
  node.addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return
    onOrbit(
      ((e.clientX - drag.x) / node.clientWidth) * 2 * Math.PI,
      (-(e.clientY - drag.y) / node.clientHeight) * Math.PI,
    )
    drag.x = e.clientX
    drag.y = e.clientY
  })
  node.addEventListener('lostpointercapture', (e) => {
    if (drag?.id === e.pointerId) drag = null
  })
  node.addEventListener('keydown', (e) => {
    const step = Math.PI / 12
    const delta = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    }[e.key]
    if (!delta) return
    e.preventDefault()
    e.stopPropagation()
    onOrbit(...delta)
  })
}

/** A real page at a fixed viewport size. Fit the frame, not its contents. */
export function DevicePreview(props) {
  const o = options('DevicePreview', props, {
    label: is.string().required,
    src: is.string().required,
    device: is.oneOf(['desktop', 'mobile', 'fluid']).required,
  })
  const url = new URL(o.src, location.href)
  invariant(
    url.origin === location.origin && url.protocol === location.protocol,
    'DevicePreview',
    '같은 사이트의 미리보기 주소가 필요합니다.',
  )
  const [width, height] = o.device === 'mobile' ? [390, 844] : [1280, 800]
  const frame = el('iframe', {
    class: 'ui-device-preview__frame',
    title: o.label,
    src: url.href,
    width,
    height,
    referrerpolicy: 'no-referrer',
  })
  const element = el('div', { class: 'ui-device-preview' }, frame)
  if (o.device === 'fluid') {
    element.classList.add('ui-device-preview--fluid')
    return Object.freeze({ element, dispose: () => frame.remove() })
  }
  const fit = new ResizeObserver(([entry]) => {
    const rect = entry.contentRect
    const scale = Math.min(1, rect.width / width, rect.height / height)
    frame.style.setProperty('--preview-scale', scale)
  })
  fit.observe(element)
  return Object.freeze({
    element,
    sent(event) {
      return (
        event.origin === location.origin &&
        !!event.source &&
        event.source === frame.contentWindow
      )
    },
    dispose() {
      fit.disconnect()
      frame.remove()
    },
  })
}
