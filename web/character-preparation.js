import { api } from './ui.js'
import { Button, PropertyRow, StatusText, el } from './ds/index.js'
import {
  helperControls,
  pairedHelper,
  rememberTask,
} from './helper-controls.js'

// The studio's existing status poll observes this job, including changes made
// through the API from another tab. There is no second polling loop.
export function characterPreparation({ cloud, applyLibrary, refresh }) {
  const controls =
    cloud &&
    helperControls('characters', {
      onError: (message) => show('error', message),
      onChange: () => phase === 'waiting' && refresh(),
    })
  const importing = new Set()
  let folderFiles = []
  let phase = 'idle',
    message = '',
    seen = '',
    revision = 0,
    retryRequested = false,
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
    if (task.status === '최적화')
      return show('working', '도우미가 캐릭터 파일을 최적화하는 중')
    if (pairedHelper()) {
      rememberTask('characters', task.id)
      await controls.check(task.ticket, true)
      if (version !== revision) return
      if (retry && controls.error) {
        rememberTask('characters', task.id)
        await controls.check(task.ticket, true, true)
        if (version !== revision) return
      }
      if (controls.error) return show('error', controls.error)
      if (controls.available)
        return show('working', '도우미에 최적화 작업을 요청했습니다.')
    }
    show('waiting', '최적화 대기 · 도우미가 연결되면 이어집니다.')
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
      if (key === seen || pending) return
      seen = key
      if (task.status === '실패')
        return show(
          'error',
          task.error || '최적화 작업이 만료되었습니다. 다시 확인하세요.',
        )
      if (task.status === '최적화')
        return show('working', '도우미가 캐릭터 파일을 최적화하는 중')
      run()
    },
    panel(summary, importFolderFile) {
      const errors = summary?.errors ?? []
      const count = summary
        ? '편집용 파일 ' + summary.ready + ' / ' + summary.total + '개 준비됨'
        : ''
      return PropertyRow({
        label: '캐릭터 최적화',
        stack: true,
        children: [
          StatusText({
            label:
              message ||
              errors[0] ||
              count ||
              '자료실의 등록 파일을 점검할 수 있습니다.',
            tone:
              phase === 'error' || errors.length
                ? 'danger'
                : phase === 'waiting'
                  ? 'warning'
                  : 'neutral',
          }),
          message && count && el('small', {}, count),
          Button({
            label: '최적화 확인 및 실행',
            disabled: phase === 'checking',
            onClick: () => run(true),
          }),
          folderFiles.length > 0 &&
            el(
              'small',
              {},
              '자료실 폴더에서 찾은 GLB입니다. 등록할 원본을 고르세요.',
            ),
          ...folderFiles.map((name) =>
            Button({
              label: name + ' 등록',
              disabled: importing.has(name),
              onClick: async () => {
                if (importing.has(name)) return
                importing.add(name)
                refresh()
                try {
                  if (await importFolderFile(name))
                    folderFiles = folderFiles.filter((f) => f !== name)
                } finally {
                  importing.delete(name)
                  refresh()
                }
              },
            }),
          ),
          phase === 'waiting' && controls.panel({ refresh: () => run(true) }),
        ].filter(Boolean),
      })
    },
  })
}
