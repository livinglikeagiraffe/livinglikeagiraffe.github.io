import { characterClips } from '../../../shared/character-route.mjs'
import { characterModel } from '../../characters/index.js'
import { api } from '../../ui.js'
import { characterPreparation } from '../character-preparation.js'
import * as ops from '../edit-ops.js'

// 자료실: rigged models and motion files every character shares. They live on
// the server beside the draft, so changing them is not undone; only what a
// change means for the draft (moved motion clips) is an edit.

const initial = Object.freeze({ models: [], motions: [], fallback: null })

/** `onChange` runs when the files, or how far preparing them is, changed. */
export function libraryCommands(ctx, { cloud, onChange }) {
  const { change, notify, fail, stage } = ctx
  let value = initial
  let version = 0
  const watchers = new Set()
  const changed = () => {
    version++
    onChange()
  }
  function apply(next) {
    value = next
    stage.useLibrary(next)
    for (const watcher of watchers) watcher(next)
    changed()
  }
  const optimization = characterPreparation({
    cloud,
    applyLibrary: apply,
    refresh: changed,
  })
  function use(next) {
    apply(next)
    optimization.registered(next)
  }
  async function attempt(work) {
    try {
      return await work()
    } catch (e) {
      fail(e.message)
    }
  }
  const model = (id) => value.models.find((m) => m.id === id)
  /** What uses a file: characters, and the world default for motions. */
  function users(kind, id) {
    const characters = ctx.layout.characters ?? []
    return kind === 'model'
      ? characters.filter((c) => characterModel(value, c) === id)
      : [ctx.layout.defaults?.character, ...characters].filter((c) =>
          characterClips(c).some((clip) => clip.startsWith(id + '/')),
        )
  }
  // Files in use stay; the panel says so instead of offering the button.
  const drop = (kind, id) =>
    attempt(async () => {
      use(await api('admin/characters/' + kind + '/' + id, 'DELETE'))
      notify('자료실에서 뺐습니다. 같은 파일을 다시 올리면 돌아옵니다.')
    })
  /**
   * Registers one GLB: a model, a wearable of `target` or a motion file; the
   * server tells them apart. `file` is a File, or a name in the library
   * folder. Resolves to `{ kind, id }`, or undefined when it failed.
   */
  const importFile = (file, { target } = {}) =>
    attempt(async () => {
      const folder = typeof file === 'string'
      const name = folder ? file : file.name
      const added = await api(
        'admin/characters/imports?' +
          new URLSearchParams({ name, ...(target && { target }) }),
        'POST',
        folder ? { folderFile: name } : file,
      )
      use(added.library)
      notify(
        added.kind === 'wearable'
          ? model(added.id)?.name + ' 옷장에 추가했습니다.'
          : name +
              (added.kind === 'motion'
                ? ' 동작을 추가했습니다.'
                : ' 모델을 추가했습니다.'),
      )
      return added
    })

  return Object.freeze({
    get value() {
      return value
    },
    get version() {
      return version
    },
    get models() {
      return value.models
    },
    get motions() {
      return value.motions
    },
    get fallback() {
      return value.fallback
    },
    model,
    users,
    use,
    /** `watcher(library)` runs after the files changed. */
    subscribe: (watcher) => watchers.add(watcher),
    load: () =>
      api('admin/characters').then(apply, (e) =>
        fail('캐릭터 자료를 읽지 못했습니다 · ' + e.message),
      ),
    importFile,
    removeModel: (id) => drop('models', id),
    removeMotion: (id) => drop('motions', id),
    updateModel: (id, values) =>
      attempt(async () =>
        use(await api('admin/characters/models/' + id, 'PATCH', values)),
      ),
    /**
     * A new file for a model: characters keep it, and motions embedded in the
     * old file move to the same clips in the new one.
     */
    replaceModel: (id, file) =>
      attempt(async () => {
        const next = await api(
          'admin/characters/models/' +
            id +
            '/file?' +
            new URLSearchParams({ name: file.name }),
          'POST',
          file,
        )
        use(next.library)
        notify(model(id)?.name + ' 모델을 새 파일로 바꿨습니다.')
        const moved = next.motion
        if (!moved) return
        const clips =
          next.library.motions
            .find((m) => m.id === moved.to)
            ?.clips.map((c) => c.name) ?? []
        change((d) => ops.moveMotionFile(d, moved.from, moved.to, clips))
      }),
    optimization,
    /** Stride measured from a character of this model walking a route. */
    measuredStride: (id) =>
      users('model', id)
        .map((c) => stage.route(c.id)?.stride)
        .find((v) => v > 0) ?? null,
  })
}
