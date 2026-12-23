import { Breadcrumbs, EmptyState, PanelHeader } from '../../ds/index.js'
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

// 콘텐츠 and 자료실 have no settings of their own.
const homes = {
  content: {
    icon: 'content',
    title: '방문자가 읽는 내용',
    description:
      '왼쪽에서 방 카드나 행사 페이지를 고르면 여기서 고칩니다. 카드를 끌면 둘러보는 순서가 바뀝니다.',
  },
  library: {
    icon: 'library',
    title: '모든 캐릭터가 함께 쓰는 파일',
    description:
      '모델, 옷, 동작이 담긴 GLB 파일을 올리면 종류를 알아서 나눕니다. 옷은 고른 모델의 옷장에 들어갑니다.',
  },
}

export function inspect(editor, { portrait }) {
  const { selection, state, modes, entities } = editor
  if (selection.type === 'world' && homes[state.area])
    return [EmptyState(homes[state.area])]
  const entity = entities.find(selection)
  const { header, body } = modes.is('create', selection.id)
    ? figureInspector(entity, editor)
    : inspectors[selection.type](entity, editor)
  return [
    PanelHeader({ path: path(editor), media: portrait, ...header }),
    ...body.filter(Boolean),
  ]
}
