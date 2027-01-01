import { app, session } from '../ui.js'
import {
  Brand,
  Button,
  ButtonGroup,
  DevicePreview,
  DragHandle,
  IconButton,
  Kbd,
  Menu,
  ModeBar,
  ObjectPreview,
  Popover,
  Spinner,
  StatusText,
  Tabs,
  Toolbar,
  ToolbarDivider,
  Turntable,
  el,
  renderKeepingFocus,
} from '../ds/index.js'
import { inspect } from './inspectors/index.js'
import { contentPanel } from './panels/content.js'
import { libraryPanel } from './panels/library.js'
import { scenePanel } from './panels/scene.js'
import { readerPreview } from './reader-preview.js'
import { guideButton } from './guide.js'
import { GRID, ROTATE_STEP } from './edit-ops.js'
import { alt, cmd, redoKeys, shortcutHelp } from './shortcuts.js'
import { areas } from './view-state.js'

// The studio's frame and the only code that puts panels on screen:
//
//   top bar      saving, the areas 장면 · 콘텐츠 · 자료실, undo, publishing
//   list         what the open area holds
//   canvas       what is worked on: the world, what visitors read, a model
//   inspector    what is selected
//
// The areas share these places but not their sizes: the 자료실 is shelves with
// a stage beside them, so its list is the wide part.
//
// Panels are functions of the editor. They run again when something they can
// say changed, and never while the pointer is down inside them.

/** The canvases the 3D stage draws into; made before the stage is. */
export function createSurfaces(orbit) {
  return {
    portrait: ObjectPreview({
      label: '선택 모델 미리보기',
      onOrbit: (yaw, pitch) => orbit().orbitPortrait(yaw, pitch),
    }),
    figure: ObjectPreview({
      label: '만드는 캐릭터 미리보기',
      size: 'stage',
      onOrbit: (yaw, pitch) => orbit().orbitFigure(yaw, pitch),
    }),
  }
}

/** The tools that float over the selected furniture or character. */
export function selectionToolbar(editor) {
  const tool = (icon, label, shortcut, run, variant = 'inverse') =>
    IconButton({ icon, label, shortcut, variant, onClick: run })
  return Toolbar({
    label: '고른 것 편집',
    appearance: 'inverse',
    className: 'float-tools',
    hidden: true,
    children: [
      tool('copy', '복제', cmd + 'D', () => editor.act('duplicate')),
      tool('rotate-left', `왼쪽으로 ${ROTATE_STEP}° 회전`, 'Q', () =>
        editor.act('rotate', -ROTATE_STEP),
      ),
      tool('rotate-right', `오른쪽으로 ${ROTATE_STEP}° 회전`, 'E', () =>
        editor.act('rotate', ROTATE_STEP),
      ),
      ToolbarDivider(),
      tool('delete', '삭제', 'Delete', () => editor.act('remove'), 'danger'),
    ],
  })
}

/** Raises and lowers the selection; canvas.js puts it beside the model. */
export function heightHandle(editor, onGrab) {
  return DragHandle({
    label: '높이 조절',
    icon: 'height',
    shortcut: alt + '↑ ' + alt + '↓',
    className: 'height-handle',
    onGrab,
    onStep: (by) => editor.act('raise', by * GRID),
  })
}

/**
 * Rebuilds `container` with `build` when `key` changed. A press that started
 * inside waits for its release: replacing a button or a slider under the
 * pointer would swallow the click or the drag.
 */
function panel(container, build) {
  let shown = null
  let pressed = false
  let wanted = null
  let drawn = null
  function draw() {
    if (pressed || wanted === shown) return
    shown = wanted
    renderKeepingFocus(container, build)
    drawn?.()
  }
  container.addEventListener(
    'pointerdown',
    () => {
      pressed = true
      const release = () => {
        removeEventListener('pointerup', release, true)
        removeEventListener('pointercancel', release, true)
        // After the click this release is about to make.
        setTimeout(() => {
          pressed = false
          draw()
        })
      }
      addEventListener('pointerup', release, true)
      addEventListener('pointercancel', release, true)
    },
    true,
  )
  return {
    update(key) {
      wanted = key
      draw()
    },
    onDraw(run) {
      drawn = run
    },
  }
}

function saveStatus(draft, { onSignIn, onRetry, onReopen }) {
  const node = el('div', { class: 'save-status' })
  const states = {
    saved: ['저장됨', 'success'],
    pending: ['저장 대기', 'neutral'],
    saving: ['저장 중…', 'neutral'],
  }
  const problems = {
    conflict: ['다른 창에서 변경됨 · 다시 열기', onReopen],
    unauthorized: ['다시 로그인하고 저장', onSignIn],
    error: ['저장 실패 · 다시 시도', onRetry],
  }
  function render() {
    const state = draft.saveState
    node.dataset.saveState = state
    node.title = draft.saveError || '바꾸면 초안에 저절로 저장됩니다.'
    if (states[state] && !session.ended) {
      const [label, tone] = states[state]
      node.replaceChildren(
        StatusText({ label, tone, pulse: state === 'saving' }),
      )
      return
    }
    const [label, onClick] = problems[state] ?? ['다시 로그인', onSignIn]
    node.replaceChildren(
      Button({
        label,
        icon: 'save-error',
        variant: 'danger',
        size: 'sm',
        onClick,
      }),
    )
  }
  render()
  return { node, render }
}

/** What pressing the scene does while a whole scope is selected. */
const hints = {
  world: '방을 누르면 들어갑니다',
  room: '가구를 누르면 고르고, 끌면 옮깁니다',
}

const helpContent = () =>
  shortcutHelp.map(({ title, rows }) =>
    el(
      'section',
      { class: 'shortcut-list' },
      el('h3', { class: 'shortcut-list__title' }, title),
      el(
        'dl',
        { class: 'shortcut-list__rows' },
        ...rows.flatMap((row) => [
          el('dt', {}, row.says),
          el('dd', {}, Kbd(row.keys)),
        ]),
      ),
    ),
  )

/**
 * `view` is the viewport, `surfaces` from createSurfaces, `publish` the
 * publish control and `files` the top bar's dialogs (`preview`, `versions`,
 * `handoff` with its `handoffLabel`).
 */
export function createShell(editor, { view, surfaces, publish, files, save }) {
  const { draft, state, modes, stage, library } = editor

  // ---- Top bar ----
  const status = saveStatus(draft, save)
  const storyRelease = Button({
    label: '글·사진 발행',
    variant: 'primary',
    icon: 'publish',
    onClick: files.stories,
  })
  const undo = IconButton({
    icon: 'undo',
    label: '되돌리기',
    shortcut: cmd + 'Z',
    onClick: () => editor.undo(),
  })
  const redo = IconButton({
    icon: 'redo',
    label: '다시 실행',
    shortcut: redoKeys,
    onClick: () => editor.redo(),
  })
  const helpButton = IconButton({
    icon: 'keyboard',
    label: '조작 방법',
    shortcut: '?',
  })
  const help = Popover({
    trigger: helpButton,
    label: '조작 방법',
    placement: 'top-end',
    width: 'lg',
    content: helpContent,
  })
  const more = Menu({
    trigger: IconButton({ icon: 'more', label: '더보기' }),
    label: '더보기',
    items: [
      { label: '버전 기록', icon: 'history', onSelect: files.versions },
      { label: files.handoffLabel, icon: 'handoff', onSelect: files.handoff },
    ],
  })
  const advanced = Menu({
    trigger: Button({ label: '고급', iconEnd: 'chevron-down' }),
    label: '고급',
    items: [
      {
        label: areas.scene.label,
        icon: areas.scene.icon,
        onSelect: () => editor.open('scene'),
      },
    ],
  })
  const preview = Button({
    label: '미리보기',
    icon: 'preview',
    onClick: files.preview,
  })
  const areaTabs = el('nav', {
    class: 'studio-bar__areas',
    'aria-label': '영역',
  })
  const editActions = el(
    'div',
    { class: 'studio-bar__end' },
    ButtonGroup({ label: '편집 기록', children: [undo, redo] }),
    more.element,
    preview,
    publish,
    storyRelease,
  )
  const liveActions = el(
    'div',
    { class: 'studio-bar__end', hidden: true },
    Button({ label: '새로고침', icon: 'reset', onClick: refreshLive }),
    Button({
      label: '방문자 화면 열기',
      href: '/',
      external: true,
      iconEnd: 'external',
    }),
  )
  const bar = el(
    'header',
    { class: 'studio-bar' },
    el(
      'div',
      { class: 'studio-bar__start' },
      Brand({ product: '스튜디오', compact: true }),
      status.node,
      Button({
        label: '웹 모델 교체',
        variant: 'soft',
        icon: 'upload',
        onClick: files.webModel,
      }),
      guideButton(),
      advanced.element,
    ),
    areaTabs,
    editActions,
    liveActions,
  )

  // ---- Canvas ----
  const snap = IconButton({
    icon: 'snap',
    label: '격자 맞춤',
    pressed: true,
    aria: { description: '끌어서 옮길 때 ' + GRID + 'm 격자에 맞춥니다.' },
    onClick: () => state.set({ snapping: !state.get('snapping') }),
  })
  const solo = IconButton({
    icon: 'solo',
    label: '이 방만 보기',
    pressed: false,
    aria: {
      description: '고른 방만 그리고 다른 방의 움직임은 쉬게 합니다.',
    },
    onClick() {
      stage.isolate(
        stage.isolatedRoom ? null : editor.entities.roomOf(state.selection),
      )
      update()
    },
  })
  const viewTools = Toolbar({
    label: '보기 도구',
    className: 'studio-viewbar',
    children: [
      snap,
      ToolbarDivider(),
      solo,
      IconButton({
        icon: 'fit',
        label: '전체 보기',
        onClick() {
          stage.overview()
          update()
        },
      }),
      IconButton({
        icon: 'minus',
        label: '축소',
        onClick: () => stage.zoom(1 / 1.4),
      }),
      IconButton({
        icon: 'add',
        label: '확대',
        onClick: () => stage.zoom(1.4),
      }),
      ToolbarDivider(),
      help.element,
    ],
  })
  view.host.append(viewTools)
  const modeBar = el('div', { class: 'studio-mode' })
  const hint = el('p', { class: 'studio-hint', hidden: true })
  const figure = el(
    'section',
    { class: 'studio-figure', 'aria-label': '캐릭터 편집', hidden: true },
    surfaces.figure,
    // Shown until the character's model is drawn.
    el(
      'p',
      { class: 'studio-figure__loading' },
      Spinner('캐릭터를 여는 중'),
      '캐릭터를 여는 중…',
    ),
  )
  const reader = readerPreview(editor)
  const caption = el('p', { class: 'studio-exhibit__caption' })
  const exhibit = el(
    'section',
    { class: 'studio-exhibit', 'aria-label': '무대', hidden: true },
    Turntable({
      label: '무대에 선 모델',
      className: 'studio-exhibit__sheet',
      onOrbit: stage.turnExhibit,
      onZoom: stage.zoomExhibit,
      onReset: stage.faceExhibit,
    }),
    el(
      'p',
      { class: 'studio-figure__loading' },
      Spinner('모델을 여는 중'),
      '모델을 여는 중…',
    ),
    caption,
    Toolbar({
      label: '무대 도구',
      className: 'studio-exhibit__tools',
      children: [
        IconButton({
          icon: 'reset',
          label: '정면으로',
          onClick: stage.faceExhibit,
        }),
        IconButton({
          icon: 'minus',
          label: '무대 축소',
          onClick: () => stage.zoomExhibit(1 / 1.3),
        }),
        IconButton({
          icon: 'add',
          label: '무대 확대',
          onClick: () => stage.zoomExhibit(1.3),
        }),
      ],
    }),
  )
  const viewport = el(
    'div',
    { class: 'studio-viewport' },
    view.host,
    hint,
    figure,
    modeBar,
    ...reader.nodes,
    exhibit,
  )

  // ---- Panels ----
  const panels = {
    scene: scenePanel(editor),
    content: contentPanel(editor),
    library: libraryPanel(editor),
  }
  const listHead = el('div', { class: 'studio-list__head' })
  const listBody = el('div', {
    class: 'studio-list__body',
    role: 'list',
  })
  const list = el('aside', { class: 'studio-list' }, listHead, listBody)
  const inspector = el('aside', {
    class: 'studio-inspector',
    'aria-label': '속성',
  })
  const listPanel = panel(listBody, () => panels[state.area].build())
  const areaPanel = panel(areaTabs, () => [
    Tabs({
      label: '영역',
      size: 'lg',
      value: state.area,
      items: Object.entries(areas)
        .filter(([id]) => id !== 'scene' || state.area === 'scene')
        .map(([id, area]) => ({ id, ...area })),
      onChange: editor.open,
    }),
  ])
  const inspectorPanel = panel(inspector, () =>
    inspect(editor, { portrait: surfaces.portrait }),
  )
  inspectorPanel.onDraw(() => {
    const key = state.takeFocus()
    const field = key && inspector.querySelector('[data-key="' + key + '"]')
    field?.focus()
    field?.select?.()
  })

  // A command that changes the selection (duplicate, undo) also moves the
  // list's keyboard focus, so arrow keys and Enter act on what is selected.
  // This also catches focus dropped when the focused row was removed.
  let followed = state.selection
  let inList = false
  listBody.addEventListener('focusin', () => (inList = true))
  listBody.addEventListener('focusout', (e) => {
    if (e.relatedTarget) inList = listBody.contains(e.relatedTarget)
  })
  document.addEventListener('pointerdown', (e) => {
    if (!listBody.contains(e.target)) inList = false
  })
  listPanel.onDraw(() => {
    if (followed === state.selection) return
    followed = state.selection
    const row = listBody.querySelector('[aria-current="true"]')
    if (!row) return
    if (inList) row.focus({ preventScroll: true })
    row.scrollIntoView({ block: 'nearest' })
  })

  // Native colour and range controls can finish at the value they started
  // from without a change event, leaving a preview on screen. Drawing a route
  // is a preview of its own and ends with its mode.
  for (const event of ['pointerup', 'pointercancel', 'focusout', 'cancel'])
    inspector.addEventListener(
      event,
      () => setTimeout(() => modes.is('route') || draft.settle()),
      true,
    )

  let liveFrame = null
  function refreshLive() {
    if (state.area !== 'live') return
    liveFrame?.dispose()
    liveFrame = DevicePreview({
      label: '현재 공개된 방문자 화면',
      src: '/',
      device: 'fluid',
    })
    liveSite.replaceChildren(liveFrame.element)
  }
  let area = null
  let selection = null
  function update() {
    const versions = [
      draft.version,
      state.version,
      modes.version,
      library.version,
      stage.version,
    ].join()
    if (area !== state.area) {
      area = state.area
      advanced.element.hidden = area === 'scene'
      const live = area === 'live'
      status.node.hidden = live
      liveSite.hidden = liveActions.hidden = !live
      workspace.hidden = editActions.hidden = live
      root.dataset.area = area
      areaPanel.update(area)
      if (live) {
        reader.update()
        return refreshLive()
      }
      liveFrame?.dispose()
      liveFrame = null
      liveSite.replaceChildren()
      list.setAttribute('aria-label', areas[area].label + ' 목록')
      listHead.replaceChildren(panels[area].head)
      listBody.scrollTop = 0
    }
    view.host.hidden = area === 'content' && !!editor.content.webModel
    if (area === 'live') return
    panels[area].update?.()
    reader.update()
    listPanel.update(versions)
    inspectorPanel.update(versions)
    if (selection !== state.selection) {
      selection = state.selection
      inspector.scrollTop = 0
    }

    const mode = modes.bar
    renderKeepingFocus(modeBar, () => [
      mode &&
        ModeBar({
          title: mode.title,
          hint: mode.hint || undefined,
          actions: mode.actions.map(({ label, does, primary }) =>
            Button({
              label,
              size: 'sm',
              variant: primary ? 'primary' : 'ghost',
              key: 'mode-' + does,
              onClick: () => modes[does](),
            }),
          ),
        }),
    ])
    more.element.hidden = preview.hidden = publish.hidden = area !== 'scene'
    storyRelease.hidden = area !== 'content'
    exhibit.hidden = area !== 'library'
    exhibit.dataset.ready = String(stage.exhibiting)
    caption.textContent =
      state.selection.type === 'motion'
        ? editor.entities.name(state.selection)
        : (library.exhibited()?.name ?? '')
    viewTools.hidden = area !== 'scene'
    hint.textContent = hints[state.selection.type] ?? ''
    hint.hidden = area !== 'scene' || !modes.idle || !hint.textContent
    const alone = modes.is('create')
    figure.hidden = !alone
    root.classList.toggle('studio--alone', alone)
    // Keep the shared render loop alive while the figure owns input.
    for (const child of view.host.children) child.inert = alone

    undo.disabled = !draft.canUndo
    redo.disabled = !draft.canRedo
    snap.setAttribute('aria-pressed', String(state.get('snapping')))
    const isolated = !!stage.isolatedRoom
    solo.setAttribute('aria-pressed', String(isolated))
    solo.disabled =
      !stage.ready || (!isolated && !editor.entities.roomOf(state.selection))
  }

  const workspace = el(
    'div',
    { class: 'studio-body', hidden: true },
    list,
    viewport,
    inspector,
  )
  const liveSite = el('div', { class: 'studio-live', hidden: true })
  const root = el('div', { class: 'studio' }, bar, workspace, liveSite)
  app.replaceChildren(root)
  return Object.freeze({
    update,
    inspector,
    refreshLive,
    renderSave: status.render,
    toggleHelp: () => help.toggle(),
  })
}
