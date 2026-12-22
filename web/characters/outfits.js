import { VertexBuffer } from '@babylonjs/core/Buffers/buffer.js'
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo.js'
import { Color3 } from '@babylonjs/core/Maths/math.color.js'
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector.js'
import { Geometry } from '@babylonjs/core/Meshes/geometry.js'
import { Mesh } from '@babylonjs/core/Meshes/mesh.js'
import { SubMesh } from '@babylonjs/core/Meshes/subMesh.js'
import { wearColor } from '../../shared/wear-colors.mjs'
import { CLAY_PROTECT_KIND } from '../clay-protect-loader.js'
import { modelParts } from './model-parts.js'
import { PART_SURFACE_KIND, carried, partSurfaces } from './part-surface.js'

// Turns what a character wears into one skinned mesh's geometry: the visible
// parts at one reduced level, painted and fitted, sharing vertex buffers and
// drawn once per material they cannot share. Characters dressed alike share
// the result. Building is work of its own that is spread over frames; each
// part is read from its file once and later outfits only copy it.

const { FLOAT, SHORT, UNSIGNED_BYTE, UNSIGNED_SHORT } = VertexBuffer

// One row per vertex kind: components per vertex, components read by the
// shader, and how they are stored. Kinds only some parts have are filled
// with zeros for the others.
const KINDS = {
  position: { stride: 3, size: 3, type: FLOAT, array: Float32Array },
  normal: { stride: 4, size: 3, type: SHORT, array: Int16Array, normalized: true },
  tangent: { stride: 4, size: 4, type: SHORT, array: Int16Array, normalized: true },
  uv: { stride: 2, size: 2, type: FLOAT, array: Float32Array },
  uv2: { stride: 2, size: 2, type: FLOAT, array: Float32Array },
  color: { stride: 4, size: 4, type: UNSIGNED_SHORT, array: Uint16Array, normalized: true },
  [PART_SURFACE_KIND]: { stride: 4, size: 4, type: UNSIGNED_BYTE, array: Uint8Array, normalized: true },
  matricesIndices: { stride: 4, size: 4, type: UNSIGNED_SHORT, array: Uint16Array },
  matricesWeights: { stride: 4, size: 4, type: UNSIGNED_SHORT, array: Uint16Array, normalized: true },
  matricesIndicesExtra: { stride: 4, size: 4, type: UNSIGNED_SHORT, array: Uint16Array },
  matricesWeightsExtra: { stride: 4, size: 4, type: UNSIGNED_SHORT, array: Uint16Array, normalized: true },
  [CLAY_PROTECT_KIND]: { stride: 1, size: 1, type: FLOAT, array: Float32Array },
}
const UNIT = 32767
const WHOLE = 65535

// Rows of `source` (`from` numbers each) through the linear part of `m`.
function turned(source, from, m) {
  const count = source.length / from
  const out = new Float32Array(count * 3)
  for (let i = 0, a = 0, b = 0; i < count; i++, a += from, b += 3) {
    const x = source[a], y = source[a + 1], z = source[a + 2]
    out[b] = x * m[0] + y * m[4] + z * m[8]
    out[b + 1] = x * m[1] + y * m[5] + z * m[9]
    out[b + 2] = x * m[2] + y * m[6] + z * m[10]
  }
  return out
}

// Unit vectors as shorts; `last` keeps a fourth component as it is.
function packed(vectors, last = null) {
  const count = vectors.length / 3
  const out = new Int16Array(count * 4)
  for (let i = 0, a = 0, b = 0; i < count; i++, a += 3, b += 4) {
    const x = vectors[a], y = vectors[a + 1], z = vectors[a + 2]
    const scale = UNIT / (Math.sqrt(x * x + y * y + z * z) || 1)
    out[b] = Math.round(x * scale)
    out[b + 1] = Math.round(y * scale)
    out[b + 2] = Math.round(z * scale)
    if (last) out[b + 3] = Math.round(last[i] * UNIT)
  }
  return out
}

/** Reads one part of a model into the form outfits are put together from. */
function readPart({ mesh, toModel, bones, mirrored }) {
  const count = mesh.getTotalVertices()
  const read = (kind) => mesh.getVerticesData(kind)
  const m = toModel.m
  const upright = Matrix.Transpose(Matrix.Invert(toModel)).m
  const position = turned(read('position'), 3, m)
  for (let i = 0; i < position.length; i += 3) {
    position[i] += m[12]
    position[i + 1] += m[13]
    position[i + 2] += m[14]
  }
  const normal = turned(read('normal') ?? new Float32Array(count * 3), 3, upright)
  const kinds = { position, normal: packed(normal) }
  const tangent = read('tangent')
  if (tangent) {
    // Mirroring turns the third axis of the tangent frame round.
    const side = toModel.determinant() < 0 ? -1 : 1
    const hand = Float32Array.from({ length: count }, (_, i) => side * tangent[i * 4 + 3])
    kinds.tangent = packed(turned(tangent, 4, m), hand)
  }
  for (const kind of ['uv', 'uv2', CLAY_PROTECT_KIND]) {
    const data = read(kind)
    if (data) kinds[kind] = data
  }
  const indices = new Uint16Array(count * 4)
  const weights = new Uint16Array(count * 4)
  kinds.matricesIndices = indices
  kinds.matricesWeights = weights
  if (mesh.skeleton)
    for (const extra of ['', 'Extra']) {
      const joint = read('matricesIndices' + extra)
      const weight = read('matricesWeights' + extra)
      if (!joint) continue
      const to = extra ? new Uint16Array(count * 4) : indices
      const share = extra ? new Uint16Array(count * 4) : weights
      for (let i = 0; i < to.length; i++) {
        share[i] = Math.round(weight[i] * WHOLE)
        to[i] = share[i] ? bones[joint[i]] : 0
      }
      kinds['matricesIndices' + extra] = to
      kinds['matricesWeights' + extra] = share
    }
  else
    for (let i = 0; i < indices.length; i += 4) {
      indices[i] = bones[0]
      weights[i] = WHOLE
    }
  const order = mesh.isUnIndexed
    ? Uint32Array.from({ length: count }, (_, i) => i)
    : Uint32Array.from(mesh.getIndices())
  if (mirrored)
    for (let i = 0; i < order.length; i += 3)
      [order[i + 1], order[i + 2]] = [order[i + 2], order[i + 1]]
  // Shape keys as the change they make in the model's space.
  const shapes = []
  const morphs = mesh.morphTargetManager
  for (let i = 0; i < (morphs?.numTargets ?? 0); i++) {
    const target = morphs.getTarget(i)
    const change = (goal, base) => goal && goal.map((v, k) => v - base[k])
    const moved = change(target.getPositions(), read('position'))
    const bent = change(target.getNormals(), read('normal'))
    shapes.push({
      name: target.name,
      rest: target.influence,
      position: moved && turned(moved, 3, m),
      normal: bent && turned(bent, 3, upright),
    })
  }
  const own = read('color')
  const step = own ? own.length / count : 0
  return {
    count,
    kinds,
    order,
    shapes,
    normal: shapes.length ? normal : null,
    tint: own && { data: own, step, alpha: mesh.hasVertexAlpha },
    ...carried(mesh.material),
  }
}

// The part's position and normal with its shape keys set to `fit`.
function fitted(vertices, fit) {
  const position = vertices.kinds.position.slice()
  const normal = vertices.normal.slice()
  vertices.shapes.forEach((shape, k) => {
    if (!fit[k]) return
    for (const [to, change] of [[position, shape.position], [normal, shape.normal]])
      if (change) for (let i = 0; i < to.length; i++) to[i] += change[i] * fit[k]
  })
  return { position, normal: packed(normal) }
}

function paint(to, at, { count, color, tint }, painted) {
  const [r, g, b] = painted
    ? Color3.FromHexString(painted).toLinearSpace().asArray()
    : color
  const base = [r, g, b, color[3]].map((v) => Math.min(1, Math.max(0, v)) * WHOLE)
  const end = at + count * 4
  if (!tint) {
    const pixel = base.map(Math.round)
    for (let i = at; i < end; i += 4) {
      to[i] = pixel[0]
      to[i + 1] = pixel[1]
      to[i + 2] = pixel[2]
      to[i + 3] = pixel[3]
    }
    return
  }
  const { data, step, alpha } = tint
  for (let i = at, k = 0; i < end; i += 4, k += step) {
    to[i] = Math.round(base[0] * data[k])
    to[i + 1] = Math.round(base[1] * data[k + 1])
    to[i + 2] = Math.round(base[2] * data[k + 2])
    to[i + 3] = Math.round(base[3] * (alpha ? data[k + 3] : 1))
  }
}

/**
 * The outfits of one scene. `style(material)` lights a material drawn with.
 */
export function characterOutfits(scene, { style = () => {} } = {}) {
  const surfaces = partSurfaces(scene, style)
  const models = new WeakMap()
  const outfits = new Map()
  // Built one after another; what a slice of time leaves is resumed next.
  const queue = []
  let serial = 0

  function model(container, info) {
    if (!models.has(container))
      models.set(container, { id: ++serial, ...modelParts(container, info) })
    return models.get(container)
  }

  // What is drawn, in full and in one order, so the same look has one key.
  function recipe(model, { wear = [], colors, fit }, level) {
    const list = []
    model.parts.forEach((part, index) => {
      if (!model.shows(part, wear, level)) return
      const morphs = part.mesh.morphTargetManager
      const fits = []
      for (let i = 0; i < (morphs?.numTargets ?? 0); i++) {
        const { name, influence } = morphs.getTarget(i)
        fits.push(
          part.fits.includes(name) ? (fit?.[part.garment]?.[name] ?? 0) : influence,
        )
      }
      list.push({
        index,
        surface: surfaces.keyOf(part.mesh.material),
        color:
          (part.colorPart && wearColor(colors?.[part.garment], part.colorPart)) || null,
        fit: fits.some(Boolean) ? fits : null,
      })
    })
    // A stable sort: parts that share a material follow each other.
    return list.sort((a, b) => (a.surface < b.surface ? -1 : +(a.surface > b.surface)))
  }

  function* build(outfit) {
    const { model, list } = outfit
    for (const { index } of list) {
      const part = model.parts[index]
      if (part.vertices) continue
      part.vertices = readPart(part)
      yield
    }
    const drawn = list.map(({ index, color, fit, surface }) => {
      const { mesh, vertices } = model.parts[index]
      return { vertices, color, fit, surface, source: mesh.material }
    })
    if (!drawn.length) return
    const count = drawn.reduce((sum, d) => sum + d.vertices.count, 0)
    const present = Object.keys(KINDS).filter(
      (kind) =>
        kind === 'color' || kind === PART_SURFACE_KIND ||
        drawn.some((d) => d.vertices.kinds[kind]),
    )
    const data = Object.fromEntries(
      present.map((kind) => [kind, new KINDS[kind].array(count * KINDS[kind].stride)]),
    )
    const total = drawn.reduce((sum, d) => sum + d.vertices.order.length, 0)
    const indices = new (count > WHOLE ? Uint32Array : Uint16Array)(total)
    const groups = []
    let vertex = 0
    let index = 0
    for (const d of drawn) {
      const { vertices } = d
      const kinds = d.fit
        ? { ...vertices.kinds, ...fitted(vertices, d.fit) }
        : vertices.kinds
      for (const kind of present)
        if (kinds[kind]) data[kind].set(kinds[kind], vertex * KINDS[kind].stride)
      paint(data.color, vertex * 4, vertices, d.color)
      const surface = [...vertices.surface, 0].map((v) => Math.round(v * 255))
      const surfaced = data[PART_SURFACE_KIND]
      for (let i = vertex * 4; i < (vertex + vertices.count) * 4; i++)
        surfaced[i] = surface[i % 4]
      for (let i = 0; i < vertices.order.length; i++)
        indices[index + i] = vertices.order[i] + vertex
      let group = groups.at(-1)
      if (group?.surface !== d.surface)
        groups.push((group = { surface: d.surface, source: d.source, vertex, index, count: 0, indices: 0 }))
      group.count += vertices.count
      group.indices += vertices.order.length
      vertex += vertices.count
      index += vertices.order.length
      yield
    }

    const geometry = new Geometry('캐릭터 차림', scene)
    // The whole model's bounds, whatever is worn: a limb that swings out of
    // its rest place stays drawn, and clay reads one height per model.
    geometry._boundingInfo = new BoundingInfo(
      Vector3.FromArray(model.bounds.min),
      Vector3.FromArray(model.bounds.max),
    )
    geometry.useBoundingInfoFromGeometry = true
    const engine = scene.getEngine()
    for (const kind of present) {
      const { stride, size, type, array, normalized = false } = KINDS[kind]
      const bytes = array.BYTES_PER_ELEMENT
      geometry.setVerticesBuffer(
        new VertexBuffer(engine, data[kind], kind, {
          stride: stride * bytes, size, type, normalized, useBytes: true,
        }),
        count,
      )
    }
    geometry.setIndices(indices, count)
    // Held by a mesh outside the scene, so that a character whose vertices
    // are pressed (clay) copies the geometry instead of changing everyone's.
    outfit.holder = new Mesh('캐릭터 차림', scene)
    scene.removeMesh(outfit.holder)
    geometry.applyToMesh(outfit.holder)
    outfit.surface = surfaces.acquire(groups.map((g) => g.source), present)
    outfit.geometry = geometry
    outfit.groups = groups
    outfit.influences = data.matricesIndicesExtra ? 8 : 4
  }

  // Runs one outfit's work until `until`; true when it is finished.
  function advance(outfit, until) {
    try {
      while (!outfit.work.next().done) if (performance.now() >= until) return false
      outfit.ready = true
    } catch (error) {
      // One broken model must not stop the scene it stands in.
      console.error('캐릭터 차림을 만들지 못했습니다.', error)
      outfit.failed = true
    }
    queue.splice(queue.indexOf(outfit), 1)
    outfit.work = null
    for (const done of outfit.waiting.splice(0)) done()
    return true
  }

  function retire(outfit) {
    outfits.delete(outfit.key)
    if (outfit.work) queue.splice(queue.indexOf(outfit), 1)
    outfit.holder?.dispose()
    outfit.surface?.release()
  }

  return {
    model,
    /**
     * A lease on what a character of `model` looks like dressed as `look`
     * (`{ wear, colors, fit }`) at reduced level `level`. It is built in
     * `work()`, or at once by `finish()`; `whenSettled` runs after that,
     * when it is either `ready` or `failed`.
     */
    acquire(model, look, level) {
      const list = recipe(model, look, level)
      const key = model.id + JSON.stringify(list.map((d) => [d.index, d.color, d.fit]))
      let outfit = outfits.get(key)
      if (!outfit) {
        outfit = { key, model, list, users: 0, ready: false, failed: false, waiting: [] }
        outfit.work = build(outfit)
        outfits.set(key, outfit)
        queue.push(outfit)
      }
      outfit.users++
      let released = false
      return {
        key,
        get ready() { return outfit.ready },
        get failed() { return outfit.failed },
        finish() { if (outfit.work) advance(outfit, Infinity) },
        whenSettled(done) {
          outfit.waiting.push(() => released || done())
        },
        /** Dresses `mesh`. What it wore before is left to its own lease. */
        applyTo(mesh) {
          const { geometry, surface, groups = [], influences } = outfit
          mesh.setEnabled(!!geometry)
          if (!geometry) return
          // The sub meshes stay and take the new ranges: each holds the shader
          // of its surface, and one nobody holds is thrown away and compiled
          // again. Ranges go first, as Babylon replaces sub meshes that reach
          // past the geometry they are given.
          const subMeshes = (mesh.subMeshes ??= [])
          while (subMeshes.length > groups.length) subMeshes.at(-1).dispose()
          groups.forEach((g, i) => {
            const sub = subMeshes[i] ??
              new SubMesh(i, g.vertex, g.count, g.index, g.indices, mesh, undefined, false)
            sub.verticesStart = g.vertex
            sub.verticesCount = g.count
            sub.indexStart = g.index
            sub.indexCount = g.indices
          })
          const before = mesh.geometry
          geometry.applyToMesh(mesh)
          // A pressed copy was this mesh's alone.
          if (before && !before.meshes.length) before.dispose()
          for (const sub of mesh.subMeshes) sub.setBoundingInfo(mesh.getBoundingInfo())
          mesh.numBoneInfluencers = influences
          mesh.material = surface.material
        },
        release() {
          if (released) return
          released = true
          if (!--outfit.users) retire(outfit)
        },
      }
    },
    /** Builds waiting outfits for `ms` milliseconds. */
    work(ms) {
      const until = performance.now() + ms
      while (queue.length && advance(queue[0], until));
    },
    get waiting() {
      return queue.length > 0
    },
  }
}
