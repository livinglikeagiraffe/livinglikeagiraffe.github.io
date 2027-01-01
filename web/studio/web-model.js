import { api, session, withSession } from '../ui.js'
import {
  Button,
  Callout,
  Dialog,
  FileDrop,
  GrowthBar,
  PanelNote,
  StatusText,
  Steps,
  confirmDialog,
  el,
} from '../ds/index.js'
import { sourceEditor } from './source-editor.js'
import { guideButton } from './guide.js'
import { producerGuideButton } from './web-model-producer.js'
import { followBlendZip } from './blend-zip.js'
import { inspectWebZip } from './web-zip.js'
import { reviewWebModel } from './web-model-preview.js'
import { uploadWebModel, webModelBody } from './web-model-upload.js'

const path = 'admin/web-model'
const bakePath = 'admin/blend-zip'
const liveSite = () =>
  Button({
    label: '방문자 화면 열기',
    href: '/',
    external: true,
    iconEnd: 'external',
  })
const notice = (message, tone = 'success') =>
  Callout({ message, tone, live: true })
const problem = (error) => {
  if (error.status === 401) return '다시 로그인한 뒤 시도하세요.'
  if (error.status === 413)
    return '파일이 너무 큽니다. 제작자에게 용량을 줄인 ZIP을 요청하세요.'
  if (error instanceof TypeError || error.name === 'TimeoutError')
    return '인터넷 연결을 확인하고 다시 시도하세요.'
  return error.message
}

function instructions(input) {
  return Steps({
    label: '웹 모델 교체 순서',
    steps: [
      {
        title: '원본 ZIP 하나 올리기',
        description:
          '제작자에게 받은 Blender 원본 ZIP을 풀지 말고 그대로 올리세요. 조명과 그림자를 자동으로 만듭니다.',
        state: 'current',
        content: input,
      },
      {
        title: '방과 행사 글 확인하기',
        description:
          '준비가 끝나면 데스크톱과 모바일에서 방, 사진, 글을 미리 보세요.',
      },
      {
        title: '공개하기',
        description:
          '연결을 확인하고 ‘공개하기’를 누르면 바로 바뀝니다. 문제가 있으면 여기서 직전 공개본을 복원하세요.',
      },
    ],
  })
}

// This workflow owns a private candidate, separate from the editable draft.
// Closing a review keeps it. Only explicit cancellation deletes it by id.
export function openWebModel(onChange, editing = false) {
  let disposePreview, stopWatching, upload
  function dispose() {
    stopWatching?.()
    stopWatching = null
    disposePreview?.()
    disposePreview = null
  }
  const controller = new AbortController()
  const { signal } = controller
  const dialog = Dialog({
    title: editing ? '원본 편집' : '웹 모델 교체',
    headerActions: [guideButton(), producerGuideButton()],
    description: editing
      ? '공개 모델의 가구와 조명을 조절합니다. 원본 파일은 그대로 보관합니다.'
      : '공개 중인 글과 사진을 새 공간에 연결합니다. 편집 중인 초안은 그대로 남습니다.',
    onClose() {
      controller.abort()
      dispose()
    },
  })
  dialog.open()
  function screen(...nodes) {
    dispose()
    dialog.setSize('md')
    dialog.body.replaceChildren(el('div', { class: 'web-model' }, ...nodes))
    dialog.setFooter()
  }
  function retry(error) {
    screen(
      notice(problem(error), 'danger'),
      PanelNote(
        '현재 진행 중인 작업이나 미리보기가 있는지 확인한 뒤 다시 시도하세요.',
      ),
    )
    dialog.setFooter(Button({ label: '최신 상태 확인', onClick: load }))
  }
  async function load() {
    screen(StatusText({ label: '공개 상태를 확인하는 중…', pulse: true }))
    try {
      if (session.ended) await session.signIn()
      const state = await api(path, 'GET', undefined, signal)
      if (dialog.isOpen) show(state)
    } catch (error) {
      if (dialog.isOpen) retry(error)
    }
  }

  async function submit(state, file, link = editing) {
    const meter = el('div', { class: 'web-model__meter' })
    screen(
      el('strong', {}, file.name),
      meter,
      PanelNote(
        '전송이 끝날 때까지 창을 열어 두세요. 공개 전에는 방문자 화면이 바뀌지 않습니다.',
      ),
    )
    dialog.setFooter(Button({ label: '취소', onClick: dialog.close }))
    function progress(label, percent) {
      meter.replaceChildren(
        GrowthBar({ label, percent }),
        StatusText({
          label:
            percent == null ? label : label + ' · ' + Math.round(percent) + '%',
          pulse: true,
        }),
      )
    }
    progress('파일을 검사하는 중', 0)
    try {
      const data = await inspectWebZip(file, {
        signal,
        onProgress: (percent) => progress('파일을 검사하는 중', percent),
      })
      if (!dialog.isOpen) return
      if (link && !data.source)
        throw Error('공개할 때 쓴 Blender 원본 ZIP을 선택하세요.')
      const body = data.source ?? webModelBody(state.token, data)
      const route = data.source
        ? bakePath +
          '?' +
          new URLSearchParams({
            token: state.token,
            ...(link && { link: '1' }),
          })
        : path
      const sending = data.source
        ? '원본 ZIP을 올리는 중'
        : '웹용 모델을 올리는 중'
      const response = await withSession(route, 'POST', () => {
        progress(sending, 0)
        return uploadWebModel(route, body, signal, (percent) =>
          percent === 100
            ? progress(
                data.source
                  ? '원본을 확인하는 중…'
                  : '방과 행사 연결을 확인하는 중…',
              )
            : progress(sending, percent),
        )
      })
      if (!dialog.isOpen) return
      if (!response.ok || !(response.data?.review || response.data?.bake))
        throw Object.assign(
          Error(
            response.data?.error ||
              '파일을 올리지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.',
          ),
          { status: response.status },
        )
      if (response.data.bake) upload = { id: response.data.bake.id, file }
      show(response.data)
    } catch (error) {
      if (!dialog.isOpen) return
      if (error.status === 409) return retry(error)
      if (link) return retry(error)
      start(state, notice(problem(error), 'danger'), file)
    }
  }

  // Publication and restoration take effect at the server. With the request
  // in flight the operator can no longer cancel it by dismissing the dialog.
  async function change(label, route, data, success, file) {
    dialog.setDismissible(false)
    screen(StatusText({ label, pulse: true }))
    try {
      const state = await api(
        route,
        data ? 'POST' : 'DELETE',
        data,
        AbortSignal.timeout(90_000),
      )
      if (file && !state.review && !state.bake) {
        upload = null
        return submit(state, file)
      }
      show(state, notice(success))
      onChange?.(state)
    } catch (error) {
      retry(error)
    } finally {
      dialog.setDismissible(true)
    }
  }
  function start(state, message, file) {
    const input = FileDrop({
      label: 'ZIP 파일을 끌어놓거나 선택',
      description: '원본 ZIP 96MB 이내 · 기존 웹용 ZIP도 자동 인식',
      accept: '.zip',
      onError: (error) => start(state, notice(error, 'danger')),
      onFile: (next) => submit(state, next),
    })
    screen(
      message,
      instructions(input),
      PanelNote(
        '글과 사진은 ‘콘텐츠’에서 따로 발행하세요. 가구와 조명을 수정하려면 Blender 원본 ZIP을 사용하세요. 웹용 ZIP은 원본을 편집할 수 없습니다.',
      ),
    )
    dialog.setFooter(
      state.recovery &&
        Button({
          label: '이전 원본 복원',
          onClick: async () => {
            if (
              await confirmDialog({
                title: '보관한 이전 원본으로 복원할까요?',
                message:
                  '방문자가 보는 공간이 이전 버전으로 바뀝니다. 현재 글과 사진은 유지되며 이전 원본은 편집할 수 없습니다.',
                action: '이전 원본 복원',
              })
            )
              change(
                '복원하는 중…',
                path + '/recovery',
                { token: state.token },
                '이전 원본을 복원했습니다.',
              )
          },
        }),
      state.previous &&
        Button({
          label: '직전 공개본 복원',
          icon: 'reset',
          onClick: async () => {
            const agreed = await confirmDialog({
              title: '직전 공개본으로 되돌릴까요?',
              message:
                '공간을 직전 공개본으로 되돌립니다. 현재 공개한 글과 사진, 편집 중인 초안은 그대로 남습니다.',
              action: '직전 공개본 복원',
            })
            if (agreed)
              change(
                '직전 공개본을 복원하는 중…',
                path + '/restore',
                { token: state.token },
                '직전 공개본을 복원했습니다.',
              )
          },
        }),
      el('span', { class: 'dialog-spacer' }),
      file
        ? Button({ label: '다시 시도', onClick: () => submit(state, file) })
        : liveSite(),
    )
  }
  async function edit(state, message) {
    screen(
      StatusText({ label: '공개 모델의 원본을 확인하는 중…', pulse: true }),
    )
    try {
      const data = await api(bakePath + '/editor', 'GET', undefined, signal)
      if (!dialog.isOpen) return
      if (data.busy || state.token !== data.token) return load()
      if (data.linked) {
        disposePreview = sourceEditor(dialog, data, message, (edits) =>
          change(
            '비공개 베이킹을 요청하는 중…',
            bakePath + '/editor',
            { token: data.token, edits },
            '수정값을 저장했습니다.',
          ),
        )
      } else if (data.canLink) {
        screen(
          PanelNote(
            '처음 한 번만 현재 공개본을 만든 Blender 원본 ZIP을 연결하세요. 방, 가구 위치와 카메라를 대조한 뒤 비공개로 보관합니다. 공개 화면은 바뀌지 않습니다.',
          ),
          FileDrop({
            label: '현재 Blender 원본 연결',
            description: '제작 원본 ZIP 96MB 이내',
            accept: '.zip',
            onFile: (file) => submit(state, file, true),
            onError: (error) => retry(Error(error)),
          }),
        )
      } else
        screen(
          PanelNote(
            '이 모델은 복원하거나 열람할 수 있습니다. 편집하려면 웹 모델 교체에서 Blender 원본으로 만든 공개본을 선택하세요.',
          ),
        )
    } catch (error) {
      if (dialog.isOpen) retry(error)
    }
  }
  function baking(bake) {
    const route = bakePath + '/' + encodeURIComponent(bake.id)
    if (bake.stage === 'failed') {
      screen(
        notice('원본으로 화면을 만들지 못했습니다.', 'danger'),
        PanelNote(bake.error || '원본을 확인한 뒤 다시 시도하세요.'),
        PanelNote(
          '공개한 화면은 그대로입니다. 파일에 문제가 있으면 제작자에게 위 내용을 전달하세요.',
        ),
      )
      const clear = (file) =>
        change(
          '다시 올릴 준비를 하는 중…',
          route,
          undefined,
          bake.editing
            ? '수정값을 확인하고 다시 저장하세요.'
            : '원본 ZIP을 다시 선택하세요.',
          file,
        )
      dialog.setFooter(
        Button({
          label: bake.editing ? '수정값 다시 확인' : '파일 다시 선택',
          onClick: () => clear(),
        }),
        upload?.id === bake.id &&
          Button({
            label: '다시 시도',
            variant: 'primary',
            onClick: () => clear(upload.file),
          }),
      )
      return
    }
    const meter = el('div', { class: 'web-model__meter', role: 'status' })
    const stages = {
      queued: '작업 순서를 기다리는 중',
      rendering: bake.linking
        ? '방과 가구, 카메라를 대조하는 중'
        : '원본의 조명과 그림자를 만드는 중',
      packing: '미리보기와 행사 연결을 준비하는 중',
    }
    let last
    function display(label) {
      if (label === last) return
      last = label
      meter.replaceChildren(
        GrowthBar({ label }),
        StatusText({ label, pulse: true }),
      )
    }
    const update = ({ stage }) => display(stages[stage] || '원본을 준비하는 중')
    update(bake)
    screen(
      el(
        'strong',
        {},
        bake.editing ? '수정값을 저장했습니다.' : '원본 ZIP을 받았습니다.',
      ),
      meter,
      PanelNote(
        '시간이 걸릴 수 있습니다. 창을 닫아도 작업은 계속됩니다. 나중에 ‘웹 모델 교체’를 열면 이어서 확인할 수 있습니다.',
      ),
      PanelNote(
        bake.linking
          ? '확인이 끝나면 고급 → 원본 편집에서 수정할 수 있습니다.'
          : '준비가 끝나면 비공개 미리보기가 열립니다. 공개 전까지 방문자는 기존 화면을 봅니다.',
      ),
    )
    dialog.setFooter(
      Button({
        label: '작업 취소',
        variant: 'ghost',
        onClick: async () => {
          stopWatching?.()
          const agreed = await confirmDialog({
            title: '원본 작업을 취소할까요?',
            message: bake.editing
              ? '고급 → 원본 편집에서 다시 저장할 수 있습니다. 공개 화면은 그대로입니다.'
              : '다시 만들려면 ZIP을 다시 올려야 합니다. 현재 공개한 화면은 그대로입니다.',
            action: '작업 취소',
            cancel: '계속 만들기',
          })
          if (!dialog.isOpen) return
          if (!agreed) return load()
          change(
            '작업을 취소하는 중…',
            route,
            undefined,
            '작업을 취소했습니다. 공개 중인 화면은 그대로입니다.',
          )
        },
      }),
      el('span', { class: 'dialog-spacer' }),
      Button({ label: '나중에 확인', onClick: dialog.close }),
    )
    stopWatching = followBlendZip({
      id: bake.id,
      read: (signal) => api(path, 'GET', undefined, signal),
      update,
      finish: (state) => {
        if (bake.linking && !state.bake) onChange?.(state)
        show(state)
      },
      error: retry,
      reconnect: () =>
        display(
          '작업 상태를 다시 확인하는 중입니다. 인터넷 연결을 확인하세요.',
        ),
    })
  }
  function show(state, message) {
    dispose()
    const { review, bake } = state
    if (upload?.id !== bake?.id) upload = null
    if (bake) return baking(bake)
    if (!review && editing) return edit(state, message)
    if (!review)
      return start(
        state,
        message ??
          (state.published && notice('방문자는 지금 웹 모델을 보고 있습니다.')),
      )
    const route = path + '/' + encodeURIComponent(review.id)
    disposePreview = reviewWebModel(dialog, review, {
      cancel: async () => {
        const agreed = await confirmDialog({
          title: '교체를 취소할까요?',
          message:
            '비공개 미리보기를 지웁니다. 다시 보려면 수정값을 다시 저장하거나 ZIP을 다시 올리세요. 공개 중인 화면은 그대로입니다.',
          action: '교체 취소',
          cancel: '계속 확인하기',
        })
        if (agreed)
          change(
            '교체를 취소하는 중…',
            route,
            undefined,
            '교체를 취소했습니다. 공개 중인 화면은 그대로입니다.',
          )
      },
      publish: () =>
        change(
          '새 웹 모델을 공개하는 중…',
          route + '/publish',
          { confirmed: true, token: state.token },
          '웹 모델을 공개했습니다. 방문자 화면에서 확인하세요.',
        ),
    })
  }
  load()
}
