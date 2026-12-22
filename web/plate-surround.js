// What a plate shows beyond its own edge. The picture ends, a screen may not:
// the colours along the edge carry on outwards, each place taking the average
// of a stretch of edge as long as it is far away. Next to the picture that is
// the edge itself; further out no single pixel draws a line across the margin.

// Longest side of the picture while its surround is computed. The result is
// smooth, so it is stretched over the screen.
const EDGE = 160

/**
 * `pixels` (RGBA, `width` × `height`) continued by `margin` pixels on every
 * side; the picture's own place is filled with its edge colours as well.
 */
export function spread(pixels, width, height, margin) {
  // The edge as one closed loop, clockwise from the top left corner.
  const loop = []
  for (let x = 0; x < width; x++) loop.push([x, 0])
  for (let y = 1; y < height; y++) loop.push([width - 1, y])
  for (let x = width - 2; x >= 0; x--) loop.push([x, height - 1])
  for (let y = height - 2; y > 0; y--) loop.push([0, y])
  const count = loop.length
  const place = new Map(loop.map(([x, y], i) => [y * width + x, i]))
  // Running sums over three turns, so a stretch never has to wrap.
  const sums = [0, 1, 2].map((channel) => {
    const sum = new Float64Array(count * 3 + 1)
    for (let i = 0; i < count * 3; i++) {
      const [x, y] = loop[i % count]
      sum[i + 1] = sum[i] + pixels[(y * width + x) * 4 + channel]
    }
    return sum
  })
  const outer = width + 2 * margin
  const out = new Uint8ClampedArray(outer * (height + 2 * margin) * 4)
  for (let row = 0, at = 0; row < height + 2 * margin; row++)
    for (let column = 0; column < outer; column++, at += 4) {
      const x = column - margin
      const y = row - margin
      let nearX = Math.min(width - 1, Math.max(0, x))
      const nearY = Math.min(height - 1, Math.max(0, y))
      const inside = nearX === x && nearY === y
      if (inside && !place.has(y * width + x)) nearX = x * 2 < width ? 0 : width - 1
      const from = place.get(nearY * width + nearX)
      const reach = inside
        ? 0
        : Math.min(Math.floor((count - 1) / 2), Math.round(Math.hypot(x - nearX, y - nearY)))
      const start = count + from - reach
      const end = count + from + reach + 1
      for (let channel = 0; channel < 3; channel++)
        out[at + channel] = (sums[channel][end] - sums[channel][start]) / (end - start)
      out[at + 3] = 255
    }
  return out
}

/**
 * The surround of the picture inside `image`, which carries `padding` pixels
 * on every side of it. `frame` is the picture's full size. Returns a `canvas`
 * and its `left`, `top`, `width` and `height` in the picture's coordinates.
 */
export function plateSurround(image, { width, height, padding }) {
  const scale = EDGE / Math.max(width, height)
  const w = Math.max(2, Math.round(width * scale))
  const h = Math.max(2, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(
    image,
    padding,
    padding,
    image.naturalWidth - 2 * padding,
    image.naturalHeight - 2 * padding,
    0,
    0,
    w,
    h,
  )
  const pixels = ctx.getImageData(0, 0, w, h).data
  // A tall phone shows about three quarters of the width above and below.
  const margin = EDGE
  canvas.width = w + 2 * margin
  canvas.height = h + 2 * margin
  ctx.putImageData(
    new ImageData(spread(pixels, w, h, margin), canvas.width, canvas.height),
    0,
    0,
  )
  return {
    canvas,
    left: (-margin * width) / w,
    top: (-margin * height) / h,
    width: (canvas.width * width) / w,
    height: (canvas.height * height) / h,
  }
}
