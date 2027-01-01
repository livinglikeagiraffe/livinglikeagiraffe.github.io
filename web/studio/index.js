import '../views/studio.css'
import { api, app, stage as createViewport } from '../ui.js'
import { Button, EmptyState, el, toast } from '../ds/index.js'
import { worldProgress } from './bake-progress.js'
import { createCommands } from './commands/index.js'
import { nameSourceLights } from './commands/lights.js'
import { createDraft } from './draft.js'
import { areaOf, entities as entityQueries, WORLD } from './entities.js'
import { guideButton } from './guide.js'
import { openHandoff, resumeUpload } from './handoff.js'
import { answerNewTabs, openedBesideStudio } from './helper-link.js'
import { showLightPosition } from './inspectors/light.js'
import { createModes } from './modes.js'
import { pointerInput } from './pointer.js'
import { previewLayout } from './preview.js'
import { openStories } from './story-publication.js'
import { publishControl } from './publish.js'
import { keepSession, showConnected, showLogin } from './session.js'
import {
  createShell,
  createSurfaces,
  heightHandle,
  selectionToolbar,
} from './shell.js'
import { runShortcut } from './shortcuts.js'
import { createStage } from './stage.js'
import { openVersions } from './versions.js'
import { openWebModel } from './web-model.js'
import { createViewState } from './view-state.js'

// The studio is put together here and nowhere else: state (draft, view-state,
// modes), the 3D stage, the commands that change the draft, and the shell that
// shows it all. See docs/studio/README.md for who owns what.

const STATUS_EVERY = 3000
// Opening usually takes seconds; a new world file is converted first.
const PREPARATION_EVERY = 2000

export async function studio() {
  // The surface sets the colours, so the sign-in page wears them too.
  document.body.dataset.surface = 'studio'
  if (await openedBesideStudio()) return showConnected(() => studio())
  let record
  try {
    record = await api('admin/draft')
    answerNewTabs()
    await openStudio(record)
  } catch (error) {
    if (error.status === 401) return showLogin(studio)
    // The editable model and library are independent of ZIP publication.
    // If the draft itself failed, check access before offering admin tools.
    if (!record) {
      try {
        await api('admin/web-model')
      } catch (access) {
        if (access.status === 401) return showLogin(studio)
        return showRetry(false)
      }
    }
    showRetry(true)
  }
}

const retryEditor = () =>
  Button({
    label: '편집기 다시 열기',
    onClick: () => location.reload(),
  })

function showRetry(canReplace) {
  const actions = [retryEditor()]
  if (canReplace) {
    keepSession()
    actions.push(
      Button({
        label: '웹 모델 교체',
        icon: 'upload',
        variant: 'primary',
        onClick: () => openWebModel(),
      }),
      guideButton(),
    )
  }
  app.replaceChildren(
    el(
      'section',
      { class: 'sign-in' },
      EmptyState({
        size: 'lg',
        title: '편집기를 열지 못했습니다',
        description: canReplace
          ? '웹 모델 교체와 직전 공개본 복원은 계속할 수 있습니다.'
          : '인터넷 연결을 확인한 뒤 다시 시도하세요.',
        actions,
      }),
    ),
  )
}

async function openStudio(record) {
  const { rooms, kinds = [] } = record
  let publicCards = record.publicCards
  let sourceOnly = !!record.unified
  const webContent = () => state.area === 'content' && !!publicCards
  const sourceLights = nameSourceLights(record.sourceLights ?? [])
  // The local server bakes by itself; the cloud needs a helper on a computer.
  const cloud = record.publishing === 'helper'
  const fail = (message) => toast(message, { tone: 'danger' })
  const notify = (message, undoable) =>
    toast(
      message,
      undoable ? { action: { label: '되돌리기', onClick: () => undo() } } : {},
    )

  // ---- State ----
  const draft = createDraft(record, {
    store: (revision, layout) =>
      api('admin/draft', 'PUT', { revision, layout }),
    onShow({ preview, lights }) {
      stage.show(draft.layout, { moving: preview, lights })
      if (!preview) settleSelection()
    },
    onSave: saveMoved,
  })
  const modes = createModes({ onChange: () => render() })
  const state = createViewState({
    areaOf,
    live: true,
    onChange: () => render(),
  })
  const view = createViewport()
  const surfaces = createSurfaces(() => stage)
  const stage = createStage({ view, ...surfaces, onChange: () => render() })
  const entities = entityQueries({
    get layout() {
      return draft.layout
    },
    get library() {
      return commands.library
    },
    rooms,
    get cardRooms() {
      return publicCards?.rooms ?? rooms
    },
    light: (id) => commands.lights.find(id),
  })

  // ---- Selection ----
  // What contains the selection, known even after the selection is gone.
  let holder = WORLD
  function select(target, { frame = false } = {}) {
    const next = target ?? WORLD
    // Choosing something else ends what the canvas was in the middle of; a
    // character being shaped stays where it is.
    if (!modes.is('create', next.id)) modes.leave()
    if (!isSelected(next)) stage.cancelDrag()
    state.select(target)
    holder = entities.parent(next)
    if (next.type === 'model' && next.id !== state.get('figure'))
      state.set({ figure: next.id, fitting: [] })
    if (state.area === 'scene') reveal(next)
    if (frame && !webContent()) stage.frame(next)
  }
  /** The list never hides what was just chosen behind a filter or a fold. */
  function reveal({ type, id }) {
    if (!['world', 'room', state.get('show')].includes(type))
      state.set({ show: 'all' })
    if (type === 'light' && !entities.roomOf({ type, id }))
      state.fold('world-lights', true)
  }
  /** Opens an area of the studio; what the canvas was doing ends with it. */
  function open(area) {
    if (area === 'scene' && (publicCards || sourceOnly))
      return openWebModel(publicationChanged, true)
    const from = state.area
    if (area === from) return
    modes.leave()
    stage.cancelDrag()
    state.open(area)
    if (!entities.exists(state.selection)) select(null)
    if (isSelected(WORLD)) arrive()
    holder = entities.parent(state.selection)
    // 장면 and 콘텐츠 share the camera, so each brings its own subject back.
    // The 자료실 leaves it alone.
    if (!webContent() && (area === 'content' || from === 'content'))
      stage.frame(state.selection)
  }
  /** An area opens on something to look at, never on an empty page. */
  function arrive() {
    const first = { content: content.first, library: library.exhibit }
    first[state.area]?.()
  }
  /** Lets go of the selection: what holds it is selected instead. */
  const leave = () => select(entities.parent(state.selection))
  const isSelected = ({ type, id }) =>
    state.selection.type === type && state.selection.id === id
  // An edit, an undo or a removed file can take the selection away; what held
  // it, like the room of deleted furniture, is what is left to work on.
  function settleSelection() {
    if (entities.exists(state.selection)) {
      holder = entities.parent(state.selection)
      return render()
    }
    select(entities.exists(holder) ? holder : null)
    if (isSelected(WORLD)) arrive()
  }

  // ---- History ----
  // Undo shows what it changed: the selection made before that edit returns.
  function step(move) {
    if (modes.is('route')) return modes.cancel()
    if (stage.cancelDrag() || !draft[move === 'undo' ? 'canUndo' : 'canRedo'])
      return
    const before = draft[move](state.selection)
    if (before && entities.exists(before)) select(before)
  }
  const undo = () => step('undo')

  // ---- Saving ----
  async function flush() {
    try {
      await draft.flush()
    } catch (e) {
      if (draft.saveState !== 'unauthorized' || !(await signIn())) throw e
      await draft.flush()
    }
  }
  function saveMoved(saveState) {
    shell.renderSave()
    // A stored draft can cancel a prepared review; ask the server once.
    if (saveState === 'saved') publish.refresh().catch(() => {})
    if (saveState === 'error') fail('저장하지 못했습니다 · ' + draft.saveError)
    if (saveState === 'conflict')
      fail(
        '다른 창에서 먼저 저장해 이 창의 편집은 더 저장되지 않습니다. 다시 열어 이어서 편집하세요.',
      )
  }
  // Reopening after a conflict drops this window's unsaved edits on purpose.
  let reopening = false
  const signIn = keepSession(draft, {
    onChange: () => shell.renderSave(),
    onSignedIn: () => publish.refresh().catch(() => {}),
  })

  // ---- Commands and panels ----
  const commands = createCommands(
    {
      draft,
      state,
      modes,
      stage,
      rooms,
      kinds,
      publicCards: () => publicCards,
      entities,
      select,
      notify,
      fail,
      flush,
    },
    { sourceLights, cloud, onLibrary: settleSelection },
  )
  const { library, content } = commands
  /** What panels, keys and the canvas work with. */
  const editor = Object.freeze({
    ...commands,
    draft,
    state,
    modes,
    stage,
    rooms,
    kinds,
    entities,
    get layout() {
      return draft.layout
    },
    get selection() {
      return state.selection
    },
    select,
    leave,
    open,
    isSelected,
    undo,
    redo: () => step('redo'),
    /** Escape: out of the mode, then the drag, then the selection. */
    escape({ typing }) {
      // Inside a field Escape restores its value; only a mode that waits for
      // a click on the canvas ends with it.
      if (typing && (modes.idle || modes.is('create'))) return false
      // A new character is kept where it stands; only 취소 throws it away.
      if (modes.is('create')) return modes.leave()
      if (modes.cancel() || stage.cancelDrag()) return
      if (state.area === 'scene') leave()
    },
    help: () => shell.toggleHelp(),
    saveNow: () => flush().catch(() => {}),
  })
  const publish = publishControl({
    flush,
    revision: () => draft.saved.id,
    onError: fail,
    helper: cloud,
    onWorld(data) {
      const changed = publicCards?.id !== (data.webModel ? data.id : undefined)
      publicCards = data.webModel ? data : null
      if (changed && state.area === 'live') shell.refreshLive()
      state.refresh()
      settleSelection()
    },
  })
  function publicationChanged(result) {
    if (result?.unified) sourceOnly = true
    shell.refreshLive()
    publish.refresh().catch(() => {})
  }
  const shell = createShell(editor, {
    view,
    surfaces,
    publish: publish.element,
    save: {
      onSignIn: signIn,
      onRetry: () => flush().catch(() => {}),
      onReopen() {
        reopening = true
        location.reload()
      },
    },
    files: {
      stories: () =>
        openStories({
          content,
          flush,
          revision: () => draft.saved.id,
          uploading: () => content.uploading,
          onChange: publicationChanged,
        }),
      webModel: () => openWebModel(publicationChanged),
      preview: () =>
        previewLayout(draft.saved, draft.recorded).catch((e) =>
          fail(e.message),
        ),
      versions: () =>
        openVersions({
          flush,
          current: () => draft.saved,
          library: () => library.value,
        }),
      handoffLabel: cloud ? 'Blender 파일' : 'Blender 인계',
      handoff: async () => {
        let status
        try {
          status = await api('admin/status')
        } catch (error) {
          return fail(error.message)
        }
        openHandoff({
          webModel: !!status.webModel,
          cloud,
          revision: () => draft.saved.id,
          flush,
          draft: () => draft.recorded,
          rooms,
          onError: fail,
        })
      },
    },
  })

  // ---- Rendering ----
  // Everything asks for the same frame, so one action draws once. Waiting for
  // it also lets a Tab press finish moving focus before panels are rebuilt.
  let frame = 0
  let stageAvailable = false
  /** What the 자료실 puts on its stage in place of the world. */
  function exhibit() {
    const model = state.area === 'library' && library.exhibited()
    if (!model) return null
    const { type, id } = state.selection
    return {
      model: model.id,
      wear: state.get('fitting'),
      motion: type === 'motion' ? id : null,
    }
  }
  function render() {
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      stage.follow({
        selection: state.selection,
        room: entities.roomOf(state.selection),
        solo: modes.is('create') ? modes.current.id : null,
        routing: modes.is('route'),
        routePlay: state.get('routePlay'),
        aiming: modes.aiming,
        exhibit: exhibit(),
        // A page is read on paper of its own, over the canvas.
        covered:
          state.area === 'live' ||
          webContent() ||
          (state.area === 'content' && state.selection.type === 'page'),
      })
      shell.update()
      if (stageAvailable && state.area !== 'live' && !webContent()) {
        stageAvailable = false
        openScene().catch((error) => fail(error.message))
      }
    })
  }

  document.addEventListener('keydown', (e) => {
    if (
      state.area !== 'live' &&
      view.host.isConnected &&
      !document.querySelector('dialog[open]')
    )
      runShortcut(editor, e)
  })
  addEventListener('beforeunload', (e) => {
    if (reopening || !draft.unsaved) return
    e.preventDefault()
    e.returnValue = ''
    if (draft.saveState === 'pending') flush().catch(() => {})
  })

  // The files are read first, so 추가 works while the scene is still opening.
  shell.update()
  await library.load()
  render()
  await publish.refresh().catch((e) => fail(e.message))
  const poll = setInterval(() => {
    // Someone waiting for a result watches its progress on the tab.
    if (document.hidden && !publish.making) return
    publish
      .refresh()
      .then((s) =>
        library.optimization.observe(s.characterBuild, publish.helperAvailable),
      )
      .catch(() => {})
    if (cloud) resumeUpload().catch(() => {})
  }, STATUS_EVERY)
  addEventListener('pagehide', () => clearInterval(poll), { once: true })

  // Avoid loading two WebGL worlds when the administrator is only reviewing
  // the site. The first visit to an editor starts the existing stage once.
  stageAvailable = true
  render()
  async function openScene() {
    // ---- Scene ----
    // Only a studio on this computer makes the editing file while it opens.
    let opening = true
    const preparation = setInterval(async () => {
      if (cloud) return
      const progress = await api(
        'admin/model/' + record.model + '/progress',
      ).catch(() => null)
      if (opening && progress && !view.loading.hidden)
        view.loading.replaceChildren(worldProgress(progress))
    }, PREPARATION_EVERY)
    try {
      await stage.open(
        { ...record, sourceLights, layout: draft.layout },
        pointerInput(editor, {
          toolbar: selectionToolbar(editor),
          heightHandle: (onGrab) => heightHandle(editor, onGrab),
          onLightMoved: (position) =>
            showLightPosition(shell.inspector, position),
        }),
      )
    } catch {
      view.loading.replaceChildren(
        EmptyState({
          title: '편집용 장면을 열지 못했습니다',
          description: '상단의 웹 모델 교체는 계속 사용할 수 있습니다.',
          actions: [retryEditor()],
        }),
      )
      view.loading.hidden = false
      return
    } finally {
      opening = false
      clearInterval(preparation)
    }
    if (new URLSearchParams(location.search).has('perf'))
      (await import('../perf-readout.js')).perfReadout(view.host, stage.world, {
        characters: stage.cast.stats,
      })
    // From here every edit plans the routes it touched before it is recorded.
    draft.planWith(stage.planRoutes)
    commands.routes.replan()
    library.optimization.registered(library.value)
  }
}
