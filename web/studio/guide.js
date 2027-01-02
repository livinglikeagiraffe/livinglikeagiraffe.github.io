import { api, session } from '../ui.js'
import {
  Button,
  Dialog,
  FileButton,
  PanelSection,
  StatusText,
  el,
} from '../ds/index.js'

const pdf = '/api/admin/studio-guide.pdf'

function openGuide() {
  const open = (label, page) =>
    Button({
      label,
      href: page ? pdf + '#page=' + page : pdf,
      external: true,
      iconEnd: 'external',
      variant: page ? 'link' : 'primary',
      size: page ? 'sm' : 'md',
    })
  const download = Button({
    label: 'PDF 다운로드',
    icon: 'download',
    href: pdf,
  })
  download.download = '리라지-스튜디오-사용-가이드.pdf'
  const chapters = [
    open('3쪽부터 보기', 3),
    open('6쪽부터 보기', 6),
    open('13쪽부터 보기', 13),
  ]
  for (const link of chapters) link.hidden = true
  const dialog = Dialog({
    title: '스튜디오 사용 가이드',
    description: '공간과 글·사진은 따로 공개하고 따로 복원합니다.',
    children: [
      PanelSection({
        title: '공간 바꾸기',
        action: chapters[0],
        children: [
          el(
            'p',
            {},
            '웹 모델 교체에서 Blender 원본 ZIP을 올리세요. 베이킹이 끝나면 데스크톱과 모바일에서 방과 행사를 확인한 뒤 공개하기를 누릅니다.',
          ),
          el(
            'p',
            {},
            '되돌리려면 웹 모델 교체 → 직전 공개본 복원을 선택하세요.',
          ),
        ],
      }),
      PanelSection({
        title: '행사 글과 사진 수정하기',
        action: chapters[1],
        children: [
          el(
            'p',
            {},
            '콘텐츠 → 행사 페이지에서 글과 사진을 고치세요. 저장됨이 보이면 글·사진 발행에서 전체 변경을 미리 보고 글·사진 공개하기를 누릅니다.',
          ),
          el(
            'p',
            {},
            '되돌리려면 글·사진 발행 → 직전 글·사진 복원을 선택하세요.',
          ),
        ],
      }),
      PanelSection({
        title: '가구와 조명 수정하기',
        action: chapters[2],
        children: [
          el(
            'p',
            {},
            '고급 → 원본 편집에서 방과 항목을 고르고 위치나 밝기를 바꾸세요. 저장하고 자동 베이킹을 누르면 비공개 미리보기를 만듭니다.',
          ),
          el(
            'p',
            {},
            '저장 후에는 창을 닫아도 됩니다. 원본 편집을 다시 열어 두 화면과 행사 연결을 확인한 뒤 공개하세요. 이전 모델은 복원용으로 보관합니다.',
          ),
        ],
      }),
      Button({
        label: '방문자 화면 열기',
        href: '/',
        variant: 'link',
        external: true,
        iconEnd: 'external',
      }),
    ],
  })
  dialog.open()

  async function check(file) {
    const show = (...children) =>
      dialog.setFooter(el('div', { class: 'web-model__actions' }, ...children))
    show(StatusText({ label: file ? '안내서 등록 중…' : '안내서 확인 중…' }))
    try {
      if (session.ended && !(await session.signIn())) throw Error()
      const status = file
        ? await api('admin/studio-guide.pdf', 'PUT', file)
        : await api('admin/studio-guide')
      if (!dialog.isOpen) return
      if (status.ready) {
        for (const link of chapters) link.hidden = false
        show(download, open('PDF 새 탭에서 열기'))
        return
      }
      show(
        StatusText({ label: '아직 등록된 PDF가 없습니다.' }),
        FileButton({ label: '개정판 등록', accept: '.pdf', onFile: check }),
      )
    } catch (error) {
      if (!dialog.isOpen) return
      show(
        StatusText({
          label:
            error.status === 400
              ? error.message
              : '로그인과 인터넷 연결을 확인하세요.',
          tone: 'danger',
        }),
        Button({ label: '다시 확인', onClick: () => check() }),
      )
    }
  }
  check()
}

export function guideButton() {
  return Button({
    label: '사용 가이드',
    icon: 'page',
    variant: 'ghost',
    onClick: openGuide,
  })
}
