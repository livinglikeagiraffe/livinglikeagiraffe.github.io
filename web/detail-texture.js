import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Constants } from '@babylonjs/core/Engines/constants'
import { roomDetail } from './room-detail.js'

function decode(blob, signal) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./detail-worker.js', import.meta.url), {
      type: 'module',
    })
    const finish = (result) => {
      signal.removeEventListener('abort', cancel)
      worker.terminate()
      if (result) resolve(result)
      else reject(Error('확대 조명 해독 취소'))
    }
    const cancel = () => finish(null)
    signal.addEventListener('abort', cancel, { once: true })
    worker.onmessage = ({ data }) => finish(data)
    worker.onerror = cancel
    worker.postMessage(blob)
  })
}

export function detailTexture(scene, rooms, url, wake) {
  const engine = scene.getEngine()
  if (
    !url ||
    engine.webGLVersion < 2 ||
    !globalThis.OffscreenCanvas ||
    !globalThis.Worker
  )
    return
  const frames = new Map()
  for (const [id, node] of rooms) {
    const frame = node.metadata?.gltf?.extras?.roomLight?.frame
    if (
      Array.isArray(frame) &&
      frame.length === 12 &&
      frame.every(Number.isFinite)
    )
      frames.set(id, frame)
  }
  if (!frames.size) return
  async function load(id, signal) {
    const response = await fetch(url + '?room=' + encodeURIComponent(id), {
      signal,
    })
    if (
      !response.ok ||
      !response.headers.get('content-type')?.startsWith('image/webp')
    )
      throw Error('확대 조명 없음')
    return response.blob()
  }
  async function upload(blob, signal, settled) {
    const { width, height, pixels } = await decode(blob, signal)
    if (Math.max(width, height) > engine.getCaps().maxTextureSize)
      throw Error('확대 조명 크기 초과')
    if (signal.aborted || !settled()) return
    const texture = new RawTexture(
      null,
      width,
      height,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      true,
      false,
      Constants.TEXTURE_TRILINEAR_SAMPLINGMODE,
      Constants.TEXTURETYPE_UNSIGNED_BYTE,
      0,
      true,
    )
    let complete = false
    try {
      // Bound the upload to ~2 MiB per frame. Only expose the complete mip chain.
      const rows = Math.max(1, Math.floor(524288 / width))
      for (let y = 0; y < height; y += rows) {
        await new Promise(requestAnimationFrame)
        if (signal.aborted || !settled()) return
        const h = Math.min(rows, height - y)
        engine.updateTextureData(
          texture.getInternalTexture(),
          new Uint8Array(pixels, y * width * 4, h * width * 4),
          0,
          y,
          width,
          h,
          0,
          0,
          y + h === height,
        )
      }
      complete = true
      return texture
    } finally {
      if (!complete) texture.dispose()
    }
  }
  return roomDetail(frames, load, upload, wake)
}
