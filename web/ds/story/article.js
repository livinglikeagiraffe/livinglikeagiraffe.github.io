import { archivedProfile } from '../../../shared/story-record.mjs'
import { createRecord } from './structured.js'
import { mountContents } from './contents.js'
import {
  archivedPost,
  storyCover,
  storyFields,
  storyMedia,
  storyPhotos,
  storyPoster,
} from './photos.js'
import { mobile as mobileMedia } from './quality.js'
import { bindGalleryDrag, galleryPosition } from './gallery-drag.js'
import { createMediaViewer } from './media-viewer.js'
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ],
  )
function external(url, label) {
  if (!url) return ''
  try {
    const address = new URL(url)
    if (!/^https?:$/.test(address.protocol)) return ''
    return `<a href="${escape(address.href)}" target="_blank" rel="noopener">${escape(label)}</a>`
  } catch {
    return ''
  }
}
function gallery(key, title, media) {
  if (!media.length) return ''
  const cards = media
    .map((m, i) => {
      const video = m.type === 'video'
      const image = `<img class="media-preview" data-preview="${m.preview}" data-display="${m.display}" alt="${title} ${video ? '영상 미리보기' : '사진'} ${i + 1}" width="${m.width}" height="${m.height}" decoding="async" draggable="false">`
      const playback =
        video && !mobileMedia
          ? `<video aria-hidden="true" muted loop playsinline preload="none" data-src="${m.src}" aria-label="${title} 영상 ${i + 1}"></video>`
          : ''
      const play = video
        ? '<span class="media-play" aria-hidden="true">▶</span>'
        : ''
      return `<figure class="media-slide"${m.width && m.height ? ` style="--media-ratio:${m.width / m.height}"` : ''} aria-label="${i + 1} / ${media.length}"><button type="button" class="media-open" aria-label="${title} ${i + 1} ${video ? '영상 보기' : '크게 보기'}">${image}${playback}${play}</button></figure>`
    })
    .join('')
  return `<div class="media-gallery${media.every((m) => m.width && m.height) ? ' natural-media' : ''}${media.every((m) => m.width > m.height) ? ' landscape-media' : ''}" data-gallery="${key}" data-title="${title}"><div class="media-track" tabindex="0" aria-label="${title} 갤러리">${cards}</div><div class="gallery-controls"${media.length === 1 ? ' hidden' : ''}><span data-count aria-live="polite">01 / ${String(media.length).padStart(2, '0')}</span><div><button type="button" data-prev aria-label="${title} 이전 미디어">←</button><button type="button" data-next aria-label="${title} 다음 미디어">→</button></div></div></div>`
}
function credits(text) {
  return `<dl class="project-credits">${text
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => {
      const split = line.includes('|') ? line.indexOf('|') : line.indexOf('@')
      const role = split < 0 ? '' : line.slice(0, split).trim()
      const names = (
        split < 0 ? line : line.slice(split).replace(/^\|/, '')
      ).trim()
      const people = names
        .split(/(@[a-zA-Z0-9._]+)/g)
        .map((part) => {
          const url = archivedProfile(part)
          return url ? external(url, part) : escape(part)
        })
        .join('')
      return `<div><dt>${escape(role)}</dt><dd>${people}</dd></div>`
    })
    .join('')}</dl>`
}

// References count the original mixed album, including videos. If an editor
// replaces a featured image, use an uploaded photo still present in that
// section. Never restore an image the editor removed.
function featurePhotos(page, options) {
  const sauna = page.id === 'mental-sauna'
  const album = sauna ? 'gallery' : 'intro'
  const preferred = sauna
    ? [[13, '실제 공간 벽에 나란히 붙은 멘탈 사우나 안내와 포스터']]
    : [
        [0, '두 팔을 뻗어 철봉을 잡는 참가자'],
        [3, '프로그램 활동지를 작성하는 손'],
      ]
  const images = storyMedia(page, album, options).filter(
    ({ media }) => media.type === 'image',
  )
  const replacements = images.filter(({ ref }) => typeof ref === 'object')
  return preferred.flatMap(([id, label]) => {
    const original = images.find(({ ref }) => ref === id)
    const item = original ?? replacements.shift()
    return item
      ? [
          {
            media: item.media,
            label: original ? label : page.title + ' 현장 사진',
          },
        ]
      : []
  })
}

function inlinePhotos(photos) {
  if (!photos.length) return ''
  return `<div class="article-inline">${photos
    .map(
      ({ media, label }, i) =>
        `<button type="button" class="inline-open" data-photo="${i}" aria-label="${escape(label)} 크게 보기">
      <img src="${escape(media.display)}" width="${media.width}" height="${media.height}" alt="${escape(label)}" loading="lazy" decoding="async" draggable="false">
    </button>`,
    )
    .join('')}</div>`
}

function captionParagraphs(text) {
  return text
    .trim()
    .split(/\r?\n\s*\r?\n/)
    .filter(Boolean)
    .map((paragraph) => `<p>${escape(paragraph)}</p>`)
}

function copy(page, project, options) {
  const [heading, ...lines] = (project.body ?? '').trim().split(/\r?\n/)
  const blocks = captionParagraphs(lines.join('\n'))
  const sauna = page.id === 'mental-sauna'
  blocks.splice(sauna ? 1 : 2, 0, inlinePhotos(featurePhotos(page, options)))
  return (
    (heading ? `<h2 class="intro-heading">${escape(heading)}</h2>` : '') +
    blocks.join('')
  )
}

function poster(page, options) {
  const src = storyPoster(page, options)
  if (!src) return ''
  const { width, height } =
    page.article?.poster ??
    (page.id === 'mental-sauna'
      ? { width: 1440, height: 1800 }
      : { width: 1620, height: 2025 })
  const title = escape(page.title)
  return `<figure class="article-poster">
    <figcaption>공식 포스터</figcaption>
    <button type="button" class="hero-open" aria-label="${title} 포스터 크게 보기">
      <img class="hero-poster" loading="lazy" decoding="async" src="${escape(src)}" alt="${title} 공식 포스터" width="${escape(width)}" height="${escape(height)}">
    </button>
  </figure>`
}

export function renderArticle(page, options) {
  const project = storyFields(page)
  const sauna = page.id === 'mental-sauna'
  const extraTitle = sauna ? '비하인드' : '현장 사진'
  const title = escape(project.title)
  const date = escape(project.date ?? '')
  const venue = project.venue ? escape(project.venue) : ''
  const alt = page.article?.cover
    ? title + ' 대표 사진'
    : sauna
      ? '연희예술극장의 멘탈 사우나 단체 사진'
      : '현수막을 들고 있는 운동회 참가자 단체 사진'
  const sources = []
  const album = (key, heading, url, label) => {
    const media = storyMedia(page, key, options).map(({ media }) => media)
    const source = archivedPost(page, key, url)
    const link = external(url, source ? label + ' · @' + source.account : label)
    const caption =
      key === 'gallery' && source
        ? '<div class="album-caption">' +
          captionParagraphs(source.caption).join('') +
          '</div>'
        : ''
    if (link) sources.push('<p class="article-links">' + link + '</p>')
    if (!media.length && !caption) return ''
    return `<div class="article-album">
      <h2>${heading}</h2>
      ${gallery(key, heading, media)}
      ${caption}
    </div>`
  }
  const intro = album(
    'intro',
    '사진',
    project.url,
    sauna ? '현장 후기 원문 보기' : '프로젝트 소개 원문 보기',
  )
  const extra = album(
    'gallery',
    extraTitle,
    project.extraUrl,
    extraTitle + ' 원문 보기',
  )
  const people = project.credits?.trim()
  return `<figure class="article-hero">
    <button type="button" class="cover-open" aria-label="${alt} 크게 보기">
      <img class="article-cover" src="${escape(storyCover(page, options))}" alt="${alt}" fetchpriority="high" decoding="async" draggable="false">
    </button>
    <figcaption class="poster-caption">
      <strong>${title}</strong>
      <span class="article-meta">
        ${date ? `<time datetime="${date.replaceAll('.', '-')}">${date}</time>` : ''}${date && venue ? ' · ' : ''}${venue}
      </span>
    </figcaption>
  </figure>
  <div class="detail-body">
    <section id="project-intro">
      ${copy(page, project, options)}
    </section>
    <section id="project-media">
      ${intro}
      ${extra ? `<div id="project-gallery">${extra}</div>` : ''}
      ${poster(page, options)}
    </section>
    ${people ? `<section id="project-people"><h2>참여진</h2>${credits(people)}</section>` : ''}
    ${sources.length ? `<section id="project-sources" class="source-list"><h2>출처</h2>${sources.join('')}</section>` : ''}
    <footer class="article-author">
      <a href="https://www.instagram.com/livinglikeagiraffe_/" target="_blank" rel="noopener" aria-label="Living Like a Giraffe Instagram">
        <img src="/assets/projects/team-profile.jpg" loading="lazy" width="32" height="32" alt="Living Like a Giraffe 프로필">
        <span>Living Like a Giraffe</span>
      </a>
    </footer>
  </div>`
}

// The panel already owns its hidden title and intermediate sheet.
export function StoryArticle(root, page, options) {
  if (page.article?.record) {
    const albums = createRecord(root, page, options, gallery)
    return mountArticle(root, page, options, albums)
  }
  root.insertAdjacentHTML('beforeend', renderArticle(page, options))
  return mountArticle(root, page, options)
}

export function mountArticle(root, page, options, albums) {
  const disposers = []
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const videos = [...root.querySelectorAll('video')],
    visibility = new Map()
  let active = true,
    mediaStarted = false
  function syncVideos() {
    const canPlay = active && !mobileMedia && !document.hidden && !viewer.isOpen
    videos.forEach((video) => {
      if (canPlay && (visibility.get(video) || 0) >= 0.55) {
        if (!video.hasAttribute('src')) video.src = video.dataset.src
        video.muted = true
        video.play().catch(() => {})
      } else video.pause()
    })
  }
  const viewer = createMediaViewer({
    onOpen: () => videos.forEach((v) => v.pause()),
    onClose: syncVideos,
  })
  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) =>
        visibility.set(entry.target, entry.intersectionRatio),
      )
      syncVideos()
    },
    { threshold: [0, 0.1, 0.55, 0.9] },
  )
  const visibleImages = new Set(),
    startedImages = new WeakSet()
  const images = root.querySelectorAll('img[data-preview]')
  function upgrade(image) {
    if (
      !active ||
      !visibleImages.has(image) ||
      image.dataset.upgraded ||
      image.dataset.display === image.dataset.preview
    )
      return
    image.dataset.upgraded = 'true'
    const full = new Image()
    full.decoding = 'async'
    full.fetchPriority = 'low'
    full.src = image.dataset.display
    full
      .decode()
      .then(() => {
        if (active && image.isConnected) image.src = full.src
      })
      .catch(() => {
        delete image.dataset.upgraded
      })
  }
  const imageObserver = new IntersectionObserver(
    (entries) =>
      entries.forEach(({ target: image, isIntersecting }) => {
        if (!isIntersecting) {
          visibleImages.delete(image)
          return
        }
        visibleImages.add(image)
        if (!startedImages.has(image)) {
          startedImages.add(image)
          image.fetchPriority = 'low'
          image.onload = () => {
            image.onload = null
            upgrade(image)
          }
          image.onerror = () => {
            image.onerror = null
            upgrade(image)
          }
          image.src = image.dataset.preview
        } else if (image.complete) upgrade(image)
      }),
    { threshold: 0.01 },
  )
  function startMedia() {
    if (!active || mediaStarted) return
    mediaStarted = true
    images.forEach((image) => imageObserver.observe(image))
    videos.forEach((video) => {
      video.muted = true
      observer.observe(video)
      video.onplaying = () => video.classList.add('is-playing')
      video.onpause = () => video.classList.remove('is-playing')
    })
  }
  document.addEventListener('visibilitychange', syncVideos)
  root.querySelectorAll('[data-gallery]').forEach((gallery) => {
    const media =
      albums?.get(gallery.dataset.gallery) ??
      storyMedia(page, gallery.dataset.gallery, options).map(
        ({ media }) => media,
      )
    const track = gallery.querySelector('.media-track'),
      slides = [...track.children],
      counter = gallery.querySelector('[data-count]'),
      prev = gallery.querySelector('[data-prev]'),
      next = gallery.querySelector('[data-next]')
    let raf = 0
    const select = () => {
      const pos = galleryPosition(track)
      counter.textContent = `${String(pos.index + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`
      prev.disabled = pos.previous === undefined
      next.disabled = pos.next === undefined
    }
    const scroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(select)
    }
    const goTo = (left) => {
      if (left !== undefined)
        track.scrollTo({ left, behavior: reduced ? 'instant' : 'smooth' })
    }
    const go = (direction) => {
      const pos = galleryPosition(track)
      goTo(direction < 0 ? pos.previous : pos.next)
    }
    const size = new ResizeObserver(scroll)
    size.observe(track)
    disposers.push(bindGalleryDrag(track, goTo))
    prev.onclick = () => go(-1)
    next.onclick = () => go(1)
    track.addEventListener('scroll', scroll, { passive: true })
    const keydown = (e) => {
      if (e.target !== track) return
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault()
        go(e.key === 'ArrowRight' ? 1 : -1)
      }
    }
    track.addEventListener('keydown', keydown)
    select()
    slides.forEach((slide, i) => {
      const button = slide.querySelector('.media-open')
      button.onclick = () =>
        viewer.open(media, i, gallery.dataset.title, button)
    })
    disposers.push(() => {
      size.disconnect()
      cancelAnimationFrame(raf)
      track.removeEventListener('scroll', scroll)
      track.removeEventListener('keydown', keydown)
    })
  })
  for (const button of root.querySelectorAll('.cover-open, .hero-open')) {
    const image = button.querySelector('img')
    button.onclick = () =>
      viewer.open([{ type: 'image', src: image.src }], 0, image.alt, button)
  }
  const inline = featurePhotos(page, options).map(({ media }) => media)
  for (const button of root.querySelectorAll('.inline-open'))
    button.onclick = () =>
      viewer.open(inline, Number(button.dataset.photo), page.title, button)
  disposers.push(mountContents(root))
  const dispose = () => {
    active = false
    disposers.forEach((fn) => fn())
    observer.disconnect()
    imageObserver.disconnect()
    images.forEach((image) => {
      image.onload = image.onerror = null
    })
    document.removeEventListener('visibilitychange', syncVideos)
    viewer.destroy()
    videos.forEach((v) => {
      v.pause()
      v.removeAttribute('src')
      v.load()
    })
  }
  dispose.startMedia = startMedia
  return dispose
}

// The intermediary sheet uses photographs from the same posts as the text.
// Keep videos and their poster frames in the original article galleries.
export function mountPhotos(host, page, options) {
  const photos = storyPhotos(page, options)
  const track = document.createElement('div')
  track.className = 'reader-strip'
  track.setAttribute('role', 'group')
  track.setAttribute('aria-label', page.title + ' 사진')
  const count = document.createElement('output')
  count.className = 'sr-only'
  count.setAttribute('aria-live', 'polite')
  count.setAttribute('aria-label', '현재 사진')
  const dots = document.createElement('div')
  dots.className = 'reader-photo-dots'
  const visibleDots = Math.min(5, photos.length)
  let firstDot = 0
  dots.setAttribute('role', 'group')
  dots.setAttribute('aria-label', '사진 선택')
  dots.hidden = photos.length < 2
  let active = -1
  const viewer = createMediaViewer({ onOpen() {}, onClose() {} })
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function select(left) {
    if (left !== undefined)
      track.scrollTo({
        left,
        behavior: reduced.matches ? 'instant' : 'smooth',
      })
  }
  function step(direction) {
    const pos = galleryPosition(track)
    select(direction < 0 ? pos.previous : pos.next)
  }
  function choose(i, focus = false) {
    if (i < 0 || i >= photos.length) return
    const offset =
      track.children[i].offsetLeft - track.firstElementChild.offsetLeft
    if (focus) {
      track.scrollTo({ left: offset, behavior: 'instant' })
      update()
      dots.children[i - firstDot]?.focus({ preventScroll: true })
    } else select(Math.min(offset, track.scrollWidth - track.clientWidth))
  }
  function update() {
    if (!track.clientWidth || !photos.length) return
    const pos = galleryPosition(track)
    const progress = reduced.matches ? pos.index : pos.progress
    const lastStart = photos.length - visibleDots
    const start = Math.max(0, Math.min(lastStart, progress - 2))
    const windowStart = Math.round(start)
    // The active pill tracks the photo. Past the middle, the dots move
    // underneath it, tapering off only where the album continues.
    dots.style.setProperty('--photo', progress - start)
    dots.style.setProperty('--shift', windowStart - start)
    dots.style.setProperty('--before', Math.min(1, start))
    dots.style.setProperty('--after', Math.min(1, lastStart - start))
    if (active === pos.index && firstDot === windowStart) return
    active = pos.index
    firstDot = windowStart
    Array.from(dots.children).forEach((dot, slot) => {
      const i = firstDot + slot
      dot.setAttribute(
        'aria-label',
        '사진 ' + (i + 1) + ' / ' + photos.length + ' 보기',
      )
      dot.tabIndex = i === active ? 0 : -1
      if (i === active) dot.setAttribute('aria-current', 'true')
      else dot.removeAttribute('aria-current')
    })
    count.textContent =
      String(pos.index + 1).padStart(2, '0') +
      ' / ' +
      String(photos.length).padStart(2, '0')
  }
  photos.forEach((m, i) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute(
      'aria-label',
      page.title + ' 사진 ' + (i + 1) + ' 크게 보기',
    )
    const img = new Image()
    img.alt = page.title + ' 현장 ' + (i + 1)
    img.decoding = 'async'
    img.draggable = false
    img.loading = 'lazy'
    img.src = m.display
    button.append(img)
    button.style.setProperty('--ratio', m.width / m.height)
    button.onclick = () => viewer.open(photos, i, page.title, button)
    track.append(button)
    if (i >= visibleDots) return
    const dot = document.createElement('button')
    dot.type = 'button'
    dot.tabIndex = -1
    dot.onclick = () => choose(firstDot + i)
    dot.onkeydown = (e) => {
      const to = {
        ArrowLeft: firstDot + i - 1,
        ArrowRight: firstDot + i + 1,
        Home: 0,
        End: photos.length - 1,
      }[e.key]
      if (to === undefined) return
      e.preventDefault()
      e.stopPropagation()
      choose(to, true)
    }
    dots.append(dot)
  })
  track.onscroll = update
  host.replaceChildren(track, count, dots)
  const unbind = bindGalleryDrag(track, select)
  const size = new ResizeObserver(update)
  size.observe(track)
  update()
  function dispose() {
    size.disconnect()
    unbind()
    viewer.destroy()
    host.replaceChildren()
  }
  // Lock the actual slide before measuring it, including an interrupted
  // smooth scroll. Direct entry can only return to a matching cover.
  dispose.anchor = (src) => {
    const slide = src
      ? Array.from(track.children).find(
          (node) => node.firstElementChild.src === src,
        )
      : track.children[galleryPosition(track).index]
    if (!slide) return null
    track.scrollTo({
      left: slide.offsetLeft - track.firstElementChild.offsetLeft,
      behavior: 'instant',
    })
    update()
    return slide.firstElementChild
  }
  dispose.step = step
  return dispose
}
