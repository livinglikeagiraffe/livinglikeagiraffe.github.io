import { Button, el, StatusText } from './ds/index.js'
import { publisherVersion } from '../shared/helper-connection.mjs'
import { helperLink, system } from './helper-link.js'
import { busy } from './helper-status.js'

export const pairedHelper = () => helperLink.paired

// The job this browser asked its own helper to do. `sent` separates a job still
// waiting for the helper from one it already took, so a helper that was closed
// midway resumes its own work but never takes over someone else's.
const slot = (kind) => 'giraffe.studio.task.' + kind
function taskOf(kind) {
  try {
    return JSON.parse(localStorage.getItem(slot(kind)))
  } catch {
    return null
  }
}
export function rememberTask(kind, id, sent = false) {
  if (id) localStorage.setItem(slot(kind), JSON.stringify({ id, sent }))
}
export const pendingTask = (kind) => helperLink.paired && taskOf(kind)?.id
export function forgetTask(kind, id) {
  if (taskOf(kind)?.id === id) localStorage.removeItem(slot(kind))
}
const jobId = (ticket) => ticket && new URL(ticket).pathname.split('/').pop()

// What the editor sees and can do next in each connection state. The first
// action is the main one. Adding a state to linkState() means adding a row.
const onWindows = system === 'windows'
const download = { label: '도우미 받기', act: 'install' }
const steps = {
  checking: { title: '도우미를 확인하는 중', busy: true },
  absent: {
    title: '처음 한 번, 도우미를 설치하세요',
    text: '조명 굽기와 Blender 파일 검사를 이 컴퓨터에서 처리하는 앱입니다.',
    actions: [
      {
        label: onWindows ? 'Windows용 도우미 받기' : 'Mac용 도우미 받기',
        act: 'install',
      },
      { label: '이미 설치했습니다', act: 'pair' },
    ],
  },
  installing: {
    title: '도우미가 열리기를 기다리는 중',
    busy: true,
    text: onWindows
      ? '받은 파일을 여세요. 준비가 끝나면 저절로 이어집니다.'
      : '받은 ZIP을 풀고 Giraffe Studio를 여세요. 준비가 끝나면 저절로 이어집니다.',
    note: onWindows
      ? '열리지 않으면 경고 창에서 ‘추가 정보 → 실행’을 누르세요.'
      : '열리지 않으면 시스템 설정의 ‘개인정보 보호 및 보안’에서 ‘그래도 열기’를 누르세요.',
    links: [
      { label: '다시 받기', act: 'install' },
      { label: '설치한 도우미 열기', act: 'pair' },
    ],
  },
  outdated: {
    title: '도우미를 업데이트하세요',
    tone: 'warning',
    text: () =>
      '설치된 버전은 ' +
      (helperLink.installedVersion
        ? 'v' + helperLink.installedVersion
        : '확인할 수 없고') +
      ', 필요한 버전은 v' +
      publisherVersion +
      '입니다.',
    actions: [{ label: '업데이트 받기', act: 'install' }],
  },
  permission: {
    title: '도우미 연결을 허용하세요',
    text: '연결을 누르면 브라우저가 권한을 묻습니다. ‘허용’을 선택하세요.',
    actions: [{ label: '도우미 연결', act: 'connect' }],
  },
  blocked: {
    title: '브라우저가 도우미 연결을 막고 있습니다',
    tone: 'warning',
    text: '주소창 왼쪽의 사이트 설정에서 이 기기(로컬 네트워크) 접근을 허용하세요. 허용하면 바로 연결됩니다.',
  },
  off: {
    title: '도우미가 꺼져 있습니다',
    actions: [{ label: '도우미 켜기', act: 'start' }],
  },
  starting: {
    title: '도우미를 켜는 중',
    busy: true,
    text: '브라우저가 물으면 ‘Giraffe Studio 열기’를 누르세요.',
  },
  pairing: {
    title: '도우미를 여는 중',
    busy: true,
    text: 'Giraffe Studio 창에서 ‘스튜디오 열기’를 누르면 연결됩니다.',
    links: [download],
  },
  missing: {
    title: '도우미가 응답하지 않습니다',
    tone: 'warning',
    text: '다시 열어 보고, 설치한 적이 없거나 지웠다면 새로 받으세요.',
    actions: [{ label: '도우미 다시 열기', act: 'pair' }, download],
  },
  browser: {
    title: 'Safari에서는 도우미에 연결할 수 없습니다',
    tone: 'warning',
    text: 'Chrome에서 스튜디오를 여세요. 편집은 여기서도 할 수 있습니다.',
  },
  unsupported: {
    title: '이 컴퓨터에서는 도우미를 쓸 수 없습니다',
    tone: 'warning',
    text: 'Apple Silicon Mac이나 Windows 컴퓨터에서 스튜디오를 여세요. 편집은 여기서도 할 수 있습니다.',
  },
}

function layout({
  title,
  tone = 'neutral',
  busy,
  text,
  note,
  next,
  actions,
  links,
}) {
  const [main, ...others] = actions ?? []
  const quiet = [...others, ...(links ?? [])]
  const press = ({ act }) =>
    typeof act === 'string' ? helperLink.actions[act] : act
  return el(
    'div',
    { class: 'helper-step', role: 'group', 'aria-label': '도우미' },
    el(
      'div',
      { class: 'helper-step__text' },
      StatusText({ label: title, tone, pulse: !!busy }),
      text && el('p', {}, typeof text === 'function' ? text() : text),
      note && el('small', {}, note),
      next && el('p', {}, next),
    ),
    main &&
      Button({
        label: main.label,
        variant: 'primary',
        wide: true,
        onClick: () => press(main)(),
      }),
    quiet.length > 0 &&
      el(
        'div',
        { class: 'helper-step__links' },
        ...quiet.map((action) =>
          Button({
            label: action.label,
            variant: 'link',
            onClick: () => press(action)(),
          }),
        ),
      ),
  )
}

// One kind of job (publish, inspect, characters) on the shared connection:
// hands the job to this computer's helper and reports how far it is.
export function helperControls(kind, { onError, onChange } = {}) {
  let detail = null,
    checking = null
  const unsubscribe = onChange && helperLink.subscribe(onChange)

  async function check(ticket, waiting = false, retry = false) {
    const signature = JSON.stringify([ticket, waiting, retry])
    if (checking) {
      if (checking.signature === signature) return checking.work
      await checking.work
      return check(ticket, waiting, retry)
    }
    const operation = async () => {
      const id = jobId(ticket)
      const status = await helperLink.check(id)
      if (status === busy) return
      detail = status
      if (!status || !id) return
      const task = taskOf(kind)
      const due = task?.id === id && !status.stage && (waiting || task.sent)
      if (!retry && !due) return
      // A job that already started needs an explicit retry to be claimed again.
      const result = await helperLink.run(ticket, retry || !waiting)
      rememberTask(kind, id, true)
      detail = { ...status, error: undefined, ...result }
    }
    const work = operation()
      .catch(() => {
        detail = null
      })
      .finally(() => {
        checking = null
      })
    checking = { signature, work }
    await work
  }

  // `waiting`: no helper has taken the job yet.
  function panel({ ticket = null, waiting = false, refresh }) {
    const id = jobId(ticket)
    const mine = !!id && taskOf(kind)?.id === id
    const then = (work) => async () => {
      try {
        await work()
        await refresh()
      } catch (e) {
        onError?.(e.message)
      }
    }
    if (id && !mine && !detail?.stage) {
      const claim = then(() => rememberTask(kind, id, !waiting))
      return layout(
        waiting
          ? {
              title: '아직 처리하는 컴퓨터가 없습니다',
              actions: [{ label: '이 컴퓨터에서 처리', act: claim }],
            }
          : {
              title: '다른 컴퓨터에서 처리하고 있습니다',
              busy: true,
              links: [
                { label: '멈췄다면 이 컴퓨터에서 이어서 처리', act: claim },
              ],
            },
      )
    }
    const state = helperLink.state
    if (state !== 'ready')
      return layout({
        ...steps[state],
        next:
          id &&
          (waiting
            ? '연결되면 바로 시작합니다.'
            : '연결되면 멈춘 작업을 이어서 합니다.'),
      })
    if (detail?.error)
      return layout({
        title: '작업이 중단되었습니다',
        tone: 'danger',
        text: detail.error,
        actions: [
          {
            label: '다시 시도',
            act: then(() => check(ticket, waiting, true)),
          },
        ],
      })
    if (!id) return layout({ title: '도우미 연결됨', tone: 'success' })
    return layout({
      title: !detail?.stage
        ? '도우미에 작업을 전달하는 중'
        : Number.isInteger(detail.bakePercent)
          ? detail.stage + ' · ' + detail.bakePercent + '%'
          : detail.stage,
      tone: 'success',
      busy: true,
    })
  }

  return {
    check,
    panel,
    /** Starts the installed helper along with the click being handled. */
    wake() {
      if (helperLink.state === 'off') helperLink.actions.start()
    },
    dispose: () => unsubscribe?.(),
    /** The next click can already make the helper take a job. */
    get usable() {
      return ['ready', 'off', 'checking'].includes(helperLink.state)
    },
    /** Nothing more happens until the editor acts on the panel. */
    get stuck() {
      return !['ready', 'starting', 'checking'].includes(helperLink.state)
    },
    get off() {
      return helperLink.state === 'off'
    },
    get available() {
      return helperLink.state === 'ready'
    },
    get working() {
      return !!detail?.stage && !detail.error
    },
    get error() {
      return detail?.error
    },
    get bakePercent() {
      return detail?.bakePercent
    },
  }
}
