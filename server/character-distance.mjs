// How far one triangle surface lies from another.

const LEAF = 4

/**
 * A lookup over `triangles` (nine numbers each). The function it returns gives
 * the distance from a point to the nearest one, or Infinity past `limit`.
 */
function lookup(triangles) {
  const count = triangles.length / 9
  const order = Uint32Array.from({ length: count }, (_, i) => i)
  const centres = new Float32Array(count * 3)
  for (let i = 0; i < triangles.length; i++)
    centres[3 * Math.floor(i / 9) + (i % 3)] += triangles[i]
  // A balanced tree over `order`: node n covers a range and splits at its
  // middle into nodes 2n+1 and 2n+2.
  const boxes = []
  function build(n, from, to) {
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let i = from; i < to; i++)
      for (let c = 0, o = 9 * order[i]; c < 9; c++) {
        const v = triangles[o + c]
        if (v < box[c % 3]) box[c % 3] = v
        if (v > box[3 + (c % 3)]) box[3 + (c % 3)] = v
      }
    boxes[n] = box
    if (to - from <= LEAF) return
    const size = [0, 1, 2].map((a) => box[3 + a] - box[a])
    const middle = (from + to) >> 1
    halve(from, to - 1, middle, size.indexOf(Math.max(...size)))
    build(2 * n + 1, from, middle)
    build(2 * n + 2, middle, to)
  }
  // Moves the lower half along `axis` before `middle` (quickselect).
  function halve(from, to, middle, axis) {
    while (from < to) {
      const pivot = centres[3 * order[(from + to) >> 1] + axis]
      let i = from
      let j = to
      while (i <= j) {
        while (centres[3 * order[i] + axis] < pivot) i++
        while (centres[3 * order[j] + axis] > pivot) j--
        if (i > j) break
        const swap = order[i]
        order[i++] = order[j]
        order[j--] = swap
      }
      if (middle <= j) to = j
      else if (middle >= i) from = i
      else return
    }
  }
  if (count) build(0, 0, count)
  const outside = (n, x, y, z) => {
    const box = boxes[n]
    const dx = Math.max(box[0] - x, 0, x - box[3])
    const dy = Math.max(box[1] - y, 0, y - box[4])
    const dz = Math.max(box[2] - z, 0, z - box[5])
    return dx * dx + dy * dy + dz * dz
  }
  function nearest(n, from, to, x, y, z, best) {
    if (to - from <= LEAF) {
      for (let i = from; i < to; i++) {
        // A triangle without area may give NaN; its neighbours cover it.
        const found = toTriangle(triangles, 9 * order[i], x, y, z)
        if (found < best) best = found
      }
      return best
    }
    const middle = (from + to) >> 1
    const left = outside(2 * n + 1, x, y, z)
    const right = outside(2 * n + 2, x, y, z)
    const goLeft = (b) =>
      left < b ? nearest(2 * n + 1, from, middle, x, y, z, b) : b
    const goRight = (b) =>
      right < b ? nearest(2 * n + 2, middle, to, x, y, z, b) : b
    return left < right ? goRight(goLeft(best)) : goLeft(goRight(best))
  }
  return (x, y, z, limit = Infinity) => {
    if (!count) return Infinity
    // Open the search a hair past the limit, so a hit on it still counts.
    const reach = limit * limit * (1 + 1e-6)
    const found = nearest(0, 0, count, x, y, z, reach)
    return found < reach ? Math.sqrt(found) : Infinity
  }
}

// Squared distance to one triangle (Ericson, Real-Time Collision Detection).
function toTriangle(t, o, x, y, z) {
  const ax = t[o]
  const ay = t[o + 1]
  const az = t[o + 2]
  const bx = t[o + 3] - ax
  const by = t[o + 4] - ay
  const bz = t[o + 5] - az
  const cx = t[o + 6] - ax
  const cy = t[o + 7] - ay
  const cz = t[o + 8] - az
  const px = x - ax
  const py = y - ay
  const pz = z - az
  const bb = bx * bx + by * by + bz * bz
  const bc = bx * cx + by * cy + bz * cz
  const cc = cx * cx + cy * cy + cz * cz
  const d1 = bx * px + by * py + bz * pz
  const d2 = cx * px + cy * py + cz * pz
  const d3 = d1 - bb
  const d4 = d2 - bc
  const d5 = d1 - bc
  const d6 = d2 - cc
  const va = d3 * d6 - d5 * d4
  const vb = d5 * d2 - d1 * d6
  const vc = d1 * d4 - d3 * d2
  let v = 0
  let w = 0
  if (d1 <= 0 && d2 <= 0) v = 0
  else if (d3 >= 0 && d4 <= d3) v = 1
  else if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3)
  else if (d6 >= 0 && d5 <= d6) w = 1
  else if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6)
  else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    v = 1 - w
  } else {
    v = vb / (va + vb + vc)
    w = vc / (va + vb + vc)
  }
  const dx = px - v * bx - w * cx
  const dy = py - v * by - w * cy
  const dz = pz - v * bz - w * cz
  return dx * dx + dy * dy + dz * dz
}

/** The surface `indices` draw over corner `positions`. */
export function surface(positions, indices) {
  const triangles = new Float32Array(indices.length * 3)
  for (let i = 0; i < indices.length; i++)
    for (let a = 0; a < 3; a++)
      triangles[3 * i + a] = positions[3 * indices[i] + a]
  return { positions, indices, triangles, nearest: lookup(triangles) }
}

/**
 * Whether two surfaces lie within `limit` of each other. `authored` is dense,
 * so its corners stand for it; a triangle of `reduced` spans many of those and
 * is also checked in its middle and along its edges.
 */
export function within(authored, reduced, limit) {
  const { positions } = authored
  const near = (to, x, y, z) => to(x, y, z, limit) <= limit
  for (const i of new Set(authored.indices))
    if (
      !near(
        reduced.nearest,
        positions[3 * i],
        positions[3 * i + 1],
        positions[3 * i + 2],
      )
    )
      return false
  const t = reduced.triangles
  for (let o = 0; o < t.length; o += 9)
    for (const [a, b, c] of spots)
      if (
        !near(
          authored.nearest,
          a * t[o] + b * t[o + 3] + c * t[o + 6],
          a * t[o + 1] + b * t[o + 4] + c * t[o + 7],
          a * t[o + 2] + b * t[o + 5] + c * t[o + 8],
        )
      )
        return false
  return true
}
const spots = [
  [1 / 3, 1 / 3, 1 / 3],
  [0.5, 0.5, 0],
  [0, 0.5, 0.5],
  [0.5, 0, 0.5],
]
