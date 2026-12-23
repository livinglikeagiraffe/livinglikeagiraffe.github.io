import { el, cx } from './dom.js'
import { Button } from './button.js'
import { Picture } from './picture.js'
import { Icon } from './icon.js'
import { toast } from './feedback.js'
import { options, is, invariant, viewClass } from './contract.js'

// Form controls share one commit model so every view behaves the same:
//   • typing previews or validates (`onInput`), leaving commits (`onCommit`)
//   • Enter leaves a single-line field, Escape restores the last saved value
//   • an invalid value shows its reason under the field and is never committed
// Each control takes a stable `key` so renderKeepingFocus() can restore focus
// and caret after a panel re-renders.

const FIELD_SIZES = ['sm', 'md', 'lg']

function errorSlot() {
  return el('small', { class: 'ui-field-error', role: 'alert', hidden: true })
}

function showProblem(node, slot, problem) {
  slot.textContent = problem || ''
  slot.hidden = !problem
  node.toggleAttribute('aria-invalid', !!problem)
}

/**
 * Single-line text input.
 * `appearance: 'title'` renders an inline-editable heading (inspector names).
 */
export function TextInput(props) {
  const o = options('TextInput', props, {
    label: is.string().required,
    value: is.string(''),
    key: is.string(),
    name: is.string(),
    type: is.oneOf(['text', 'url', 'password', 'search', 'email'], 'text'),
    placeholder: is.string(),
    autocomplete: is.string(),
    required: is.boolean(),
    size: is.oneOf(FIELD_SIZES, 'md'),
    appearance: is.oneOf(['default', 'title'], 'default'),
    icon: is.string(),
    validate: is.func(),
    onInput: is.func(),
    onCommit: is.func(),
    className: is.string(),
  })
  const input = el('input', {
    class: 'ui-input__control',
    type: o.type,
    name: o.name,
    'data-key': o.key,
    'aria-label': o.label,
    placeholder: o.placeholder,
    autocomplete: o.autocomplete,
    required: o.required,
    spellcheck: 'false',
  })
  input.value = o.value
  const slot = errorSlot()
  input.addEventListener('input', () => {
    showProblem(input, slot, o.validate?.(input.value))
    o.onInput?.(input.value)
  })
  if (o.onCommit) {
    input.addEventListener('change', () => {
      const problem = o.validate?.(input.value)
      showProblem(input, slot, problem)
      if (problem) return
      o.onCommit(o.type === 'text' ? input.value.trim() : input.value)
    })
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur()
      if (e.key === 'Escape') {
        input.value = o.value
        showProblem(input, slot, null)
        input.blur()
      }
    })
  }
  return el(
    'div',
    {
      class: cx(
        'ui-input',
        'ui-input--' + o.size,
        o.appearance === 'title' && 'ui-input--title',
        o.icon && 'ui-input--with-icon',
        viewClass('TextInput', o.className),
      ),
    },
    el(
      'div',
      { class: 'ui-input__box' },
      o.icon ? Icon(o.icon, 'sm') : null,
      input,
    ),
    slot,
  )
}

/** Multi-line text. Commits when the field loses focus. */
export function TextArea(props) {
  const o = options('TextArea', props, {
    label: is.string().required,
    value: is.string(''),
    key: is.string(),
    rows: is.number(4),
    placeholder: is.string(),
    validate: is.func(),
    onCommit: is.func().required,
  })
  const area = el('textarea', {
    class: 'ui-textarea__control',
    'data-key': o.key,
    'aria-label': o.label,
    rows: o.rows,
    placeholder: o.placeholder,
    spellcheck: 'true',
  })
  area.value = o.value
  const slot = errorSlot()
  area.addEventListener('input', () =>
    showProblem(area, slot, o.validate?.(area.value)),
  )
  area.addEventListener('change', () => {
    const problem = o.validate?.(area.value)
    showProblem(area, slot, problem)
    if (!problem) o.onCommit(area.value)
  })
  return el('div', { class: 'ui-textarea' }, area, slot)
}

/**
 * Numeric input with an optional axis before it (X, Y) or unit after (°, W).
 * It shows two decimals; the value keeps its own precision until edited.
 */
export function NumberInput(props) {
  const o = options('NumberInput', props, {
    label: is.string().required,
    value: is.number().required,
    key: is.string(),
    prefix: is.string(),
    suffix: is.string(),
    step: is.number(0.25),
    min: is.number(),
    max: is.number(),
    onCommit: is.func().required,
  })
  const input = el('input', {
    class: 'ui-number__control',
    type: 'number',
    'data-key': o.key,
    'aria-label': o.label,
    step: o.step,
    min: o.min,
    max: o.max,
    inputmode: 'decimal',
  })
  const shown = String(Number(o.value.toFixed(2)))
  input.value = shown
  // A value the field cannot take is replaced, and a toast says why, so the
  // number shown never changes silently.
  input.addEventListener('change', () => {
    const typed = Number(input.value)
    if (input.value === '' || !Number.isFinite(typed)) {
      input.value = shown
      toast(
        o.label + ': 숫자를 입력하세요. 이전 값(' + shown + ')을 유지합니다.',
      )
      return
    }
    let v = typed
    if (o.min != null) v = Math.max(o.min, v)
    if (o.max != null) v = Math.min(o.max, v)
    if (v !== typed) {
      input.value = String(v)
      toast(
        o.label +
          ': ' +
          [o.min ?? '', o.max ?? ''].join('~') +
          ' 범위라 ' +
          v +
          '(으)로 맞췄습니다.',
      )
    }
    o.onCommit(v)
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur()
    if (e.key === 'Escape') {
      input.value = shown
      input.blur()
    }
  })
  return el(
    'label',
    { class: 'ui-number' },
    o.prefix
      ? el(
          'span',
          { class: 'ui-number__prefix', 'aria-hidden': 'true' },
          o.prefix,
        )
      : null,
    input,
    o.suffix
      ? el(
          'span',
          { class: 'ui-number__suffix', 'aria-hidden': 'true' },
          o.suffix,
        )
      : null,
  )
}

/**
 * Range slider. `onInput` previews while dragging; `onCommit` records once.
 * With `exact` the value beside it is a field to type into, in the slider's
 * own units: `{ label, unit, min, max, step, key }`. It may reach further
 * than the slider when only the common range is worth dragging through.
 */
export function Slider(props) {
  const o = options('Slider', props, {
    label: is.string().required,
    value: is.number().required,
    min: is.number().required,
    max: is.number().required,
    step: is.number(1),
    key: is.string(),
    format: is.func(() => String),
    exact: is.any(),
    onInput: is.func(),
    onCommit: is.func().required,
  })
  invariant(o.min < o.max, 'Slider', 'min은 max보다 작아야 합니다.')
  const range = el('input', {
    class: 'ui-slider__control',
    type: 'range',
    'data-key': o.key,
    'aria-label': o.label,
    min: o.min,
    max: o.max,
    step: o.step,
  })
  range.value = String(o.value)
  const exact =
    o.exact &&
    options('Slider.exact', o.exact, {
      label: is.string().required,
      unit: is.string(''),
      min: is.number(o.min),
      max: is.number(o.max),
      step: is.number(o.step),
      key: is.string(),
    })
  const digits = (exact && String(exact.step).split('.')[1]?.length) || 0
  const field =
    exact &&
    NumberInput({
      label: exact.label,
      suffix: exact.unit,
      key: exact.key,
      min: exact.min,
      max: exact.max,
      step: exact.step,
      value: Number(o.value.toFixed(digits)),
      onCommit: o.onCommit,
    })
  const out = exact
    ? el('div', { class: 'ui-slider__exact' }, field)
    : el('output', { class: 'ui-slider__value' }, o.format(o.value))
  const say = (v) => {
    if (exact)
      field.querySelector('input').value = String(Number(v.toFixed(digits)))
    else out.textContent = o.format(v)
  }
  const paint = () =>
    range.style.setProperty(
      '--fill',
      ((Number(range.value) - o.min) / (o.max - o.min)) * 100 + '%',
    )
  paint()
  range.addEventListener('input', () => {
    const v = Number(range.value)
    say(v)
    paint()
    o.onInput?.(v)
  })
  range.addEventListener('change', () => o.onCommit(Number(range.value)))
  return el('div', { class: 'ui-slider' }, range, out)
}

/** Native select with design-system styling. */
export function Select(props) {
  const o = options('Select', props, {
    label: is.string().required,
    value: is.string().required,
    options: is.array().required,
    key: is.string(),
    size: is.oneOf(FIELD_SIZES, 'md'),
    onChange: is.func().required,
  })
  // Options with the same `group` sit together under that heading; options
  // without one stay where they are.
  const groups = new Map()
  const children = []
  for (const item of o.options) {
    invariant(
      item &&
        typeof item.value === 'string' &&
        typeof item.label === 'string' &&
        (item.group === undefined || typeof item.group === 'string'),
      'Select',
      'options의 각 항목은 { value, label, group? } 문자열이어야 합니다.',
    )
    const option = el(
      'option',
      { value: item.value, disabled: !!item.disabled },
      item.label,
    )
    if (item.group === undefined) {
      children.push(option)
      continue
    }
    if (!groups.has(item.group)) {
      const group = el('optgroup', { label: item.group })
      groups.set(item.group, group)
      children.push(group)
    }
    groups.get(item.group).append(option)
  }
  const node = el(
    'select',
    { class: 'ui-select__control', 'data-key': o.key, 'aria-label': o.label },
    ...children,
  )
  node.value = o.value
  node.addEventListener('change', () => o.onChange(node.value))
  return el(
    'div',
    { class: cx('ui-select', 'ui-select--' + o.size) },
    node,
    Icon('chevron-down', 'sm'),
  )
}

/** Mutually exclusive choice between two to five short options. */
export function Segmented(props) {
  const o = options('Segmented', props, {
    label: is.string().required,
    value: is.string().required,
    options: is.array().required,
    key: is.string(),
    size: is.oneOf(['sm', 'md'], 'md'),
    onChange: is.func().required,
  })
  invariant(
    o.options.length >= 1 && o.options.length <= 5,
    'Segmented',
    '선택지는 1~5개입니다. 더 많으면 Select를 쓰세요.',
  )
  return el(
    'div',
    {
      class: cx('ui-segmented', 'ui-segmented--' + o.size),
      role: 'radiogroup',
      'aria-label': o.label,
    },
    ...o.options.map(({ value, label }) =>
      el(
        'button',
        {
          type: 'button',
          role: 'radio',
          class: 'ui-segmented__option',
          'data-key': (o.key || o.label) + ':' + value,
          'aria-checked': String(value === o.value),
          onclick: () => value !== o.value && o.onChange(value),
        },
        label,
      ),
    ),
  )
}

/**
 * Color swatches. 'original' means "keep the model's own color".
 * With `allowCustom`, a native color picker previews while it moves.
 */
export function SwatchPicker(props) {
  const o = options('SwatchPicker', props, {
    label: is.string().required,
    value: is.string().required,
    colors: is.array().required,
    key: is.string('color'),
    allowCustom: is.boolean(),
    customLabel: is.string('직접 고른 색'),
    customFallback: is.string('#ac7958'),
    onPreview: is.func(),
    onChange: is.func().required,
  })
  const group = el(
    'div',
    { class: 'ui-swatches', role: 'radiogroup', 'aria-label': o.label },
    ...o.colors.map((c) => {
      const original = c === 'original'
      return el('button', {
        type: 'button',
        role: 'radio',
        class: cx('ui-swatch', original && 'ui-swatch--original'),
        'data-key': o.key + ':' + c,
        'aria-checked': String(o.value === c),
        'aria-label': original ? '원본 색' : c,
        title: original ? '원본 색' : c,
        style: original ? null : '--swatch:' + c,
        onclick: () => o.onChange(c),
      })
    }),
  )
  if (o.allowCustom) {
    const custom = el('input', {
      type: 'color',
      class: 'ui-swatch ui-swatch--custom',
      'data-key': o.key + ':custom',
      'aria-label': o.customLabel,
      title: o.customLabel,
      'data-on': String(o.value !== 'original' && !o.colors.includes(o.value)),
    })
    custom.value = o.value === 'original' ? o.customFallback : o.value
    custom.addEventListener('input', () => o.onPreview?.(custom.value))
    custom.addEventListener('change', () => o.onChange(custom.value))
    group.append(custom)
  }
  return group
}

/**
 * A two-state switch such as "꿈틀거림". Keeps its own pressed state. `wide`
 * fills a panel's width with the switch at its end, level with other values.
 */
export function Toggle(props) {
  const o = options('Toggle', props, {
    key: is.string(),
    label: is.string().required,
    pressed: is.boolean(),
    icon: is.string(),
    hint: is.string(),
    wide: is.boolean(),
    onChange: is.func().required,
  })
  let pressed = o.pressed
  const node = el(
    'button',
    {
      type: 'button',
      class: cx('ui-toggle', o.wide && 'ui-toggle--wide'),
      'data-key': o.key,
      'aria-pressed': String(pressed),
      title: o.hint,
      onclick: () => {
        pressed = !pressed
        node.setAttribute('aria-pressed', String(pressed))
        o.onChange(pressed)
      },
    },
    o.icon ? Icon(o.icon, 'sm') : null,
    el('span', {}, o.label),
    el('span', { class: 'ui-toggle__track', 'aria-hidden': 'true' }),
  )
  return node
}

/** A visible label above a control, with optional help text. */
export function Field(props) {
  const o = options('Field', props, {
    label: is.string().required,
    control: is.node().required,
    hint: is.string(),
  })
  return el(
    'label',
    { class: 'ui-field' },
    el('span', { class: 'ui-field__label' }, o.label),
    o.control,
    o.hint ? el('small', { class: 'ui-field__hint' }, o.hint) : null,
  )
}

/**
 * A choice between a few options that each need more than a word to show,
 * such as two conflicting values. Renders a fieldset of selectable cards.
 */
export function RadioCards(props) {
  const o = options('RadioCards', props, {
    legend: is.string().required,
    name: is.string().required,
    value: is.string(),
    options: is.array().required,
    onChange: is.func().required,
  })
  return el(
    'fieldset',
    { class: 'ui-radio-cards' },
    el('legend', { class: 'ui-radio-cards__legend' }, o.legend),
    el(
      'div',
      { class: 'ui-radio-cards__options' },
      ...o.options.map((item) => {
        const i = options('RadioCards.option', item, {
          value: is.string().required,
          title: is.string().required,
          content: is.content(),
        })
        const input = el('input', {
          type: 'radio',
          class: 'ui-radio-cards__input',
          name: o.name,
          value: i.value,
          checked: i.value === o.value,
          onchange: () => o.onChange(i.value),
        })
        return el(
          'label',
          { class: 'ui-radio-cards__option' },
          input,
          el('span', { class: 'ui-radio-cards__title' }, i.title),
          i.content
            ? el('span', { class: 'ui-radio-cards__content' }, i.content)
            : null,
        )
      }),
    ),
  )
}

/**
 * Things chosen by how they look: rooms, furniture, a model, clothes, motions.
 * `mode` says what a press does — `pick` acts at once and marks nothing,
 * `open` shows what was pressed elsewhere and marks it as the current one,
 * `one` keeps a single choice, `many` turns each on or off. `size` follows how
 * much there is to see, `shape` what is pictured.
 */
export function AssetGrid(props) {
  const o = options('AssetGrid', props, {
    label: is.string().required,
    items: is.array().required,
    mode: is.oneOf(['pick', 'open', 'one', 'many']).required,
    size: is.oneOf(['sm', 'md', 'lg'], 'sm'),
    shape: is.oneOf(['square', 'portrait', 'landscape'], 'square'),
    key: is.string(),
    onPick: is.func().required,
  })
  const role = { one: 'radio', many: 'checkbox' }[o.mode] ?? null
  return el(
    'div',
    {
      class: cx(
        'ui-asset-grid',
        'ui-asset-grid--' + o.size,
        'ui-asset-grid--' + o.shape,
      ),
      role: o.mode === 'one' ? 'radiogroup' : 'group',
      'aria-label': o.label,
    },
    ...o.items.map((item) => {
      const i = options('AssetGrid.item', item, {
        value: is.string().required,
        label: is.string().required,
        hint: is.string(),
        icon: is.string().required,
        picture: is.any(),
        selected: is.boolean(),
        disabled: is.boolean(),
      })
      const node = el(
        'button',
        {
          type: 'button',
          class: 'ui-asset-grid__item',
          role,
          title: i.label,
          'aria-label': i.label,
          'aria-description': i.hint,
          'aria-checked': role && String(i.selected),
          'aria-current': o.mode === 'open' && i.selected ? 'true' : null,
          'data-key': o.key && o.key + ':' + i.value,
          onclick: () => o.onPick(i.value, !i.selected),
        },
        Picture('ui-asset-grid__picture', i.picture, i.icon),
        el('span', { class: 'ui-asset-grid__label' }, i.label),
        i.hint ? el('span', { class: 'ui-asset-grid__hint' }, i.hint) : null,
        i.selected && role
          ? el(
              'span',
              { class: 'ui-asset-grid__check', 'aria-hidden': 'true' },
              Icon('check', 'xs'),
            )
          : null,
      )
      node.disabled = i.disabled
      return node
    }),
  )
}

/**
 * Narrows what is shown below to one kind. The choices wrap and may say how
 * many each would show; use Segmented for a setting that is saved.
 */
export function Chips(props) {
  const o = options('Chips', props, {
    label: is.string().required,
    value: is.string().required,
    options: is.array().required,
    key: is.string(),
    onChange: is.func().required,
  })
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }
  const row = el(
    'div',
    { class: 'ui-chips', role: 'radiogroup', 'aria-label': o.label },
    ...o.options.map((option) => {
      const c = options('Chips.option', option, {
        value: is.string().required,
        label: is.string().required,
        count: is.number(),
      })
      const on = c.value === o.value
      return el(
        'button',
        {
          type: 'button',
          role: 'radio',
          class: 'ui-chips__chip',
          'data-key': (o.key ?? o.label) + ':' + c.value,
          'aria-checked': String(on),
          'aria-label': c.label,
          tabindex: on ? '0' : '-1',
          onclick: () => !on && o.onChange(c.value),
        },
        c.label,
        c.count == null
          ? null
          : el('span', { class: 'ui-chips__count' }, String(c.count)),
      )
    }),
  )
  row.addEventListener('keydown', (e) => {
    if (!step[e.key]) return
    e.preventDefault()
    e.stopPropagation()
    const at = o.options.findIndex((c) => c.value === o.value)
    const next = (at + step[e.key] + o.options.length) % o.options.length
    row.children[next].focus()
    o.onChange(o.options[next].value)
  })
  return row
}

/**
 * Opens the file picker and hands one chosen file to `onFile`. Looks like a
 * Button; the native file input stays hidden and is reset after each pick, so
 * choosing the same file again uploads it again.
 */
export function FileButton(props) {
  const o = options('FileButton', props, {
    label: is.string().required,
    accept: is.string().required,
    onFile: is.func().required,
    icon: is.string('upload'),
    variant: is.oneOf(['primary', 'soft', 'secondary', 'ghost'], 'secondary'),
    size: is.oneOf(['sm', 'md'], 'sm'),
    wide: is.boolean(),
    disabled: is.boolean(),
    key: is.string(),
  })
  const input = el('input', {
    type: 'file',
    accept: o.accept,
    class: 'sr-only',
    tabindex: '-1',
    'aria-hidden': 'true',
  })
  input.addEventListener('change', () => {
    const [file] = input.files
    input.value = ''
    if (file) o.onFile(file)
  })
  const button = Button({
    label: o.label,
    icon: o.icon,
    variant: o.variant,
    size: o.size,
    wide: o.wide,
    disabled: o.disabled,
    key: o.key,
    onClick: () => input.click(),
  })
  return el('span', { class: 'ui-file-button' }, button, input)
}

/** File picker and drop target share the same single-file submission path. */
export function FileDrop(props) {
  const o = options('FileDrop', props, {
    label: is.string().required,
    description: is.string().required,
    accept: is.string().required,
    onFile: is.func().required,
    onError: is.func().required,
    disabled: is.boolean(),
  })
  const submit = (files) => {
    if (o.disabled || !files.length) return
    if (files.length !== 1) return o.onError('파일 하나를 선택하세요.')
    o.onFile(files[0])
  }
  const input = el('input', {
    type: 'file',
    accept: o.accept,
    class: 'sr-only',
    disabled: o.disabled,
  })
  input.onchange = () => {
    submit(input.files)
    input.value = ''
  }
  return el(
    'label',
    {
      class: 'ui-file-drop',
      ondragover: (e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = o.disabled ? 'none' : 'copy'
      },
      ondrop: (e) => {
        e.preventDefault()
        submit(e.dataTransfer.files)
      },
    },
    input,
    el('span', { class: 'ui-file-drop__icon' }, Icon('upload', 'lg')),
    el('strong', {}, o.label),
    el('small', {}, o.description),
  )
}
