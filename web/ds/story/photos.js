import posts from './posts.json' with { type: 'json' }
import { coverOf, originalOf } from '../../room-stories.js'

function album(page, section) {
  const room = originalOf(page.id)?.room
  if (!room) return
  return posts[
    section === 'intro'
      ? room + '-intro'
      : room === 'sauna'
        ? 'sauna-bts'
        : 'sports-photos'
  ]
}

// Keep a saved caption with its own permalink. A Studio link to a different
// post must not inherit the archived text or the original account.
export function archivedPost(page, section, url) {
  const post = album(page, section)
  return post && url === post.post ? post : null
}

// The controls and the article start from the same copy. Only the page fields
// and explicit article overrides are saved, never resolved asset URLs.
export function storyFields(page) {
  const post = album(page, 'intro')
  if (!post) return page
  const start = post.caption.search(/\n기획[ |@]/)
  const { article = {} } = page
  return {
    ...page,
    body: page.body ?? post.caption.slice(0, start).trim(),
    url: page.url ?? post.post,
    credits: article.credits ?? post.caption.slice(start).trim(),
    extraUrl: article.extraUrl ?? album(page, 'gallery').post,
  }
}

export function uploaded(photo, draft) {
  if (
    !photo ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(photo.id)
  )
    return null
  const { width, height } = photo
  if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096))
    return null
  const src =
    (draft ? '/api/admin/' : '/api/world/') + 'story-photos/' + photo.id
  return { type: 'image', src, display: src, preview: src, width, height }
}

export function storyPoster(page, { draft = false } = {}) {
  const fallback = originalOf(page.id)
  return (
    uploaded(page.article?.poster, draft)?.src ??
    (fallback ? '/assets/projects/' + fallback.room + '.jpg' : null)
  )
}

// The event list and the first image in a story share one choice. Editing
// the poster or reordering a gallery cannot change the event's cover.
export function storyCover(page, { draft = false } = {}) {
  return uploaded(page.article?.cover, draft)?.src ?? coverOf(page.id)
}

// Numbers refer to the original mixed photo/video list, never the position
// in a filtered photo grid. This keeps unedited videos in place.
export function storyMedia(page, section, { draft = false } = {}) {
  const originals = album(page, section)?.media ?? []
  const refs = page.article?.[section] ?? originals.map((_, i) => i)
  return refs
    .map((ref) => ({
      ref,
      media: Number.isInteger(ref) ? originals[ref] : uploaded(ref, draft),
    }))
    .filter(({ media }) => media)
}

export function storyPhotos(page, options) {
  if (page.article?.record?.events)
    return page.article.record.events
      .flatMap((event) => event.photos.map((p) => uploaded(p, options?.draft)))
      .filter(Boolean)
  return ['gallery', 'intro']
    .flatMap((section) => storyMedia(page, section, options))
    .map(({ media }) => media)
    .filter((m) => m.type === 'image')
}
