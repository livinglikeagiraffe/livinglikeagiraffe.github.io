import source from '../../docs/world/web-model-producer.md?raw'
import { Button, Dialog, PanelSection, StatusText, el } from '../ds/index.js'

// The producer brief uses headings, paragraphs, emphasis and inline code.
// Insert text nodes only. Copy and download keep the original Markdown.
function paragraphs(body) {
  return body
    .trim()
    .split(/\r?\n\r?\n/)
    .map((paragraph) =>
      el(
        'p',
        {},
        ...paragraph.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part) => {
          if (part.startsWith('`')) return el('code', {}, part.slice(1, -1))
          if (part.startsWith('**')) return el('strong', {}, part.slice(2, -2))
          return part
        }),
      ),
    )
}

function openGuide() {
  const [intro, ...sections] = source.trim().split(/^## /m)
  const [title, ...body] = intro.replace(/^# /, '').split(/\r?\n/)
  const documentBody = el(
    'article',
    { 'aria-label': title },
    el('div', { class: 'web-model' }, ...paragraphs(body.join('\n'))),
    ...sections.map((section) => {
      const [heading, ...lines] = section.split(/\r?\n/)
      return PanelSection({
        title: heading,
        children: paragraphs(lines.join('\n')),
      })
    }),
  )
  const result = el('span', { role: 'status' })
  async function copy() {
    try {
      await navigator.clipboard.writeText(source)
      result.replaceChildren(
        StatusText({ label: '안내 전체를 복사했습니다.', tone: 'success' }),
      )
    } catch {
      result.replaceChildren(
        StatusText({
          label: '복사가 차단됐어요. 파일을 내려받아 전달하세요.',
          tone: 'warning',
        }),
      )
    }
  }
  const url = URL.createObjectURL(
    new Blob([source], { type: 'text/markdown;charset=utf-8' }),
  )
  const download = Button({
    label: '파일 내려받기',
    icon: 'download',
    href: url,
  })
  download.download = 'web-model-producer.md'
  Dialog({
    title,
    size: 'lg',
    description: '아래 안내를 복사하거나 파일로 내려받아 제작자에게 보내세요.',
    children: [documentBody],
    footer: [
      el(
        'div',
        { class: 'web-model__actions' },
        result,
        el('span', { class: 'dialog-spacer' }),
        download,
        Button({
          label: '전체 복사',
          icon: 'copy',
          variant: 'primary',
          onClick: copy,
        }),
      ),
    ],
    onClose: () => URL.revokeObjectURL(url),
  }).open()
}

export function producerGuideButton() {
  return Button({
    label: '제작자용 안내',
    icon: 'page',
    size: 'sm',
    onClick: openGuide,
  })
}
