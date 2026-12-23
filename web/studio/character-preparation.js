import { api, session } from '../ui.js'
import {
  helperControls,
  pairedHelper,
  rememberTask,
} from './helper-controls.js'

// How far the files that editing and publishing need are made; 자료실 shows it.
// The studio's existing status poll observes this job, including changes made
// through the API from another tab. There is no second polling loop.
export function characterPreparation({ cloud, applyLibrary, refresh }) {
  const controls =
    cloud &&
    helperControls('characters', {
      onError: (message) => show('error', message),
      onChange: () => asked && refresh(),
    })
  if (cloud) session.subscribe(() => asked && refresh())
  const importing = new Set()
  let folderFiles = []
  let phase = 'idle',
    message = '',
    seen = '',
    revision = 0,
    retryRequested = false,
    // The job that is not finished yet: its ticket, and whether it still waits.
    asked = null,
    pending
  const show = (next, text = '') => {
    if (phase === next && message === text) return
    phase = next
    message = text
    refresh()
  }

  async function check(version, retry) {
    show('checking', '등록 파일 확인 중')
    const task = await api('admin/characters/prepare', 'POST', {})
    if (version !== revision) return
    asked = null
    if (task.library || task.ready) {
      const library = task.library ?? (await api('admin/characters'))
      if (version !== revision) return
      if (task.folderFiles) folderFiles = task.folderFiles
      applyLibrary(library)
      const summary = library.optimization
      if (summary?.errors?.length) show('error', summary.errors.join(' / '))
      else if (summary && summary.ready === summary.total)
        show('ready', '최적화 확인 완료')
      else show('idle')
      return
    }
    if (!cloud) throw Error('로컬 서버를 다시 시작한 뒤 최적화를 확인하세요.')
    const waiting = task.status === '대기'
    if (waiting && pairedHelper()) rememberTask('characters', task.id)
    asked = { ticket: task.ticket, waiting }
    if (retry) controls.begin()
    await controls.check(task.ticket, waiting)
    if (version !== revision) return
    if (retry && controls.error) {
      await controls.check(task.ticket, waiting, true)
      if (version !== revision) return
    }
    if (controls.error) return show('error', controls.error)
    // The helper can be further along although the phase is the same.
    phase = 'working'
    message = ''
    refresh()
  }

  // The helper may stop, return or get further while the job stays the same.
  async function follow() {
    const before = controls.view
    await controls.check(asked?.ticket, asked?.waiting)
    if (pending || !asked) return
    if (controls.error) return show('error', controls.error)
    if (before !== controls.view) refresh()
  }

  function run(retry = false) {
    retryRequested ||= retry
    revision++
    if (!pending)
      pending = (async () => {
        let version
        do {
          version = revision
          const retry = retryRequested
          retryRequested = false
          try {
            await check(version, retry)
          } catch (error) {
            if (version === revision) show('error', error.message)
          }
        } while (version !== revision)
      })().finally(() => {
        pending = null
      })
    return pending
  }

  return Object.freeze({
    run,
    registered(library) {
      if (cloud) return run()
      // Local registration already returned the result of the server's build.
      if (pending) return run()
      const errors = library.optimization?.errors
      show(errors?.length ? 'error' : 'idle', errors?.join(' / '))
    },
    observe(task, available) {
      if (!cloud || !task) return
      const key = JSON.stringify([task.id, task.status, available])
      if (pending) return
      if (key === seen) return asked && follow()
      seen = key
      if (task.status === '실패')
        return show(
          'error',
          task.error || '최적화 작업이 만료되었습니다. 다시 확인하세요.',
        )
      run()
    },
    /** `checking`, `working`, `ready`, `error` or `idle`. */
    get phase() {
      return phase === 'working' && !asked ? 'idle' : phase
    },
    get message() {
      return message
    },
    /** GLB files lying in the library's folder that are not registered. */
    get folderFiles() {
      return folderFiles.map((name) => ({ name, busy: importing.has(name) }))
    },
    /** Registers a folder file with `add(name)`; it leaves the list then. */
    async register(name, add) {
      if (importing.has(name)) return
      importing.add(name)
      refresh()
      try {
        if (await add(name)) folderFiles = folderFiles.filter((f) => f !== name)
      } finally {
        importing.delete(name)
        refresh()
      }
    },
    /** What the desktop helper needs from the operator, while it works. */
    helperPanel: () => controls.panel({ ...asked, refresh: () => run(true) }),
  })
}
