import { Matrix, Quaternion } from '@babylonjs/core/Maths/math.vector.js'
import { wearColorParts } from '../../shared/wear-colors.mjs'

// What a loaded model file is made of, read once per file: the joints every
// character of it needs, and the drawable parts with the rule for when each
// one shows. A part's vertices are placed in the model's own space, so parts
// with different skins, or hung on a joint without one, can share one mesh.

/**
 * The node drawn for one part of a model at reduced level `level` (0 is the
 * original). `levels` maps a level to the node that stands in at it, or to
 * null where another part's merged mesh covers this one. A part without
 * that level uses the nearest finer one it has.
 */
export function levelNode(original, levels, level) {
  for (let l = level; l > 0; l--) if (levels.has(l)) return levels.get(l)
  return original
}

/**
 * `shows({ name, path }, wear, level)`: whether the mesh of node `name`,
 * whose own and ancestors' names are `path`, is drawn on a character wearing
 * `wear` at reduced level `level`. Wearables show when worn, the skin a worn
 * garment covers does not, and of a node's levels only one does.
 */
export function visibility(info) {
  const garments = new Map()
  const covers = new Map()
  const add = (map, name, id) =>
    map.set(name, (map.get(name) ?? new Set()).add(id))
  for (const w of info?.wearables ?? []) {
    for (const name of w.nodes) add(garments, name, w.id)
    for (const name of w.coveredSkin ?? []) add(covers, name, w.id)
  }
  const levels = new Map()
  const originals = new Map()
  const levelsOf = (name) => {
    if (!levels.has(name)) levels.set(name, new Map())
    return levels.get(name)
  }
  for (const lod of info?.lods ?? []) {
    levelsOf(lod.of).set(lod.level, lod.node)
    originals.set(lod.node, lod.of)
    for (const name of lod.covers ?? [])
      if (!levelsOf(name).has(lod.level)) levelsOf(name).set(lod.level, null)
  }
  const worn = (ids, wear) => !!ids && wear.some((id) => ids.has(id))
  return ({ name, path }, wear, level) => {
    // A reduced level follows the part it stands in for.
    const original = originals.get(name) ?? name
    const own = levels.get(original)
    if (own && levelNode(original, own, level) !== name) return false
    return [original, ...path].every(
      (at) =>
        (!garments.has(at) || worn(garments.get(at), wear)) &&
        !worn(covers.get(at), wear),
    )
  }
}

function localMatrix(node) {
  return Matrix.Compose(
    node.scaling,
    node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation),
    node.position,
  )
}

/**
 * `{ rig, bones, parts, bounds }` of a loaded `container` (library entry
 * `info`):
 *   rig    — its joints and sockets, parents first
 *   bones  — what a vertex is bound to: a rig node and its inverse bind
 *   parts  — its drawable meshes and what a character may change about them
 *   bounds — of the whole model, worn or not, in the model's space
 */
export function modelParts(container, info) {
  const drawable = container.meshes.filter((m) => m.getTotalVertices())
  const nodes = [...container.transformNodes, ...container.meshes]
  const joints = new Set(
    container.skeletons.flatMap((s) => s.bones.map((b) => b.getTransformNode())),
  )
  // A node with several materials holds one mesh for each of them.
  const holder = (mesh) =>
    mesh.parent && !joints.has(mesh.parent) && mesh.name.startsWith(mesh.parent.name + '_primitive')
      ? mesh.parent
      : mesh
  // The loader draws a skinned mesh beside its skeleton and leaves a node of
  // the same name where the file has it: that one knows its ancestors.
  const skinned = new Map()
  for (const mesh of drawable)
    if (mesh.skeleton) skinned.set(holder(mesh).name, holder(mesh))
  const authored = new Map()
  for (const node of container.transformNodes)
    if (skinned.has(node.name) && skinned.get(node.name) !== node && !joints.has(node))
      authored.set(node.name, node)
  const pathOf = (held, isSkinned) => {
    const path = []
    const from = isSkinned ? (authored.get(held.name) ?? held) : held
    for (let node = from; node; node = node.parent) path.push(node.name)
    return path
  }

  // Everything that only holds a mesh is left out of the rig, unless a clip
  // moves it.
  const kept = new Set(joints)
  for (const group of container.animationGroups)
    for (const { target } of group.targetedAnimations)
      if (nodes.includes(target)) kept.add(target)
  const holders = new Set([...drawable, ...drawable.map(holder), ...authored.values()])
  for (const node of nodes) if (!holders.has(node)) kept.add(node)
  for (const node of [...kept])
    for (let n = node.parent; n; n = n.parent) kept.add(n)
  const depth = (node) => (node.parent ? 1 + depth(node.parent) : 0)
  const rigNodes = [...kept].sort((a, b) => depth(a) - depth(b))
  const rigIndex = new Map(rigNodes.map((node, i) => [node, i]))
  const rig = rigNodes.map((node) => ({
    name: node.name,
    parent: node.parent ? rigIndex.get(node.parent) : -1,
    position: node.position.clone(),
    rotation: (
      node.rotationQuaternion ?? Quaternion.FromEulerVector(node.rotation)
    ).clone(),
    scaling: node.scaling.clone(),
  }))
  const placed = new Map()
  const inModel = (node) => {
    if (!node) return Matrix.Identity()
    if (!placed.has(node))
      placed.set(node, localMatrix(node).multiply(inModel(node.parent)))
    return placed.get(node)
  }

  const bones = []
  function boneFor(node, inverseBind) {
    const at = rigIndex.get(node)
    const found = bones.findIndex(
      (b) =>
        b.node === at &&
        b.inverseBind.m.every((v, i) => Math.abs(v - inverseBind.m[i]) < 1e-5),
    )
    return found < 0 ? bones.push({ node: at, inverseBind }) - 1 : found
  }
  // A skin binds in a space of its own (quantised files scale it). One
  // constant matrix takes it to the model's space at rest; the inverse
  // binds take it back, so the posed vertices stay where they were.
  const skins = new Map()
  function skin(skeleton) {
    if (!skins.has(skeleton)) {
      const bound = skeleton.bones.filter((b) => b.getIndex() >= 0)
      const toModel = bound[0]
        .getAbsoluteInverseBindMatrix()
        .multiply(inModel(bound[0].getTransformNode()))
      const back = Matrix.Invert(toModel)
      const map = []
      for (const bone of bound)
        map[bone.getIndex()] = boneFor(
          bone.getTransformNode(),
          back.multiply(bone.getAbsoluteInverseBindMatrix()),
        )
      skins.set(skeleton, { toModel, map })
    }
    return skins.get(skeleton)
  }
  function hung(mesh) {
    let anchor = mesh
    while (!kept.has(anchor)) anchor = anchor.parent
    return {
      toModel: inModel(mesh),
      map: [boneFor(anchor, Matrix.Invert(inModel(anchor)))],
    }
  }

  const wearables = (info?.wearables ?? []).map((w) => ({
    id: w.id,
    nodes: new Set([
      ...w.nodes,
      ...(info.lods ?? []).filter((l) => w.nodes.includes(l.of)).map((l) => l.node),
    ]),
    colors: wearColorParts(w),
    fits: w.fits ?? [],
  }))
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  const parts = drawable.map((mesh) => {
    const { name } = holder(mesh)
    const path = pathOf(holder(mesh), !!mesh.skeleton)
    const { toModel, map } = mesh.skeleton ? skin(mesh.skeleton) : hung(mesh)
    const { minimum, maximum } = mesh.geometry.extend
    for (let corner = 0; corner < 8; corner++) {
      const p = [0, 1, 2].map((k) =>
        ((corner >> k) & 1 ? maximum : minimum).asArray()[k])
      for (let k = 0; k < 3; k++) {
        const v = p[0] * toModel.m[k] + p[1] * toModel.m[4 + k] + p[2] * toModel.m[8 + k] + toModel.m[12 + k]
        min[k] = Math.min(min[k], v)
        max[k] = Math.max(max[k], v)
      }
    }
    const garment = wearables.find((w) => path.some((name) => w.nodes.has(name)))
    const color = garment?.colors.find((p) => p.materials.includes(mesh.material?.name))
    return {
      mesh,
      name,
      path,
      toModel,
      bones: map,
      // Babylon draws a mirrored node with its faces turned round.
      mirrored: inModel(mesh).determinant() < 0,
      garment: garment?.id ?? null,
      colorPart: color?.id ?? null,
      fits: garment?.fits ?? [],
      // Filled by the outfit that first draws the part.
      vertices: null,
    }
  })
  return {
    rig,
    bones,
    parts,
    bounds: { min, max },
    shows: visibility(info),
  }
}
