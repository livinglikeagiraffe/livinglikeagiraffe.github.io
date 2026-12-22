// On WebKit, decoding and handing a large ImageBitmap directly to WebGL
// can stall a frame. Transfer the pixels once from a disposable worker.
self.onmessage = async ({ data }) => {
  try {
    const bitmap = await createImageBitmap(data, {
      colorSpaceConversion: 'none',
    })
    const { width, height } = bitmap
    if (width > 2304 || height > 2304) throw Error()
    const ctx = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    const pixels = ctx.getImageData(0, 0, width, height).data.buffer
    self.postMessage({ width, height, pixels }, [pixels])
  } catch {
    self.postMessage(null)
  }
}
