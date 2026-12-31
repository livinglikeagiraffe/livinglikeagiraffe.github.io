import { webRequest, webUploadLimit } from '../server/web-publication.mjs'
import { layerName, layerResponse } from './room-layers.mjs'
import { castAvailable } from './character-delivery.mjs'
import { commit, reject } from './state.mjs'

function files(bucket) {
  if (!bucket)
    reject(
      503,
      '웹 모델 저장소가 연결되지 않았습니다. 사이트 담당자에게 알려 주세요.',
    )
  return bucket
}

export async function webFile(bucket, key, visible = false, model, room) {
  let range
  if (model?.baked && typeof room === 'string') {
    range =
      /^tile-(0|[1-9][0-9]*)$/.test(room) && model.tiles[Number(room.slice(5))]
    if (!range) reject(404, '배경 이미지를 찾을 수 없습니다.')
  }
  // The base layer only needs the header and the geometry before tile 0.
  if (model?.baked && room === null)
    range = { offset: 0, length: model.tiles[0].offset }
  const object = await files(bucket).get(
    'web/' + key,
    range ? { range } : undefined,
  )
  if (!object) reject(404, '웹 모델 파일이 없습니다.')
  const response = new Response(object.body, {
    headers: {
      'Content-Length': String(range?.length ?? object.size),
      'Content-Type': range && room ? 'image/webp' : 'model/gltf-binary',
      'Cache-Control': visible
        ? 'public, max-age=31536000, immutable'
        : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
  return model?.baked && room === null
    ? layerResponse(response, null)
    : response
}

export function handleWebModel(
  { STUDIO: db, FILES: bucket },
  current,
  req,
  route,
  io,
) {
  return webRequest(current.state, req.method, route, {
    json: io.json,
    catalog: (model) => io.catalog(db, model),
    input: () => io.input(req),
    preview: (snap, url) => io.visitor(snap, url, true),
    file: (key, model) =>
      webFile(bucket, key, false, model, layerName(new URL(req.url))),
    upload: () => {
      files(bucket)
      if (req.headers.get('Content-Type') !== 'application/octet-stream')
        reject(415, '웹 모델 파일을 선택하세요.')
      return io.body(req, webUploadLimit)
    },
    available: async (snap) => {
      if (!(await castAvailable(db, snap.cast))) return false
      if (snap.webModel) {
        const head = await files(bucket).head('web/' + snap.asset)
        return head?.size === snap.webModel.size
      }
      return (
        io.bundled(snap.asset) ||
        !!(await db
          .prepare('SELECT 1 FROM files WHERE name=? LIMIT 1')
          .bind('baked/' + snap.asset)
          .first())
      )
    },
    save: async (next, upload) => {
      if (upload) {
        // A unique key per attempt prevents another request or an old cached
        // URL from seeing this review. A failed swap leaves a sweepable file.
        try {
          await files(bucket).put('web/' + upload.key, upload.data)
        } catch {
          reject(503, '웹 모델을 저장하지 못했습니다. 잠시 뒤 다시 시도하세요.')
        }
      }
      await commit(db, current.version, next)
    },
  })
}
