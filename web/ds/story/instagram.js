import { partnerDirectory, partnerEvents } from './records.js'
import { el } from '../dom.js'
import { storyCover, storyPhotos, storyPoster } from './photos.js'
import posts from './posts.json' with { type: 'json' }

// Dates refer to the event, not the later recap. Never attach them to an
// unrelated post if an editor replaces the source.
const eventInfo = new Map([
  ['Dg_iEdpkyt8', '2026.11.21–22 · 이태원'],
  ['Dg_lsZIE-tS', '2026.11.21–22 · 이태원'],
  ['DhkKQ3vk0Hw', '2026.12.19 · 상일감자탕'],
])

// Keep all text in the editable page. A permalink on its own line starts
// the next caption. Only link complete Instagram post URLs, never HTML.
const postUrl =
  /^https:\/\/www\.instagram\.com\/(?:([a-zA-Z0-9._]+)\/)?p\/([\w-]+)\/$/
export const isInstagramPost = (url) =>
  typeof url === 'string' && postUrl.test(url)

export function postSections({ url, body }) {
  if (!isInstagramPost(url) || !body) return []
  const sections = [{ url, lines: [] }]
  for (const line of body.split(/\r?\n/)) {
    if (isInstagramPost(line.trim()))
      sections.push({ url: line.trim(), lines: [] })
    else sections.at(-1).lines.push(line)
  }
  return sections.map(({ url, lines }) => {
    const [, handle, code] = url.match(postUrl)
    const account =
      handle ?? Object.values(posts).find((p) => p.post === url)?.account
    return { url, account, code, text: lines.join('\n').trim() }
  })
}

// Preserve the source text. These posts identify credits inside the caption.
// If an editor removes the boundary, keep the revised post intact.
export function groupCaptions(sections) {
  const captions = [],
    people = []
  for (const section of sections) {
    const { code, text } = section
    if (code === 'Dg_pVfCEwxq' && text.includes('\nDJ\n')) {
      people.push(section)
      continue
    }
    const marker =
      code === 'Dg1NWcKk_Kn'
        ? '\n\nLIVE\n'
        : code === 'Dg_iEdpkyt8'
          ? '\n\n🫛두부 | '
          : null
    const start = marker ? text.indexOf(marker) : -1
    if (start < 0) captions.push(section)
    else {
      captions.push({ ...section, text: text.slice(0, start) })
      people.push({ ...section, text: text.slice(start + 2), credit: true })
    }
  }
  return { captions, people }
}

export function InstagramText(page, options) {
  const sections = postSections(page)
  if (!sections.length) return null
  const partners = page.id === 'kimjang-partners' && partnerEvents(sections)
  const info = partners ? null : eventInfo.get(sections[0].code)
  const cover = page.article?.cover && storyCover(page, options)
  const poster = storyPoster(page, options)
  const pictures = storyPhotos(page, options).filter((m) => m.display !== cover)
  const photo = (src, alt, hero = false, size) =>
    el(
      'a',
      {
        href: src,
        target: '_blank',
        rel: 'noopener',
        'aria-label': alt + ' 새 창에서 크게 보기',
      },
      el('img', {
        class: hero ? 'article-cover' : 'story-photo',
        src,
        alt,
        width: size?.width,
        height: size?.height,
        loading: hero ? 'eager' : 'lazy',
      }),
    )
  const { captions, people } = groupCaptions(sections)
  const caption = ({ text, code, credit }) =>
    el(
      'div',
      { class: 'post-caption' },
      !credit &&
        code === 'Dg1NWcKk_Kn' &&
        el('h2', {}, '당시 행사 안내 · 신청 종료'),
      text
        .split(/\n\s*\n/)
        .filter(Boolean)
        .map((p) => el('p', {}, p)),
    )
  const summary =
    page.summary && !sections.some((s) => s.text.startsWith(page.summary))
  const source = ({ text, url, account }, i) => {
    const label = text.split('\n')[0].trim()
    const excerpt = label.length > 28 ? label.slice(0, 28) + '…' : label
    return el(
      'p',
      { class: 'article-links' },
      el(
        'a',
        { href: url, target: '_blank', rel: 'noopener' },
        (excerpt || '게시물 ' + (i + 1)) +
          ' · ' +
          (account ? '@' + account : 'Instagram') +
          ' ↗',
      ),
    )
  }
  const gallery = pictures.map((image, j) =>
    photo(image.display, page.title + ' 사진 ' + (j + 1), false, image),
  )
  const hero = el(
    'figure',
    { class: 'article-hero' },
    cover && photo(cover, page.title + ' 대표 이미지', true),
    el(
      'figcaption',
      { class: 'poster-caption' },
      el('strong', {}, page.title),
      info && el('span', { class: 'article-meta' }, info),
      partners &&
        el('span', { class: 'article-meta' }, '행사별 기록 · AI 편집'),
    ),
  )
  if (partners) return [hero, partnerDirectory(partners, gallery, source)]
  return [
    hero,
    el(
      'div',
      { class: 'detail-body' },
      (summary || captions.some((s) => s.text)) &&
        el(
          'section',
          { id: 'project-intro' },
          summary && el('p', { class: 'article-links' }, page.summary),
          captions.map(caption),
        ),
      (pictures.length > 0 || poster) &&
        el(
          'section',
          { id: 'project-media' },
          el('h2', {}, '사진'),
          gallery,
          poster && photo(poster, page.title + ' 포스터'),
        ),
      people.length > 0 &&
        el(
          'section',
          { id: 'project-people' },
          el('h2', {}, '참여진'),
          people.map(caption),
        ),
      el(
        'section',
        { id: 'project-sources', class: 'source-list' },
        el('h2', {}, '출처'),
        sections.map(source),
      ),
    ),
  ]
}
