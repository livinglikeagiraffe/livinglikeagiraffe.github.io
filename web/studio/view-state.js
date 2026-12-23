import { WORLD } from './entities.js'

// What the operator is looking at: the open area, the selection and how the
// panels are folded. It is not part of the draft, so it is neither saved nor
// undone. Everything in it is plain data; panels re-render when `version`
// changes.

/** The studio's three areas, in the order an operator meets them. */
export const areas = Object.freeze({
  scene: { label: '장면', icon: 'scene' },
  content: { label: '콘텐츠', icon: 'content' },
  library: { label: '자료실', icon: 'library' },
})

const initial = Object.freeze({
  // Text typed into the area's search field.
  query: '',
  // Foldable parts the operator opened or closed, by key. A part that is not
  // listed keeps the default its panel gives it.
  folds: Object.freeze({}),
  // Canvas dragging: fit to the grid, and what a light's handles do.
  snapping: true,
  lightTool: 'move',
  // The selected character walks its route from the start as a preview.
  routePlay: false,
  // Tab of 캐릭터 편집 and the clothing category its 의상 tab dresses.
  editorTab: 'look',
  wearCategory: null,
  // Click area switched to an external link whose address is not typed yet.
  addressing: null,
})

/** `areaOf(selection)` names the area that edits a selection. */
export function createViewState({ areaOf, onChange = () => {} }) {
  let area = 'scene'
  let selection = WORLD
  let values = initial
  // Inspector field (by data-key) that takes focus once it is on screen.
  let focus = null
  let version = 0
  const changed = () => {
    version++
    onChange()
  }
  return Object.freeze({
    get area() {
      return area
    },
    get selection() {
      return selection
    },
    get version() {
      return version
    },
    get: (key) => values[key],
    set(patch) {
      for (const key of Object.keys(patch))
        if (!(key in initial)) throw Error('알 수 없는 화면 상태: ' + key)
      if (Object.entries(patch).every(([k, v]) => values[k] === v)) return
      values = Object.freeze({ ...values, ...patch })
      changed()
    },
    /**
     * Selects `target`, or nothing (the world). The panels follow it to the
     * area that edits it. The world is what is edited while nothing is
     * selected, so choosing it stays where the operator is.
     * What belonged to the previous selection ends with it.
     */
    select(target) {
      const next = target ?? WORLD
      const same = next.type === selection.type && next.id === selection.id
      if (next.type !== WORLD.type) area = areaOf(next)
      if (!same) {
        selection = Object.freeze({ type: next.type, id: next.id })
        values = Object.freeze({
          ...values,
          routePlay: false,
          lightTool: initial.lightTool,
          addressing: null,
        })
      }
      changed()
      return !same
    },
    /** Opens an area. A selection another area edits is let go. */
    open(next) {
      if (!areas[next]) throw Error('알 수 없는 영역: ' + next)
      if (next === area) return
      area = next
      values = Object.freeze({ ...values, query: '' })
      if (areaOf(selection) !== next) selection = WORLD
      changed()
    },
    /** Draws the panels again, as when a typed value was refused. */
    refresh: changed,
    /** Asks for the focus of field `key`; `takeFocus` hands it over once. */
    focusOn(key) {
      focus = key
      changed()
    },
    takeFocus() {
      const key = focus
      focus = null
      return key
    },
    isOpen: (key, fallback) => values.folds[key] ?? fallback,
    fold(key, open) {
      if (values.folds[key] === open) return
      values = Object.freeze({
        ...values,
        folds: Object.freeze({ ...values.folds, [key]: open }),
      })
      changed()
    },
    /**
     * Opens parts so what was selected inside is seen. They stay open: a list
     * that closed the last room would move the rows under the pointer.
     */
    reveal(keys) {
      if (keys.every((key) => values.folds[key] === true)) return
      const opened = Object.fromEntries(keys.map((key) => [key, true]))
      values = Object.freeze({
        ...values,
        folds: Object.freeze({ ...values.folds, ...opened }),
      })
      changed()
    },
  })
}
