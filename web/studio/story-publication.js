import { api, session } from '../ui.js'
import {
  Button,
  Callout,
  Dialog,
  FileButton,
  PanelNote,
  StatusText,
  confirmDialog,
  el,
} from '../ds/index.js'

const path = 'admin/stories'
const previewAddress = ({ revision, token }) =>
  '/?' + new URLSearchParams({ storyPreview: revision, token })

export function openStories({ content, flush, revision, uploading, onChange }) {
  const dialog = Dialog({
    title: '글·사진 발행',
    description:
      '현재 공개된 모델 위에 글과 사진, 공간 카드만 바꿉니다. 가구와 캐릭터, 클릭 영역은 원본 편집에서 발행하세요.',
  })
  dialog.open()
  const screen = (...nodes) => {
    dialog.body.replaceChildren(
      el('div', { class: 'story-publication' }, ...nodes),
    )
    dialog.setFooter()
  }
  const progress = (label) => screen(StatusText({ label, pulse: true }))
  function retry(error) {
    if (!dialog.isOpen) return
    const message =
      error instanceof TypeError
        ? '연결을 확인하고 다시 시도하세요.'
        : error.status === 401
          ? '로그인한 뒤 다시 시도하세요.'
          : error.message
    screen(Callout({ message, tone: 'danger', live: true }))
    dialog.setFooter(Button({ label: '다시 확인', onClick: () => load() }))
  }
  async function load(message) {
    progress('초안과 공개된 글을 비교하고 있습니다…')
    try {
      if (uploading())
        throw Error('사진을 올리고 있습니다. 완료되면 다시 확인하세요.')
      if (session.ended) await session.signIn()
      await flush()
      const status = await api(path)
      if (revision() !== status.revision)
        throw Error(
          '다른 창에서 저장한 초안이 있습니다. 스튜디오를 새로 열어 주세요.',
        )
      if (dialog.isOpen) show(status, message)
    } catch (error) {
      retry(error)
    }
  }
  async function change({ revision, token }, restore) {
    dialog.setDismissible(false)
    progress(
      restore
        ? '직전 글과 사진을 복원하고 있습니다…'
        : '글과 사진을 공개하고 있습니다…',
    )
    try {
      await api(path + (restore ? '/restore' : '/publish'), 'POST', {
        revision,
        token,
        confirmed: true,
      })
      onChange()
      await load(
        restore
          ? '직전 글과 사진을 복원했습니다. 편집 중인 초안은 그대로입니다.'
          : '글과 사진을 공개했습니다. 모델은 그대로입니다.',
      )
    } catch (error) {
      retry(error)
    } finally {
      dialog.setDismissible(true)
    }
  }
  function show(status, message) {
    const { changes, restore, review } = status
    screen(
      message && Callout({ message, tone: 'success', live: true }),
      changes.length
        ? el(
            'div',
            {},
            el('strong', {}, '공개할 변경 ' + changes.length + '건'),
            el('ul', {}, ...changes.map((label) => el('li', {}, label))),
          )
        : PanelNote('공개한 내용과 초안이 같습니다.'),
      review &&
        PanelNote(
          '검토 중인 웹 모델에도 공개한 글이 연결됩니다. 모델 교체 창을 다시 열어 확인하세요.',
        ),
      changes.length > 0 &&
        PanelNote(
          '미리보기에서 글과 사진을 확인한 뒤 공개하세요. 공개하면 모든 변경이 한 번에 적용됩니다.',
        ),
      content?.canImportLaunch &&
        !changes.length &&
        !restore.length &&
        !review &&
        FileButton({
          label: '리뉴얼 자료를 초안으로 가져오기',
          accept: '.json',
          onFile: async (file) => {
            dialog.setDismissible(false)
            dialog.setFooter()
            try {
              if (status.revision !== revision())
                throw Error('초안을 다시 확인하세요.')
              await content.importLaunch(file, progress)
              await load('초안에 저장했습니다. 미리보기에서 확인하세요.')
            } catch (error) {
              retry(error)
            } finally {
              dialog.setDismissible(true)
            }
          },
        }),
      Button({
        label: '글·사진 미리보기',
        href: previewAddress(status),
        external: true,
        iconEnd: 'external',
      }),
    )
    dialog.setFooter(
      restore.length > 0 &&
        Button({
          label: '직전 글·사진 복원',
          icon: 'reset',
          onClick: async () => {
            const agreed = await confirmDialog({
              title: '직전 글과 사진으로 되돌릴까요?',
              message:
                '현재 모델과 편집 중인 초안은 그대로 남습니다. ' +
                restore.join(', '),
              action: '직전 글·사진 복원',
            })
            if (agreed) change(status, true)
          },
        }),
      el('span', { class: 'dialog-spacer' }),
      changes.length > 0 && !message
        ? Button({
            label: '글·사진 공개하기',
            variant: 'primary',
            icon: 'publish',
            onClick: () => change(status, false),
          })
        : Button({
            label: '방문자 화면 열기',
            external: true,
            href: '/',
            iconEnd: 'external',
          }),
    )
  }
  load()
}
