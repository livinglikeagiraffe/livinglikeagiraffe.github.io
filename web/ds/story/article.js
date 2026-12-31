import { storyFields, storyMedia, storyPhotos, storyPoster } from './photos.js'
import { mobile as mobileMedia } from './quality.js'
import { bindGalleryDrag } from './gallery-drag.js'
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
      return `<figure class="media-slide"${m.width && m.height ? ` style="--media-ratio:${m.width / m.height}"` : ''} aria-label="${i + 1} / ${media.length}"><button class="media-open" aria-label="${title} ${i + 1} ${video ? '영상 보기' : '크게 보기'}">${image}${playback}${play}</button></figure>`
    })
    .join('')
  return `<div class="media-gallery${media.every((m) => m.width && m.height) ? ' natural-media' : ''}${media.every((m) => m.width > m.height) ? ' landscape-media' : ''}" data-gallery="${key}" data-title="${title}"><div class="media-track" tabindex="0" aria-label="${title} 갤러리">${cards}</div><div class="gallery-controls"><span data-count aria-live="polite">01 / ${String(media.length).padStart(2, '0')}</span><div><button data-prev aria-label="${title} 이전 미디어">←</button><button data-next aria-label="${title} 다음 미디어">→</button></div></div></div>`
}
function copy(body) {
  const [heading, ...lines] = body.split('\n')
  const paragraphs = lines.join('\n').trim()
  return (
    `<h3 class="intro-heading">${escape(heading)}</h3>` +
    (paragraphs
      ? paragraphs
          .split(/\n\s*\n/)
          .map((p) => `<p>${escape(p.replace(/\s*\n\s*/g, ' '))}</p>`)
          .join('')
      : '')
  )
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
        .map((part) =>
          part.startsWith('@') && /^@[a-zA-Z0-9._]+$/.test(part)
            ? external('https://www.instagram.com/' + part.slice(1) + '/', part)
            : escape(part),
        )
        .join('')
      return `<div><dt>${escape(role)}</dt><dd>${people}</dd></div>`
    })
    .join('')}</dl>`
}

export function renderArticle(page, options) {
  const project = storyFields(page)
  const sauna = project.id === 'mental-sauna'
  const extraTitle = sauna ? 'BTS' : '현장 사진'
  const sections = [
    {
      key: 'project-intro',
      title: '프로젝트 소개',
      album: 'intro',
      url: project.url,
      link: sauna ? '현장 영상과 후기' : '프로젝트 소개',
      text: copy(project.body),
    },
    {
      key: 'project-gallery',
      title: extraTitle,
      album: 'gallery',
      url: project.extraUrl,
      link: extraTitle,
      text: '',
    },
  ]
  if (project.credits.trim())
    sections.push({
      key: 'project-people',
      title: '만든 사람들',
      text: credits(project.credits),
    })
  const title = escape(project.title)
  const date = escape(project.date)
  const poster = escape(storyPoster(page, options))
  const toc = sections.map((s) => `<a href="#${s.key}">${s.title}</a>`).join('')
  const body = sections
    .map((s) => {
      const media = s.album
        ? storyMedia(page, s.album, options).map((item) => item.media)
        : []
      const link = external(s.url, s.link)
      return `<section id="${s.key}"><h2>${s.title}</h2>${gallery(s.album, s.title, media)}${s.text}${link ? '<p class="article-links">' + link + '</p>' : ''}</section>`
    })
    .join('')
  return `<figure class="article-hero"><button class="hero-open" aria-label="${title} 포스터 크게 보기"><img class="hero-poster" fetchpriority="high" loading="eager" decoding="sync" src="${poster}" alt="${title} 공식 포스터" width="1440" height="1800"></button><figcaption class="poster-caption"><strong>${title}</strong><time datetime="${date.replaceAll('.', '-')}">${date}${project.venue ? ' · ' + escape(project.venue) : ''}</time></figcaption></figure><div class="detail-body"><nav class="article-toc" aria-label="글 목차">${toc}</nav>${body}<footer class="article-author"><a href="https://www.instagram.com/livinglikeagiraffe_/" target="_blank" rel="noopener" aria-label="Living Like a Giraffe Instagram"><img src="/assets/projects/team-profile.jpg" width="32" height="32" alt="Living Like a Giraffe 프로필"><span><span class="author-by">by </span>Living Like a Giraffe</span></a></footer></div>`
}
/** Mount the same reading surface in Studio, a draft tab or the live panel. */
export function StoryArticle(root, page, options) {
  root.insertAdjacentHTML('beforeend', renderArticle(page, options))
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
    const media = storyMedia(page, gallery.dataset.gallery, options).map(
      (item) => item.media,
    )
    const track = gallery.querySelector('.media-track'),
      slides = [...track.children],
      counter = gallery.querySelector('[data-count]'),
      prev = gallery.querySelector('[data-prev]'),
      next = gallery.querySelector('[data-next]')
    let index = 0,
      raf = 0
    const select = () => {
      index = slides.reduce(
        (best, slide, i) =>
          Math.abs(slide.offsetLeft - track.scrollLeft) <
          Math.abs(slides[best].offsetLeft - track.scrollLeft)
            ? i
            : best,
        0,
      )
      counter.textContent = `${String(index + 1).padStart(2, '0')} / ${String(slides.length).padStart(2, '0')}`
      prev.disabled = index === 0
      next.disabled = index === slides.length - 1
    }
    const scroll = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(select)
    }
    const goTo = (i) =>
      track.scrollTo({
        left: slides[i].offsetLeft,
        behavior: reduced ? 'instant' : 'smooth',
      })
    const go = (direction) =>
      goTo(Math.max(0, Math.min(slides.length - 1, index + direction)))
    disposers.push(bindGalleryDrag(track, slides, goTo))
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
      cancelAnimationFrame(raf)
      track.removeEventListener('scroll', scroll)
      track.removeEventListener('keydown', keydown)
    })
  })
  const hero = root.querySelector('.hero-open')
  hero.onclick = () =>
    viewer.open(
      [{ type: 'image', src: hero.querySelector('img').getAttribute('src') }],
      0,
      '프로젝트 포스터',
      hero,
    )
  // The reader scrolls independently of the page and the photo strips.
  const toc = root.querySelector('.article-toc')
  const links = [...toc.querySelectorAll('a')]
  const sections = links.map((a) => root.querySelector(a.hash))
  let tocFrame = 0
  function destination(section) {
    const margin = parseFloat(getComputedStyle(section).scrollMarginTop)
    return (
      root.scrollTop +
      section.getBoundingClientRect().top -
      root.getBoundingClientRect().top -
      margin
    )
  }
  function updateToc() {
    tocFrame = 0
    let current = sections[0].id
    for (const section of sections) {
      if (destination(section) <= root.scrollTop + 2) current = section.id
    }
    if (
      root.scrollTop > 0 &&
      root.scrollTop + root.clientHeight >= root.scrollHeight - 2
    )
      current = sections.at(-1).id
    links.forEach((a) => {
      if (a.hash === '#' + current) a.setAttribute('aria-current', 'location')
      else a.removeAttribute('aria-current')
    })
  }
  const scheduleToc = () => {
    if (!tocFrame) tocFrame = requestAnimationFrame(updateToc)
  }
  const measureToc = () => {
    root.style.setProperty('--toc-height', `${toc.offsetHeight}px`)
    scheduleToc()
  }
  const tocSize = new ResizeObserver(measureToc)
  tocSize.observe(toc)
  tocSize.observe(root)
  links.forEach(
    (a) =>
      (a.onclick = (e) => {
        e.preventDefault()
        root.scrollTo({
          top: destination(root.querySelector(a.hash)),
          behavior: reduced ? 'instant' : 'smooth',
        })
      }),
  )
  root.addEventListener('scroll', scheduleToc, { passive: true })
  window.addEventListener('resize', measureToc)
  measureToc()
  disposers.push(() => {
    cancelAnimationFrame(tocFrame)
    tocSize.disconnect()
    root.removeEventListener('scroll', scheduleToc)
    window.removeEventListener('resize', measureToc)
  })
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
export function mountPhotos(host, page, nav, options) {
  const photos = storyPhotos(page, options)
  const track = document.createElement('div')
  track.className = 'reader-strip'
  track.setAttribute('role', 'group')
  track.setAttribute('aria-label', page.title + ' 사진')
  const count = document.createElement('output')
  const viewer = createMediaViewer({ onOpen() {}, onClose() {} })
  const [prev, next] = nav.querySelectorAll('button')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const positions = () => {
    const left = track.firstElementChild?.offsetLeft ?? 0
    const max = track.scrollWidth - track.clientWidth
    return [...track.children].map((node) =>
      Math.min(max, node.offsetLeft - left),
    )
  }
  function select(i) {
    const left = positions()[i]
    if (left !== undefined)
      track.scrollTo({ left, behavior: reduced.matches ? 'instant' : 'smooth' })
  }
  function step(direction) {
    const stops = positions()
    const i =
      direction > 0
        ? stops.findIndex((x) => x > track.scrollLeft + 2)
        : stops.findLastIndex((x) => x < track.scrollLeft - 2)
    if (i >= 0) select(i)
  }
  function update() {
    const x = track.scrollLeft
    if (!track.clientWidth) return
    const stops = positions()
    const end = stops.at(-1) ?? 0
    prev.disabled = x <= 2
    next.disabled = x >= end - 2
    const i =
      end > 0 && next.disabled
        ? photos.length - 1
        : Math.max(
            0,
            stops.findLastIndex((left) => left <= x + 2),
          )
    count.textContent =
      String(i + 1).padStart(2, '0') +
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
  })
  track.onscroll = update
  host.replaceChildren(track, count)
  const unbind = bindGalleryDrag(track, [...track.children], select)
  const size = new ResizeObserver(update)
  size.observe(track)
  update()
  function dispose() {
    size.disconnect()
    unbind()
    viewer.destroy()
    host.replaceChildren()
  }
  dispose.step = step
  return dispose
}
