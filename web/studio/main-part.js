const CELLS = 24
/**
 * One piece of furniture may be things lying far apart, such as two cups at
 * either end of a bench. Finds the biggest of them in `bytes`, or null when
 * the picture shows one thing or that thing fills it already.
 */
export function mainPart(bytes, width, height) {
  const filled = new Uint32Array(CELLS * CELLS)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (bytes[4 * (y * width + x) + 3] > 40)
        filled[
          Math.floor((y * CELLS) / height) * CELLS +
            Math.floor((x * CELLS) / width)
        ]++
  let parts = 0
  let best = null
  const seen = new Uint8Array(filled.length)
  for (let first = 0; first < filled.length; first++) {
    if (!filled[first] || seen[first]) continue
    parts++
    const part = { size: 0, x0: CELLS, x1: 0, y0: CELLS, y1: 0 }
    const open = [first]
    seen[first] = 1
    while (open.length) {
      const cell = open.pop()
      const x = cell % CELLS
      const y = (cell - x) / CELLS
      part.size += filled[cell]
      part.x0 = Math.min(part.x0, x)
      part.x1 = Math.max(part.x1, x + 1)
      part.y0 = Math.min(part.y0, y)
      part.y1 = Math.max(part.y1, y + 1)
      // A gap of one cell still belongs together.
      for (let ny = Math.max(0, y - 2); ny <= Math.min(CELLS - 1, y + 2); ny++)
        for (
          let nx = Math.max(0, x - 2);
          nx <= Math.min(CELLS - 1, x + 2);
          nx++
        ) {
          const next = ny * CELLS + nx
          if (!filled[next] || seen[next]) continue
          seen[next] = 1
          open.push(next)
        }
    }
    if (!best || part.size > best.size) best = part
  }
  if (parts < 2) return null
  const half =
    (Math.max(best.x1 - best.x0, best.y1 - best.y0) / CELLS / 2) * 1.3
  if (half > 0.35) return null
  return {
    x: (best.x0 + best.x1) / 2 / CELLS,
    y: (best.y0 + best.y1) / 2 / CELLS,
    half,
  }
}
