import { storyRequest } from '../server/story-publication.mjs'
import { photoLimit } from '../server/story-photos.mjs'
import { commit, reject } from './state.mjs'

export function handleStories(
  { STUDIO: db, FILES: bucket },
  current,
  req,
  route,
  io,
) {
  const files = () =>
    bucket ??
    reject(
      503,
      '사진 저장소가 연결되지 않았습니다. 사이트 담당자에게 알려 주세요.',
    )
  const key = (id) => 'story-photos/' + id + '.jpg'
  return storyRequest(current.state, req.method, route, {
    json: io.json,
    preview: io.preview,
    query: Object.fromEntries(new URL(req.url).searchParams),
    input: () => io.input(req),
    catalog: (id) => io.catalog(db, id),
    save: (next) => commit(db, current.version, next),
    jpeg: req.headers.get('Content-Type') === 'image/jpeg',
    upload: () => io.body(req, photoLimit),
    put: (id, bytes) => files().put(key(id), bytes),
    exists: async (id) => (await files().head(key(id)))?.size > 0,
    file: async (id) => {
      const object = await files().get(key(id))
      if (!object) reject(404, '사진이 없습니다.')
      return new Response(object.body, {
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'private, no-store',
          'Content-Length': String(object.size),
        },
      })
    },
  })
}
