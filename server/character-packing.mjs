// Stores a character in as few bytes as its smallest level of detail allows:
// no data the renderer ignores, and numbers no finer than anyone can see.
import { prune, quantize, reorder } from '@gltf-transform/functions'
import { MeshoptEncoder } from 'meshoptimizer'
import { detailLevels } from '../shared/character-levels.mjs'

// Positions stay plain numbers in the model's own units, because clay and
// placement read them there; rounding to a power of two leaves the low bytes
// empty, which is what the compression needs.
const grid = 2 ** Math.floor(Math.log2(detailLevels[0].error / 16))

// A fit moves few of a mesh's vertices. Written out in full, the ones that
// stay cost nothing once compressed; a sparse list is never compressed.
function round(accessor, step) {
  if (!accessor) return
  const values = Float32Array.from(accessor.getArray())
  for (let i = 0; i < values.length; i++)
    values[i] = Math.round(values[i] / step) * step
  accessor.setArray(values).setSparse(false)
}

/** Drops what no material, node or clip of the document uses. */
export const dropUnused = (keepLeaves) =>
  prune({ keepLeaves, keepSolidTextures: true })

/** Rounds where `mesh` lies; `metres` is the size of one of its units. */
export function roundShape(mesh, metres) {
  const step = 2 ** Math.round(Math.log2(grid / metres))
  for (const part of mesh.listPrimitives()) {
    round(part.getAttribute('POSITION'), step)
    for (const fit of part.listTargets()) {
      round(fit.getAttribute('POSITION'), step)
      round(fit.getAttribute('NORMAL'), 2 ** -9)
    }
  }
}

/** Stores shading, colour and joint weights as small whole numbers. */
export const roundShading = () =>
  quantize({
    pattern: /^(NORMAL|TANGENT|TEXCOORD_\d|COLOR_\d|JOINTS_\d|WEIGHTS_\d|_.+)$/,
    // A fit's changes may exceed the range whole numbers can hold.
    patternTargets: /^$/,
    quantizeNormal: 10,
    quantizeTexcoord: 14,
    quantizeColor: 12,
    quantizeWeight: 8,
    cleanup: false,
  })

/** Orders triangles and vertices the way the compression likes them. */
export const orderForSize = () =>
  reorder({ encoder: MeshoptEncoder, target: 'size' })

/** Rounds the keys of every clip as finely as the surfaces they move. */
export function roundMotion(doc) {
  const channels = doc
    .getRoot()
    .listAnimations()
    .flatMap((a) => a.listChannels())
  for (const channel of channels) {
    const sampler = channel.getSampler()
    const keys = sampler.getOutput()
    // Clips may share keys, and a stored file may hold rounded ones already.
    // A spline's tangents do not fit the range whole numbers hold.
    if (!(keys.getArray() instanceof Float32Array)) continue
    if (sampler.getInterpolation() === 'CUBICSPLINE') continue
    const path = channel.getTargetPath()
    if (path === 'rotation')
      keys
        .setArray(
          Int16Array.from(keys.getArray(), (v) => Math.round(v * 32767)),
        )
        .setNormalized(true)
    else round(keys, path === 'translation' ? grid : 2 ** -12)
  }
}
