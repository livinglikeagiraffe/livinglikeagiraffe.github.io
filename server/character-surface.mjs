// Rebuilds a character's surfaces with fewer triangles, within a distance of
// the authored ones. What a surface looks like besides its shape (shading,
// colour, texture, the joints and fits that move it) counts as error too.
import { compactPrimitive, weldPrimitive } from '@gltf-transform/functions'
import { mat4 } from 'gl-matrix'
import { MeshoptSimplifier } from 'meshoptimizer'
import { surface, within } from './character-distance.mjs'

const TRIANGLES = 4
// The furthest any one place may be from the authored surface, as a multiple
// of the level's error. Most places stay within the error itself.
export const reach = 1.5
// The simplifier takes at most this many numbers per vertex.
const ATTRIBUTE_LIMIT = 32
// Vertex flags of the simplifier: stay in place; keep the seam closed.
const FIXED = 1
const SEAM = 2
// A change of 1/weight across a patch counts like moving the surface by the
// size of that patch.
const weights = {
  NORMAL: 0.25,
  COLOR: 1,
  TEXCOORD: 1,
  JOINT: 1,
}

const isSurface = (part) =>
  part.getMode() === TRIANGLES && !!part.getAttribute('POSITION')
const scaleOf = (m) =>
  Math.max(
    Math.hypot(m[0], m[1], m[2]),
    Math.hypot(m[4], m[5], m[6]),
    Math.hypot(m[8], m[9], m[10]),
  )

/** Metres of the model that one unit of `node`'s mesh covers at rest. */
export function metresPerUnit(node) {
  const skin = node.getSkin()
  // A node scaled to nothing draws nothing; any size serves it.
  if (!skin) return scaleOf(node.getWorldMatrix()) || 1
  // A skinned mesh ignores its own node and follows its joints.
  const bind = skin.getInverseBindMatrices()
  return Math.max(
    ...skin.listJoints().map((joint, i) => {
      const world = joint.getWorldMatrix()
      return scaleOf(
        bind ? mat4.multiply([], world, bind.getElement(i, [])) : world,
      )
    }),
  )
}

const at = (p, i) => p[3 * i] + ',' + p[3 * i + 1] + ',' + p[3 * i + 2]

const positionsOf = (position) => Array(position.getCount()).keys()

// The parts of one mesh as a single surface, so that two materials meeting
// along an edge stay joined.
function wholeSurface(parts) {
  const total = parts.reduce(
    (n, p) => n + p.getAttribute('POSITION').getCount(),
    0,
  )
  const positions = new Float32Array(total * 3)
  const indices = []
  const starts = []
  let start = 0
  for (const part of parts) {
    const position = part.getAttribute('POSITION')
    for (let i = 0, v = []; i < position.getCount(); i++)
      positions.set(position.getElement(i, v), (start + i) * 3)
    const index = part.getIndices()?.getArray() ?? positionsOf(position)
    for (const i of index) indices.push(start + i)
    starts.push(start)
    start += position.getCount()
  }
  return { positions, indices: new Uint32Array(indices), starts, total }
}

/** Where the open edges of `mesh` end: the places another part may meet it. */
function openEnds(mesh) {
  const parts = mesh.listPrimitives().filter(isSurface)
  if (!parts.length) return []
  const { positions, indices, total } = wholeSurface(parts)
  const place = MeshoptSimplifier.generatePositionRemap(positions, 3)
  const faces = new Map()
  for (let i = 0; i < indices.length; i++) {
    const a = place[indices[i]]
    const b = place[indices[i % 3 === 2 ? i - 2 : i + 1]]
    const edge = Math.min(a, b) * total + Math.max(a, b)
    faces.set(edge, (faces.get(edge) ?? 0) + 1)
  }
  const ends = new Set()
  for (const [edge, count] of faces)
    if (count === 1) ends.add(Math.floor(edge / total)).add(edge % total)
  return [...ends].map((i) => at(positions, i))
}

/**
 * Places where the open edges of different meshes touch, as on a body split
 * at the waist. They stay put at every level, so no gap opens there.
 */
export function meetingPoints(meshes) {
  const once = new Set()
  const met = new Set()
  for (const mesh of meshes)
    for (const end of openEnds(mesh)) (once.has(end) ? met : once).add(end)
  return met
}

// Columns the simplifier weighs besides position, most visible first.
function appearance(parts, starts, total, metres) {
  const columns = []
  const column = (weight) => {
    const values = new Float32Array(total)
    columns.push({ values, weight })
    return values
  }
  const read = (attribute, size, weight, list) => {
    const out = Array.from({ length: size }, () => column(weight))
    list.forEach((owner, n) => {
      const source = owner?.getAttribute(attribute)
      if (!source) return
      for (let i = 0, v = []; i < source.getCount(); i++) {
        source.getElement(i, v)
        for (let c = 0; c < Math.min(size, v.length); c++)
          out[c][starts[n] + i] = v[c]
      }
    })
  }
  const has = (name) => parts.some((p) => p.getAttribute(name))
  if (has('NORMAL')) read('NORMAL', 3, weights.NORMAL, parts)
  if (has('COLOR_0')) read('COLOR_0', 3, weights.COLOR, parts)
  for (const name of ['TEXCOORD_0', 'TEXCOORD_1'])
    if (has(name)) read(name, 2, weights.TEXCOORD, parts)
  const fits = Math.max(...parts.map((p) => p.listTargets().length))
  for (let t = 0; t < fits; t++)
    read(
      'POSITION',
      3,
      metres,
      parts.map((p) => p.listTargets()[t]),
    )
  const joints = new Map()
  parts.forEach((part, n) => {
    for (let set = 0; part.getAttribute('JOINTS_' + set); set++) {
      const joint = part.getAttribute('JOINTS_' + set)
      const weight = part.getAttribute('WEIGHTS_' + set)
      for (let i = 0, j = [], w = []; i < joint.getCount(); i++) {
        joint.getElement(i, j)
        weight.getElement(i, w)
        for (let c = 0; c < 4; c++) {
          if (!w[c]) continue
          if (!joints.has(j[c])) joints.set(j[c], column(weights.JOINT))
          joints.get(j[c])[starts[n] + i] += w[c]
        }
      }
    }
  })
  return columns.slice(0, ATTRIBUTE_LIMIT)
}

// Vertices at one place that differ in more than shading: an edge of a
// texture, a material, a colour or a joint's reach. Both sides move together.
function seams(parts, { positions, starts, total }) {
  const remap = MeshoptSimplifier.generatePositionRemap(positions, 3)
  const partOf = new Uint32Array(total)
  starts.forEach((start, n) => partOf.fill(n, start))
  const kept = parts.map((part) =>
    [part, ...part.listTargets()].flatMap((owner) =>
      owner
        .listSemantics()
        .filter(
          (s) =>
            !(s === 'NORMAL' || s === 'TANGENT') &&
            !(owner === part && s === 'POSITION'),
        )
        .map((s) => owner.getAttribute(s)),
    ),
  )
  const differ = (a, b) => {
    const n = partOf[a]
    if (n !== partOf[b]) return true
    return kept[n].some((attribute) => {
      const u = attribute.getElement(a - starts[n], [])
      const v = attribute.getElement(b - starts[n], [])
      return u.some((x, i) => x !== v[i])
    })
  }
  const flags = new Uint8Array(total)
  for (let i = 0; i < total; i++)
    if (remap[i] !== i && differ(remap[i], i)) flags[i] = flags[remap[i]] = SEAM
  // Every vertex of a marked place belongs to the seam.
  for (let i = 0; i < total; i++) flags[i] = flags[remap[i]]
  return flags
}

// Every part of `mesh` rewritten on its own, leaving the authored one alone.
function copied(doc, mesh) {
  const copy = doc
    .createMesh(mesh.getName())
    .setExtras(mesh.getExtras())
    .setWeights(mesh.getWeights())
  for (const source of mesh.listPrimitives()) {
    const part = source.clone()
    for (const target of part.listTargets()) part.swap(target, target.clone())
    copy.addPrimitive(part)
  }
  return copy
}

/**
 * Prepares `mesh` for reduction and returns `reduced(error)`: a new mesh with
 * no place further than `reach` × `error` metres from it. `metres` is the
 * size of one mesh unit (see metresPerUnit), `fixed` the places that must not
 * move (see meetingPoints). Attributes the simplifier does not know, such as
 * `_CLAY_PROTECT`, stay with the vertices that remain.
 */
export function reducible(doc, mesh, { metres, fixed }) {
  const welded = copied(doc, mesh)
  const parts = welded.listPrimitives().filter(isSurface)
  for (const part of parts) weldPrimitive(part)
  const whole = wholeSurface(parts)
  const { positions, indices, starts, total } = whole
  if (!indices.length) return () => copied(doc, mesh)
  const flags = seams(parts, whole)
  for (let i = 0; i < total; i++)
    if (fixed.has(at(positions, i))) flags[i] = FIXED
  const columns = appearance(parts, starts, total, metres)
  const attributes = new Float32Array(total * columns.length)
  columns.forEach(({ values }, c) => {
    for (let i = 0; i < total; i++)
      attributes[i * columns.length + c] = values[i]
  })
  const authored = surface(positions, indices)
  // Even triangles keep the surface close when joints bend it; long thin ones
  // fit at rest and cut corners in motion.
  const simplify = (error) =>
    MeshoptSimplifier.simplifyWithAttributes(
      indices,
      positions,
      3,
      attributes,
      columns.length,
      columns.map((c) => c.weight),
      flags,
      0,
      error,
      ['ErrorAbsolute', 'Permissive', 'RegularizeLight'],
    )[0]

  // The simplifier bounds an average, so a thin part can stray further. Ask
  // for less until every place is within reach; asking for nothing drops only
  // what the shape does not need.
  function indicesWithin(error) {
    for (let asked = error; asked > error / 20; asked *= 0.7) {
      const kept = simplify(asked)
      if (within(authored, surface(positions, kept), reach * error)) return kept
    }
    return simplify(0)
  }

  return (error) => {
    const kept = indicesWithin(error / metres)
    const faces = parts.map(() => [])
    for (let i = 0; i < kept.length; i += 3) {
      const n = starts.findLastIndex((start) => start <= kept[i])
      for (let c = 0; c < 3; c++) faces[n].push(kept[i + c] - starts[n])
    }
    const mesh = copied(doc, welded)
    const drawn = mesh.listPrimitives().filter(isSurface)
    drawn.forEach((part, n) => {
      // A material smaller than the error has nothing left to draw.
      if (!faces[n].length) return part.dispose()
      const list = new Uint32Array(faces[n])
      part.setIndices(doc.createAccessor().setType('SCALAR').setArray(list))
      compactPrimitive(part)
    })
    return mesh
  }
}
