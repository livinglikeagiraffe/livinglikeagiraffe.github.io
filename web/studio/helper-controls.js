import { Button, el, StatusText, Steps } from '../ds/index.js'
import { helperLink, system } from './helper-link.js'
import { busy } from './helper-status.js'
import { session } from '../ui.js'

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
// action is the main one. `begin` is what a request for work does by itself in
// that state, and `intro` says so beforehand; the request then waits for the
// helper. Adding a state to linkState() means adding a row.
const onWindows = system === 'windows'
const download = { label: '도우미 받기', act: 'install' }
const steps = {
  checking: { title: '도우미를 확인하는 중', busy: true },
  absent: {
    begin: 'install',
    intro: '처음 한 번만 도우미를 설치합니다. 설치가 끝나면 이어서 만듭니다.',
    title: '처음 한 번, 도우미를 설치하세요',
    text: '이 컴퓨터에서 조명을 굽고 파일을 검사하는 앱입니다.',
    actions: [
      {
        label: onWindows ? 'Windows용 도우미 받기' : 'Mac용 도우미 받기',
        act: 'install',
      },
      { label: '이미 설치했습니다', act: 'pair' },
    ],
  },
  installing: {
    title: '도우미를 설치하세요',
    busy: true,
    guide: onWindows
      ? [
          '내려받은 파일을 여세요. 브라우저가 막으면 ‘유지’를 누르세요',
          '경고가 나오면 ‘추가 정보 → 실행’',
        ]
      : [
          '내려받은 ZIP을 풀고 Giraffe Studio를 여세요',
          '경고가 나오면 ‘완료’를 누르고, 보안 설정 아래쪽에서 ‘그래도 열기’. 암호를 물으면 이 Mac의 암호를 입력하세요',
        ],
    note: '그다음은 저절로 진행되고, 몇 분 걸릴 수 있습니다.',
    links: [
      ...(onWindows ? [] : [{ label: '보안 설정 열기', act: 'security' }]),
      { label: '다시 받기', act: 'install' },
      { label: '이미 설치했습니다', act: 'pair' },
    ],
  },
  outdated: {
    begin: 'install',
    intro:
      '도우미를 이번 한 번만 새로 설치합니다. 다음부터는 저절로 업데이트됩니다.',
    title: '도우미를 새로 받으세요',
    tone: 'warning',
    text: '이번 한 번만 설치하면 다음부터는 저절로 업데이트됩니다.',
    actions: [download],
  },
  unpaired: {
    begin: 'pair',
    title: '이 브라우저를 도우미에 연결하세요',
    text: '브라우저가 물으면 ‘Giraffe Studio 열기’를 누르세요.',
    actions: [{ label: '연결', act: 'pair' }],
  },
  stale: {
    title: '스튜디오가 업데이트되었습니다',
    text: '새로 고치면 하던 일이 이어집니다.',
    actions: [{ label: '새로 고침', act: 'reload' }],
  },
  updating: {
    title: '도우미를 업데이트하는 중',
    busy: true,
    text: () => helperLink.update?.stage,
  },
  updateFailed: {
    title: '도우미를 업데이트하지 못했습니다',
    tone: 'warning',
    text: () => helperLink.update.error + ' 저절로 다시 시도합니다.',
  },
  permission: {
    begin: 'connect',
    intro: '브라우저가 물으면 ‘허용’을 누르세요.',
    title: '도우미 연결을 허용하세요',
    text: '브라우저가 물으면 ‘허용’을 누르세요.',
    actions: [{ label: '도우미 연결', act: 'connect' }],
  },
  blocked: {
    title: '브라우저가 도우미 연결을 막고 있습니다',
    tone: 'warning',
    text: '주소창 왼쪽의 사이트 설정에서 이 기기(로컬 네트워크) 접근을 허용하세요. 허용하면 바로 연결됩니다.',
  },
  off: {
    begin: 'start',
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
    text: '브라우저가 물으면 ‘Giraffe Studio 열기’를 누르세요.',
    links: [download],
  },
  missing: {
    title: '도우미가 응답하지 않습니다',
    tone: 'warning',
    text: '다시 열어 보고, 설치한 적이 없거나 지웠다면 새로 받으세요.',
    actions: [{ label: '도우미 다시 열기', act: 'pair' }, download],
  },
  browser: {
    elsewhere: true,
    title: 'Safari에서는 도우미에 연결할 수 없습니다',
    tone: 'warning',
    text: 'Chrome에서 스튜디오를 여세요. 편집은 여기서도 할 수 있습니다.',
    actions: [{ label: '스튜디오 주소 복사', act: 'copyAddress' }],
  },
  unsupported: {
    elsewhere: true,
    title: '이 컴퓨터에서는 도우미를 쓸 수 없습니다',
    tone: 'warning',
    text: 'Apple Silicon Mac이나 Windows 컴퓨터에서 스튜디오를 여세요. 편집은 여기서도 할 수 있습니다.',
    actions: [{ label: '스튜디오 주소 복사', act: 'copyAddress' }],
  },
}

function layout({
  title,
  tone = 'neutral',
  busy,
  text,
  guide,
  note,
  next,
  actions,
  links,
}) {
  const [main, ...others] = actions ?? []
  const quiet = [...others, ...(links ?? [])]
  const body = typeof text === 'function' ? text() : text
  const press = ({ act }) =>
    typeof act === 'string' ? helperLink.actions[act] : act
  return el(
    'div',
    { class: 'helper-step', role: 'group', 'aria-label': '도우미' },
    el(
      'div',
      { class: 'helper-step__text' },
      StatusText({ label: title, tone, pulse: !!busy }),
      body && el('p', {}, body),
      guide &&
        Steps({ label: '설치 방법', steps: guide.map((title) => ({ title })) }),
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
    const then = (work) => async () => {
      try {
        await work()
        await refresh()
      } catch (e) {
        onError?.(e.message)
      }
    }
    if (session.ended)
      return layout({
        title: '로그인이 만료되었습니다',
        tone: 'warning',
        text: '맡긴 작업은 계속됩니다. 로그인하면 진행 상황이 보입니다.',
        actions: [{ label: '다시 로그인', act: then(session.signIn) }],
      })
    const id = jobId(ticket)
    const mine = !!id && taskOf(kind)?.id === id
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
    if (state !== 'ready' && !detail?.stage)
      return layout({
        ...steps[state],
        next:
          id &&
          !steps[state].elsewhere &&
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
    if (!id) return null
    return layout({
      title: [
        detail?.stage ?? '도우미에 작업을 전달하는 중',
        Number.isInteger(detail?.bakePercent) && detail.bakePercent + '%',
        detail?.minutesLeft && '약 ' + detail.minutesLeft + '분 남음',
      ]
        .filter(Boolean)
        .join(' · '),
      tone: 'success',
      busy: true,
    })
  }

  return {
    check,
    panel,
    /** Gets the helper going along with the click that asks it for work. */
    begin() {
      helperLink.actions[steps[helperLink.state]?.begin]?.()
    },
    dispose: () => unsubscribe?.(),
    /** A request made now will reach the helper without another decision. */
    get usable() {
      const { state } = helperLink
      return (
        ['ready', 'checking', 'updating'].includes(state) ||
        !!steps[state]?.begin
      )
    },
    /** What a request will ask of the editor first, if anything. */
    get intro() {
      return steps[helperLink.state]?.intro
    },
    /** Nothing more happens until the editor acts on the panel. */
    get stuck() {
      return !['ready', 'starting', 'checking', 'updating'].includes(
        helperLink.state,
      )
    },
    get available() {
      return helperLink.state === 'ready'
    },
    /** Changes whenever the panel would. */
    get view() {
      return JSON.stringify([
        session.ended,
        helperLink.state,
        helperLink.update,
        detail,
      ])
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
