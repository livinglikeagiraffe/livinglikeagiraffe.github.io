import { Autosave } from './autosave.js'
import { EditHistory } from './history.js'

// The draft: what is recorded, what is shown and what is stored. Nothing else
// in the studio holds a copy of the layout or decides when to save it.
//
//   change(edit)   records one edit, shows it and schedules a save
//   preview(edit)  shows `edit` on top of the recorded draft and keeps nothing
//   settle()       drops a preview that ended without an edit
//
// `context` travels with each edit (the studio passes its selection), and undo
// hands back the one from before the edit it reverts.

/**
 * `store(revision, layout)` saves and returns the server's new record.
 * `onShow({ preview, lights })` runs whenever the shown layout changed;
 * `onSave(state)` whenever saving moved on.
 */
export function createDraft(
  record,
  { store, onShow = () => {}, onSave = () => {} },
) {
  const history = new EditHistory(record.layout)
  let saved = record
  let shown = history.value
  let previewing = false
  let version = 0
  let plan = () => {}

  // The server validates and reorders object fields. Compare successive local
  // submissions so flushing an unchanged draft never creates a new revision.
  let stored = JSON.stringify(shown)
  const autosave = new Autosave({
    async save() {
      const layout = history.value
      const input = JSON.stringify(layout)
      if (input === stored) return
      saved = await store(saved.id, layout)
      stored = input
    },
    onState: onSave,
  })

  function show() {
    shown = history.value
    previewing = false
    version++
    onShow({ preview: false })
  }
  function step(move, context) {
    const restored = history[move](context)
    autosave.schedule()
    show()
    return restored
  }
  return Object.freeze({
    /** What the scene and the panels show, previews included. */
    get layout() {
      return shown
    },
    /** What is recorded, without a preview in progress. */
    get recorded() {
      return history.value
    },
    /** The server's record: `id`, `model` and everything but later edits. */
    get saved() {
      return saved
    },
    /** Changes with every recorded edit, never with a preview. */
    get version() {
      return version
    },
    get previewing() {
      return previewing
    },
    /**
     * `planner(layout)` runs after every edit, kept or previewed, before it is
     * recorded: walking routes are planned round the furniture this way, so a
     * recorded draft never holds a stale plan.
     */
    planWith(planner) {
      plan = planner
    },
    change(edit, context) {
      let result
      history.change((layout) => {
        result = edit(layout)
        plan(layout)
      }, context)
      autosave.schedule()
      show()
      return result
    },
    /** `lights`: only lights change, so the scene can skip the rest. */
    preview(edit, { lights = false } = {}) {
      shown = history.value
      edit(shown)
      if (!lights) plan(shown)
      previewing = true
      onShow({ preview: true, lights })
    },
    settle() {
      if (previewing) show()
    },
    get canUndo() {
      return history.canUndo
    },
    get canRedo() {
      return history.canRedo
    },
    undo: (context) => step('undo', context),
    redo: (context) => step('redo', context),
    flush: () => autosave.flush(),
    get saveState() {
      return autosave.state
    },
    get saveError() {
      return autosave.error
    },
    /** True while closing the page would lose an edit. */
    get unsaved() {
      return (
        autosave.busy ||
        ['error', 'unauthorized', 'conflict'].includes(autosave.state)
      )
    },
  })
}
