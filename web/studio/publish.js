import { helperControls, rememberTask } from './helper-controls.js'
import { api, session } from '../ui.js'
import {
  el,
  Badge,
  Button,
  Callout,
  Popover,
  StatusText,
  Steps,
  confirmDialog,
  toast,
} from '../ds/index.js'
import { bakeBar, bakeText, bakeTime, firstBake } from './bake-progress.js'
import { previewReview } from './preview.js'

const building = (job) => ['대기', '베이크', '최적화'].includes(job?.status)
const stages = [
  ['대기', '순서 대기'],
  ['베이크', '조명 굽기'],
  ['최적화', '휴대폰용 최적화'],
]

// State pattern, table form: classify() names the situation once and each
// state describes everything the control shows for it. Adding a server state
// means adding one entry here instead of another branch in the renderer.
const busyBadge = (job, percent = job.bakePercent) => [
  Number.isInteger(percent)
    ? '조명 굽기 · ' + percent + '%'
    : stages.find(([id]) => id === job.status)[1] + '…',
  'neutral',
]
const states = {
  live: {
    badge: null,
    status: ['방문자가 이 모델을 보고 있습니다', 'success'],
    primary: { label: '공개본이 최신입니다' },
    steps: ['done', 'done', 'done'],
  },
  idle: {
    badge: null,
    status: ['공개되지 않은 변경이 있습니다', 'warning'],
    primary: { label: '공개 전 미리보기 만들기', action: 'prepare' },
    steps: ['current', 'upcoming', 'upcoming'],
  },
  failed: {
    badge: null,
    status: ['공개되지 않은 변경이 있습니다', 'warning'],
    primary: { label: '다시 만들기', action: 'prepare' },
    steps: ['current', 'upcoming', 'upcoming'],
  },
  preparing: {
    badge: busyBadge,
    status: ['공개 전 미리보기를 만드는 중입니다', 'warning'],
    primary: { label: '만드는 중…' },
    steps: ['current', 'upcoming', 'upcoming'],
  },
  ready: {
    badge: () => ['검토 가능', 'highlight'],
    status: ['공개 전 미리보기가 준비되었습니다', 'success'],
    primary: { label: '공개 전 미리보기 열기', action: 'review' },
    steps: ['done', 'current', 'upcoming'],
  },
  publishing: {
    badge: busyBadge,
    status: ['공개 파일을 만드는 중입니다', 'warning'],
    primary: { label: '발행 처리 중…' },
    steps: ['done', 'done', 'current'],
  },
}

function classify(status, revision) {
  const job = status?.job
  const current = job?.revision === revision
  if (job?.kind === 'publish' && building(job)) return 'publishing'
  if (current && job.kind === 'review' && building(job)) return 'preparing'
  if (current && job.kind === 'review' && job.status === '검토 가능')
    return 'ready'
  if (!status?.webModel && (status?.published === revision || status?.sceneRevision === revision)) return 'live'
  if (current && job.status === '실패') return 'failed'
  return 'idle'
}

// The publish control lives in the top bar. Its popover walks through
// prepare → review → publish and always says what the visitor sees now.
export function publishControl({ flush, revision, onError, onWorld, helper = false }) {
  const controls =
    helper &&
    helperControls('publish', {
      onError,
      onChange: () => refresh().catch(() => {}),
    })
  let status = null,
    watched = null,
    cancelled = false,
    // The result became ready while the editor was in another tab.
    unseen = false,
    shown = null
  const title = document.title
  document.addEventListener('visibilitychange', () => {
    unseen &&= document.hidden
    if (helper && status) showTitle()
  })
  const badgeSlot = el('span', { class: 'publish-badge' })
  const trigger = Button({
    label: '발행',
    icon: 'publish',
    variant: 'primary',
    badge: badgeSlot,
  })
  // Reads out each new stage, wherever the panel is; percentages stay silent.
  const announcer = el('span', { class: 'sr-only', role: 'status' })
  const popover = Popover({
    trigger,
    label: '발행',
    width: 'lg',
    placement: 'bottom-end',
    content: () => panel(),
  })

  async function run(fn) {
    try {
      await fn()
    } catch (e) {
      onError(e.message)
    }
    await refresh().catch((e) => session.ended || onError(e.message))
  }
  const actions = {
    async prepare() {
      // Opening the app needs the click itself, before anything is awaited.
      if (helper) controls.begin()
      await flush()
      cancelled = false
      const job = await api('admin/reviews', 'POST', { revision: revision() })
      if (helper) rememberTask('publish', job.job)
    },
    async review() {
      popover.close()
      await previewReview(status.job.id, refresh, status.webModel ? status.webToken : null)
    },
  }
  async function cancel() {
    const agreed = await confirmDialog({
      title: '결과 만들기를 취소할까요?',
      message: '지금까지 만든 것은 버리고, 다시 만들려면 처음부터 시작합니다.',
      action: '만들기 취소',
      cancel: '계속 만들기',
    })
    if (!agreed) return
    watched = null
    await api('admin/reviews/cancel', 'POST', { job: status.job.id })
  }
  async function direct() {
    const agreed = await confirmDialog({
      title: '확인하지 않고 바로 공개할까요?',
      message: '처리가 끝나는 즉시 방문자 화면이 바뀝니다.',
      action: '바로 발행',
    })
    if (!agreed) return
    await flush()
    await api('admin/publish', 'POST', { revision: revision() })
  }
  async function restore() {
    const token = status.webToken
    const agreed = await confirmDialog({
      title: '직전 공개본으로 되돌릴까요?',
      message: '직전 모델로 되돌립니다. 공개한 글과 사진, 편집 중인 초안은 그대로 남습니다.',
      action: '직전 공개본 복원',
    })
    if (!agreed) return
    await api('admin/restore', 'POST', { token })
  }

  let confirmed = null
  async function refresh() {
    const before = building(status?.job) && status.job.id
    status = await api('admin/status')
    if (status.published && confirmed !== status.published) {
      const published = status.published
      try {
        const live = await api('world?verify=' + encodeURIComponent(published))
        if (live.id === published && status.published === published && confirmed !== published) {
          confirmed = published
          onWorld?.(live)
        }
      } catch {
        /* Leave the publication unconfirmed until the next refresh. */
      }
    }
    if (helper)
      await controls.check(status.helper, status.job?.status === '대기')
    const job = status.job
    // Saving the draft drops a review prepared for an older revision; tell the
    // operator instead of silently returning to the first step.
    const pending =
      job?.kind === 'review' && (building(job) || job.status === '검토 가능')
    if (watched && !(pending && job.revision === watched)) {
      if (job?.revision !== watched) cancelled = true
      watched = null
    }
    if (pending) {
      if (before === job.id && !building(job)) {
        unseen = document.hidden
        toast('공개 전 미리보기가 준비되었습니다.', {
          action: { label: '열어 보기', onClick: () => run(actions.review) },
          duration: 12000,
        })
      }
      watched = job.revision
      cancelled = false
    }
    if (before && before === job?.id && job.status === '실패')
      onError('결과를 만들지 못했습니다. 발행에서 이유를 확인하세요.')
    render()
    return status
  }

  function render() {
    const view = JSON.stringify([
      status,
      revision(),
      confirmed,
      cancelled,
      session.ended,
      controls?.view,
    ])
    if (helper) showTitle()
    if (view === shown) return
    shown = view
    const key = classify(status, revision())
    const state = states[key]
    const badge =
      (session.ended && ['로그인 필요', 'warning']) ||
      (controls?.stuck &&
        building(status.job) &&
        status.job.status === '대기' && ['도우미 필요', 'warning']) ||
      state.badge?.(status.job, controls?.bakePercent) ||
      (cancelled ? ['다시 만들기', 'warning'] : null)
    badgeSlot.replaceChildren(
      badge ? Badge({ label: badge[0], tone: badge[1] }) : '',
    )
    const [stage] = session.ended ? [''] : statusOf(key)
    if (building(status.job) && announcer.textContent !== stage)
      announcer.textContent = stage
    popover.refresh()
  }

  const statusOf = (key) =>
    helper && status.job?.status === '대기' && !controls.available
      ? ['도우미를 기다리는 중입니다', 'warning']
      : states[key].status

  // A bake takes minutes, so the browser tab says how far it is.
  function showTitle() {
    const percent =
      building(status.job) && !session.ended ? controls.bakePercent : null
    document.title =
      (unseen
        ? '✓ 미리보기 준비됨 · '
        : Number.isInteger(percent)
          ? percent + '% · '
          : '') + title
  }

  // Only making a preview needs this computer. Reviewing, publishing and
  // restoring happen on the server, so those screens never mention the helper.
  function helperStep(key) {
    if (['idle', 'failed'].includes(key))
      return controls.usable ? null : controls.panel({ refresh })
    if (['preparing', 'publishing'].includes(key))
      return controls.panel({
        ticket: status.helper,
        waiting: status.job.status === '대기',
        refresh,
      })
    return null
  }
  function helperText(key) {
    return {
      idle:
        controls.usable &&
        [
          status.baked
            ? '가구와 조명이 그대로라 금방 만듭니다.'
            : '이 컴퓨터에서 조명을 구워 방문자에게 보일 장면을 만듭니다. ' +
              bakeTime,
          controls.intro,
        ]
          .filter(Boolean)
          .join(' '),
      preparing:
        controls.working &&
        '창을 닫아도 계속됩니다. 글과 캐릭터는 고쳐도 되고, 가구나 조명을 고치면 다시 만들어야 합니다.',
      ready: '장면을 확인한 뒤 ‘이 결과 공개’를 누르세요.',
      publishing: '작업을 마치면 바로 공개됩니다.',
    }[key]
  }

  function meter(job) {
    const at = stages.findIndex(([id]) => id === job.status)
    return el(
      'div',
      { class: 'publish-meter', 'aria-label': '진행 단계' },
      ...stages.map(([, name], n) =>
        el(
          'span',
          {
            class: 'publish-meter__stage',
            'data-state': n < at ? 'done' : n === at ? 'current' : 'upcoming',
          },
          name,
        ),
      ),
      job.status === '베이크' && bakeStatus(job),
    )
  }
  const bakeStatus = (job) => {
    const progress = { ...job, stage: '조명 굽기' }
    return el(
      'div',
      { class: 'publish-meter__bake' },
      bakeBar(progress),
      el('p', {}, bakeText(progress)),
      firstBake(progress) && el('small', {}, firstBake(progress)),
    )
  }

  function panel() {
    if (!status)
      return [
        el('p', { class: 'publish-panel__loading' }, '상태를 불러오는 중…'),
      ]
    if (session.ended)
      return el(
        'div',
        { class: 'publish-panel' },
        el(
          'header',
          { class: 'publish-panel__head' },
          el('strong', { class: 'publish-panel__title' }, '발행'),
          StatusText({ label: '로그인이 만료되었습니다', tone: 'warning' }),
        ),
        building(status.job) &&
          el(
            'p',
            {},
            '맡긴 작업은 계속됩니다. 로그인하면 진행 상황이 보입니다.',
          ),
        Button({
          label: '다시 로그인',
          variant: 'primary',
          wide: true,
          onClick: () => session.signIn(),
        }),
      )
    const key = classify(status, revision())
    const state = states[key]
    const [statusLabel, tone] = statusOf(key)
    const busy = key === 'preparing' || key === 'publishing'
    const text = helper && helperText(key)
    // With a helper, the panel shows one main action: the connection step
    // while it is unfinished, then the publishing step.
    const showPrimary =
      !helper ||
      state.primary.action === 'review' ||
      (state.primary.action === 'prepare' && controls.usable)
    const directButton = Button({
      label: '검토 없이 바로 발행',
      variant: 'link',
      disabled: key !== 'idle' && key !== 'failed',
      onClick: () => run(direct),
    })
    return el(
      'div',
      { class: 'publish-panel' },
      el(
        'header',
        { class: 'publish-panel__head' },
        el('strong', { class: 'publish-panel__title' }, '발행'),
        StatusText({ label: statusLabel, tone, pulse: busy }),
      ),
      !status.webModel &&
        Callout({
          message: '장면과 배치만 공개합니다. 행사 글과 사진, 방 카드는 콘텐츠에서 따로 발행하세요.',
        }),
      status.webModel &&
        Callout({
          tone: 'warning',
          title: '방문자는 지금 웹 모델을 보고 있습니다.',
          message:
            '여기서 원본을 발행하면 웹 모델이 바뀝니다. 공개한 글과 사진은 유지됩니다.',
        }),
      !helper &&
        Steps({
          label: '발행 단계',
          steps: [
            {
              title: '공개 전 미리보기 만들기',
              description:
                '방문자에게 보일 장면을 만듭니다. 창을 닫아도 계속됩니다.' +
                (key === 'idle' && !status.baked ? ' ' + bakeTime : ''),
              state: state.steps[0],
              content: key === 'preparing' ? meter(status.job) : null,
            },
            {
              title: '확인',
              description: '방문자가 볼 화면 그대로 눌러 봅니다.',
              state: state.steps[1],
            },
            {
              title: '공개',
              description: '미리보기에서 ‘이 결과 공개’를 누릅니다.',
              state: state.steps[2],
              content: key === 'publishing' ? meter(status.job) : null,
            },
          ],
        }),
      text && el('p', {}, text),
      helper && helperStep(key),
      cancelled && !['preparing', 'ready'].includes(key)
        ? Callout({
            tone: 'warning',
            message:
              '그 뒤에 초안이 바뀌어 만든 미리보기가 취소되었습니다. 다시 만드세요.',
          })
        : null,
      key === 'failed'
        ? Callout({
            tone: 'danger',
            message: '처리 실패 · ' + (status.job.error || status.job.status),
          })
        : null,
      showPrimary &&
        Button({
          label: state.primary.label,
          variant: 'primary',
          wide: true,
          icon:
            state.primary.action === 'review'
              ? 'preview'
              : state.primary.action
                ? 'publish'
                : undefined,
          disabled: !state.primary.action,
          onClick: state.primary.action
            ? () => run(actions[state.primary.action])
            : undefined,
        }),
      el(
        'footer',
        { class: 'publish-panel__foot' },
        // Asking again while one is ready would only return that one.
        key === 'live' &&
          (!helper || controls.usable) &&
          Button({
            label: '다시 만들기',
            variant: 'link',
            onClick: () => run(actions.prepare),
          }),
        !helper && !status.webModel && directButton,
        helper &&
          busy &&
          Button({
            label: '만들기 취소',
            variant: 'link',
            onClick: () => run(cancel),
          }),
        status.previous
          ? Button({
              label: '직전 공개본 복원',
              variant: 'link',
              onClick: () => run(restore),
            })
          : null,
        status.published &&
          confirmed !== status.published &&
          el(
            'small',
            { class: 'publish-panel__version' },
            '방문자 화면에 반영하는 중',
          ),
      ),
    )
  }

  session.subscribe(() => status && render())
  popover.element.append(announcer)
  return {
    element: popover.element,
    refresh,
    close: () => popover.close(),
    get making() {
      return building(status?.job)
    },
    get helperAvailable() {
      return !!controls?.available
    },
  }
}
