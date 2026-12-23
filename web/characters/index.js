import { characterAssets } from './assets.js'
import { wardrobeThumbnails } from './wardrobe-thumbnails.js'
import { characterCast, characterModel, characterMotion } from './cast.js'
import { screenPolicy } from './policy.js'
import { characterShowroom as showroom } from './showroom.js'
import { characterView } from './view.js'
import { characterHeight } from '../../shared/character-body.mjs'

// Characters in a scene, assembled from what each part owns (ADR 0006):
// `assets` reads and keeps the library's files, `cast` holds what every
// character is doing, `pose` turns clips into joint values, `view` draws them
// and `policy` says which of them are worth a pose. Code outside this folder imports this file only.

export { characterModel, characterMotion, motionList } from './cast.js'
export { screenPolicy } from './policy.js'

const adminFile = (id) => '/api/admin/characters/files/' + id + '.glb'
export const characterWardrobeThumbnails = (scene) =>
  wardrobeThumbnails(scene, adminFile)
/** The 자료실's stage and pictures of motions (see showroom.js). */
export const characterShowroom = (world, options) =>
  showroom(world, { fileUrl: adminFile, ...options })

/**
 * `onLoad()` runs after the layer has already applied the model, for UI only;
 * `onRedraw()` when a character's mesh was given another geometry by itself,
 * outside `update()`;
 * `onRoute(id)` when a character's route has read its clips and can walk.
 * `fileUrl(id)` gives a library file's address (the studio's by default);
 * `standIn` draws a placeholder while a model loads or is missing; `shadows`
 * lays a soft round shadow under each character; `policy` says which
 * characters are on screen (see policy.js).
 */
export function characterLayer(
  world,
  {
    onLoad,
    onRedraw,
    onRoute,
    fileUrl = adminFile,
    standIn = true,
    shadows = false,
    policy = screenPolicy(world),
  } = {},
) {
  const pendingModels = new Map()
  const placements = new Map()
  const assets = characterAssets(world.scene, { fileUrl, onModelSettled: () => notify() })
  const view = characterView(world, {
    standIn,
    shadows,
    // A character already in the scene changed level; one still on its way
    // in replaces what stands in for it.
    onDressed: (figure) => (figures.has(figure) ? onRedraw?.() : notify()),
  })
  const cast = characterCast(world, assets, policy, { onRoute })
  const unwatch = [
    world.keepDrawing(cast.animating),
    world.keepDrawing(() => view.working),
  ]
  // Figures of the characters in the scene → the character as last laid out.
  const figures = new Map()
  // The character edited on its own stage, drawn as the original.
  let focused = null
  let selected = null
  const levelOf = (figure, c, info) =>
    c.id === focused
      ? 0
      : policy.level((c.scale * info.height) / info.measured, figure.level)
  function dress(figure, c, info, options) {
    figure.level = levelOf(figure, c, info)
    view.dress(figure, c, figure.level, options)
  }
  function followLevels() {
    for (const [figure, { c, info }] of figures)
      if (figure.file && levelOf(figure, c, info) !== figure.level)
        dress(figure, c, info)
  }
  let surveyed = -Infinity
  let layoutInUse = null
  let notifyQueued = false
  let disposed = false
  const notify = () => {
    if (notifyQueued || disposed) return
    notifyQueued = true
    queueMicrotask(() => {
      notifyQueued = false
      if (disposed || !layoutInUse) return
      arrange(layoutInUse)
      world.wake()
      onLoad?.()
    })
  }
  const leveled = world.scene.onBeforeRenderObservable.add(() => {
    const now = performance.now()
    if (policy.loadSurvey && now - surveyed >= policy.loadSurvey) {
      surveyed = now
      for (const { c, m, height } of placements.values())
        requestModel(c, m, height, cast.get(c.id))
    }
    followLevels()
    view.work(policy.buildSlice)
  })
  function release(entry) {
    cast.remove(entry)
    figures.delete(entry.figure)
    try {
      view.release(entry.figure)
    } finally {
      entry.modelUse?.release()
    }
  }

  // A model on its way in: its file's lease and, once that is read, the
  // figure being dressed.
  function dropPending(id) {
    const pending = pendingModels.get(id)
    if (pending?.figure) view.release(pending.figure)
    pending?.use.release()
    pendingModels.delete(id)
  }

  function requestModel(c, m, height, entry) {
    const priority = policy.loadPriority({
      place: entry.root.getAbsolutePosition(),
      height,
      room: entry.root.parent,
      walking: !!c.route,
      selected: c.id === selected || c.id === focused,
    })
    cast.prioritize(entry, priority ?? 'nearby')
    let use = pendingModels.get(c.id)?.use
    if (use && use.file !== m?.file) {
      dropPending(c.id)
      use = null
    }
    if (!priority && use?.queued) dropPending(c.id)
    if (!m || entry.file === m.file || !priority) return priority
    if (use) use.prioritize(priority)
    else {
      use = assets.acquireModel(m.id, priority)
      if (use) {
        pendingModels.set(c.id, { use, figure: null })
        // Ready cache hits do not produce a new asset completion signal.
        if (use.container || use.failed) notify()
      }
    }
    return priority
  }

  // `now` finishes what characters in the scene change into within the call.
  function arrange(layout, { now = false } = {}) {
    if (disposed) return
    layoutInUse = layout
    const list = layout.characters ?? []
    const ids = new Set(list.map((c) => c.id))
    for (const entry of [...cast.entries()])
      if (!ids.has(entry.id)) {
        release(entry)
        dropPending(entry.id)
        placements.delete(entry.id)
      }
    for (const c of list) {
      const m = assets.info(characterModel(assets.library, c))
      const height = characterHeight(c, m)
      placements.set(c.id, { c, m, height })
      const pending = pendingModels.get(c.id)
      let entry = cast.get(c.id)
      if (pending?.use.file === m?.file && pending?.use.container) {
        pending.figure ??= view.spawn(c, m.file, pending.use.container, m)
        dress(pending.figure, c, m)
      }
      const arrived = pending?.figure?.drawn
      if (!entry || arrived || (entry.file && !m)) {
        // The new figure is dressed before the old one goes. Failed or
        // superseded loads never evict the last usable model.
        const figure = arrived ? pending.figure : view.spawn(c, null)
        const modelUse = arrived ? pending.use : null
        if (arrived) pendingModels.delete(c.id)
        if (entry) release(entry)
        const { root, nodes, rest, proportions, file } = figure
        entry = cast.add(c.id, {
          figure, root, nodes, rest, proportions, file, modelUse, modelInfo: m,
        })
      } else if (entry.file === m?.file) {
        entry.modelInfo = m
        if (entry.file) dress(entry.figure, c, m, { now })
      }
      const info = entry.file ? entry.modelInfo : m
      figures.set(entry.figure, { c, info })
      view.place(entry.figure, c, info)
      const priority = requestModel(c, m, height, entry)
      if (entry.file) cast.perform(
        entry, c, info, characterMotion(layout, c), characterHeight(c, info), priority ?? 'nearby',
      )
    }
  }

  world.scene.onDisposeObservable.addOnce(() => {
    disposed = true
    layoutInUse = null
    for (const stop of unwatch) stop?.()
    world.scene.onBeforeRenderObservable.remove(leveled)
    for (const entry of [...cast.entries()]) release(entry)
    for (const id of [...pendingModels.keys()]) dropPending(id)
    placements.clear()
    assets.dispose()
  })

  return Object.freeze({
    /** Uses a new library; replaced models stay visible until ready. */
    setLibrary: assets.setLibrary,
    prioritizeSelection(id) {
      const next = id ?? null
      if (next === selected) return
      const previous = selected
      selected = next
      for (const id of [previous, next]) {
        const placed = placements.get(id)
        if (placed) requestModel(placed.c, placed.m, placed.height, cast.get(id))
      }
    },
    focusPreview(id) {
      focused = id
      followLevels()
      cast.focusPreview(id)
    },
    /** An edit someone is watching lands with the call that made it. */
    update: (layout) => arrange(layout, { now: true }),
    /**
     * How tall character `c` stands in the scene, in metres, with the model
     * the library gives it (the stand-in's height while there is none).
     */
    height: (c) =>
      characterHeight(c, assets.info(characterModel(assets.library, c))),
    /** The node that carries a character's placement, or undefined. */
    root: (id) => cast.get(id)?.root,
    /**
     * 'ready' once the character shows its model, 'loading' while it loads,
     * 'missing' when the model is gone from the library or failed to load.
     */
    state(layout, c) {
      const model = assets.info(characterModel(assets.library, c))
      const pending = pendingModels.get(c.id)
      if (
        !model ||
        (pending?.use.file === model.file &&
          (pending.use.failed || pending.figure?.failed))
      )
        return 'missing'
      return cast.get(c.id)?.file === model.file ? 'ready' : 'loading'
    },
    proportionDimensions: (id) => cast.get(id)?.proportions?.dimensions,
    /**
     * The studio's selected character `id` stands at its first point, or
     * walks its route from the start while `playing`. null lets every
     * character walk again from its own starting point.
     */
    rehearse: cast.rehearse,
    /**
     * How a character's route plays, or null without one: `loaded` once its
     * clips are read, `ready` when it can walk (false when the walk clip
     * cannot move the model), `speed` and `natural` in m/s, `pace` the walk
     * clip's rate before it is kept between ×0.5 and ×2, `stride` measured
     * in metres at 100% and `duration` of one lap in seconds.
     */
    route: cast.route,
    /**
     * How clay keeps the face: 'vertices' (the model's marked vertices),
     * 'giraffe' (by height on a giraffe skeleton) or null.
     */
    protection: (id) => cast.get(id)?.figure.protection ?? null,
    /** Bounds of the character's whole model at rest, whatever it wears. */
    bounds: (id) => cast.get(id)?.figure.model?.bounds,
    /** True when clay keeps the character's face by the giraffe rule. */
    head: (id) => cast.get(id)?.figure.protection === 'giraffe',
    /**
     * How many characters there are, how many compute a pose each frame, and
     * how many are drawn at each reduced level.
     */
    stats() {
      const levels = {}
      for (const { file, level } of figures.keys())
        if (file) levels[level] = (levels[level] ?? 0) + 1
      return { ...cast.stats(), assets: assets.stats(), levels }
    },
    /** True while the character is playing a clip (for tests and the inspector). */
    playing: cast.playing,
  })
}
