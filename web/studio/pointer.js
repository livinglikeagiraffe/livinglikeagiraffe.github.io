import { snapping } from './commands/index.js'
import * as ops from './edit-ops.js'

// Canvas gestures turned into commands. canvas.js knows how far something was
// dragged; what that means for the draft is decided by the commands named
// here, and what a click means by the current mode (see modes.js).

/**
 * `toolbar` floats over the selection and `heightHandle(onGrab)` makes the
 * handle beside it. `onLightMoved(position)` follows a
 * light while it is dragged.
 */
export function pointerInput(editor, { toolbar, heightHandle, onLightMoved }) {
  const { draft, modes, stage, state } = editor
  const find = (list, id) => ops.find(draft.layout, list, id)
  const selected = (type) =>
    state.selection.type === type ? state.selection.id : null
  return Object.freeze({
    toolbar,
    heightHandle,
    layout: () => draft.layout,
    light: editor.lights.find,
    isSource: editor.lights.isSource,
    character: (id) => find('characters', id),
    modelRoot: stage.modelRoot,
    fits: (e) => snapping(state, e),
    floorHeight: stage.floorHeight,
    /** A press on nothing lets go of the selection, one scope at a time. */
    select: (selection) =>
      selection
        ? // From the whole world, a press on a room goes there.
          editor.select(selection, {
            frame: selection.type === 'room' && !!selected('world'),
          })
        : editor.leave(),

    // ---- Modes ----
    resting: () => modes.idle,
    press: modes.press,
    hover: modes.hover,

    // ---- While dragging ----
    dragging: stage.dragging,
    itemMoved: stage.refreshPortrait,
    characterMoving: stage.moveGuide,
    lightTool: () => (modes.idle ? state.get('lightTool') : null),
    previewLight(id, values) {
      editor.lights.set(id, values, true)
      if (values.position) onLightMoved(values.position)
    },
    previewSpot: (id, position) =>
      editor.content.patchSpot(id, { position }, true),
    // Only the selected character shows its route's points.
    routePointAt: (at) =>
      modes.idle && selected('character') ? stage.routePointAt(at) : -1,
    routePointMove: (index, at, e) =>
      editor.routes.dragPoint(selected('character'), index, at, e),
    /** A cancelled drag: the scene goes back to what is recorded. */
    revert() {
      editor.routes.forgetPoint()
      draft.settle()
      stage.show(draft.layout)
      const light = selected('light') && editor.lights.find(selected('light'))
      if (light) onLightMoved(light.position)
    },

    // ---- When let go ----
    commitItem: editor.items.place,
    commitCharacter: editor.characters.place,
    commitLight: (id, values) => editor.lights.set(id, values),
    commitSpot: (id, position) => editor.content.patchSpot(id, { position }),
    routePointDrop: editor.routes.dropPoint,
  })
}
