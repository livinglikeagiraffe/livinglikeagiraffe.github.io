import { Breadcrumbs, PanelHeader } from '../../ds/index.js'
import { characterInspector } from './character.js'
import { figureInspector } from './figure.js'
import { cardInspector, pageInspector, spotInspector } from './content.js'
import { itemInspector } from './item.js'
import { modelInspector, motionInspector } from './library.js'
import { lightInspector } from './light.js'
import { roomInspector, worldInspector } from './world.js'

// The right panel: one builder per entity type, looked up by the selection.
// A builder returns `{ header, body }` — `header` is what PanelHeader takes
// (this file adds where the selection sits and its picture) and `body` its
// sections. A value that replaces an inherited one passes PropertyRow's
// `override`, so every inspector marks and resets it the same way.
// To edit a new kind of object, add its type to entities.js and its builder
// here.

const inspectors = {
  world: worldInspector,
  room: roomInspector,
  item: itemInspector,
  character: characterInspector,
  light: lightInspector,
  spot: spotInspector,
  card: cardInspector,
  page: pageInspector,
  model: modelInspector,
  motion: motionInspector,
}

/** Where the selection sits: each wider scope is one click away. */
function path(editor) {
  const { entities, selection } = editor
  const wider = entities.path(selection).slice(0, -1)
  if (!wider.length) return undefined
  return Breadcrumbs({
    label: '선택 범위',
    items: [
      ...wider.map((at) => ({
        label: entities.name(at),
        key: 'crumb:' + at.type + ':' + at.id,
        onSelect: () => editor.select(at, { frame: true }),
      })),
      { label: entities.noun(selection) },
    ],
  })
}

export function inspect(editor, { portrait }) {
  const { selection, state, modes, entities } = editor
  // Only the scene has settings of its own; elsewhere something is chosen.
  if (selection.type === 'world' && state.area !== 'scene') return []
  const entity = entities.find(selection)
  const { header, body } = modes.is('create', selection.id)
    ? figureInspector(entity, editor)
    : inspectors[selection.type](entity, editor)
  return [
    PanelHeader({ path: path(editor), media: portrait, ...header }),
    ...body.filter(Boolean),
  ]
}
