import { el } from '../dom.js'
import { storyCover, storyMedia, storyPoster, uploaded } from './photos.js'

function address(value) {
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol)) return url
  } catch {}
}
const external = (url, ...children) =>
  el(
    'a',
    { href: url.href, rel: 'noopener noreferrer', target: '_blank' },
    ...children,
  )
export function serviceName(host) {
  const sub = (domain) => host === domain || host.endsWith('.' + domain)
  if (sub('instagram.com')) return 'Instagram'
  if (sub('youtube.com') || sub('youtu.be')) return 'YouTube'
  if (sub('naver.com') || sub('naver.me')) return 'Naver'
  return host.replace(/^www\./, '')
}
function sourceList(rows) {
  const links = rows.flatMap(({ url, label }) => {
    const link = address(url)
    if (!link) return []
    const service = serviceName(link.hostname)
    const icon = ['Instagram', 'YouTube', 'Naver'].includes(service)
      ? service
      : 'Link'
    const name = label.trim() || service
    return [
      el(
        'p',
        { class: 'article-links' },
        external(
          link,
          el('img', {
            src: '/brand/source-' + icon + '.svg',
            width: 20,
            height: 20,
            alt: icon === 'Link' ? '' : service,
          }),
          el('span', {}, name),
          el('span', { 'aria-hidden': 'true' }, '↗'),
        ),
      ),
    ]
  })
  return links.length
    ? el('div', { class: 'source-list record-links' }, links)
    : null
}
function credits(rows) {
  const grouped = new Map()
  for (const { role, name, url } of rows) {
    if (!name.trim()) continue
    const key = role.trim() || '참여'
    if (!grouped.has(key)) grouped.set(key, [])
    const link = address(url)
    grouped.get(key).push(link ? external(link, name) : el('span', {}, name))
  }
  return grouped.size
    ? el(
        'dl',
        { class: 'project-credits' },
        [...grouped].map(([role, names]) =>
          el('div', {}, el('dt', {}, role), el('dd', {}, names)),
        ),
      )
    : null
}
const meta = ({ date, venue }) => [date, venue].filter(Boolean).join(' · ')
const introduction = (text) => (text.trim() ? el('p', {}, text.trim()) : null)
export function createRecord(root, page, options, renderGallery) {
  const record = page.article.record
  const albums = new Map()
  const photos = (key, media) => {
    if (!media.length) return null
    albums.set(key, media)
    const element = el('div', { class: 'record-album' })
    // A common height keeps mixed portrait/landscape strips steady while
    // scrolling. The widest item must still fit inside the reader.
    const widest = Math.max(...media.map(({ width, height }) => width / height))
    element.style.setProperty('--album-ratio', String(widest))
    // The gallery template only receives fixed keys and validated local assets.
    element.innerHTML = renderGallery(key, '사진', media)
    return element
  }
  const body = el('div', { class: 'detail-body record-paper' })
  const heading = el(
    'figcaption',
    { class: 'poster-caption' },
    el('strong', {}, page.title),
    el(
      'span',
      { class: 'article-meta' },
      record.events ? '행사별 기록' : meta(record),
    ),
  )
  const cover = storyCover(page, options)
  const hero = el(
    'figure',
    { class: 'article-hero' },
    cover &&
      el(
        'button',
        {
          type: 'button',
          class: 'cover-open',
          'aria-label': page.title + ' 대표 사진 크게 보기',
        },
        el('img', {
          class: 'article-cover',
          src: cover,
          alt: page.title + ' 대표 사진',
          draggable: false,
        }),
      ),
    heading,
  )
  root.append(hero, body)
  if (record.events) {
    if (!record.events.length)
      body.append(el('p', {}, '등록된 행사가 없습니다.'))
    record.events.forEach((event, i) => {
      const title = event.title.trim() || '행사 ' + (i + 1)
      const media = event.photos
        .map((p) => uploaded(p, options?.draft))
        .filter(Boolean)
      body.append(
        el(
          'section',
          {
            class: 'partner-event',
            id: 'partner-event-' + i,
            'data-topic': title,
          },
          el('span', { class: 'record-label' }, meta(event)),
          el('h2', {}, title),
          introduction(event.intro),
          credits(event.people),
          photos('partner-' + i, media),
          sourceList(event.sources),
        ),
      )
    })
  } else {
    const media = ['gallery', 'intro'].flatMap((k) =>
      storyMedia(page, k, options).map((e) => e.media),
    )
    const poster = storyPoster(page, options)
    if (poster && !media.some((m) => m.display === poster)) {
      const { width, height } = page.article.poster ?? { width: 4, height: 5 }
      media.push({
        type: 'image',
        display: poster,
        src: poster,
        preview: poster,
        width,
        height,
      })
    }
    const sections = [
      ['intro', '소개', introduction(record.intro)],
      ['media', '사진', photos('event', media)],
      ['people', '참여진', credits(record.people)],
      ['sources', '출처', sourceList(record.sources)],
    ]
    for (const [key, label, node] of sections)
      if (node)
        body.append(
          el(
            'section',
            { id: 'project-' + key },
            key !== 'intro' && el('h2', {}, label),
            node,
          ),
        )
  }
  return albums
}
