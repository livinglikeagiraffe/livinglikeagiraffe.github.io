// All expensive character conversion runs on the editor's computer (local
// server or desktop helper). The catalog continues to own the editable source.
import { NodeIO, Logger, Skin } from '@gltf-transform/core'
import {
  ALL_EXTENSIONS,
  EXTMeshoptCompression,
} from '@gltf-transform/extensions'
import { joinPrimitives } from '@gltf-transform/functions'
import {
  MeshoptEncoder,
  MeshoptDecoder,
  MeshoptSimplifier,
} from 'meshoptimizer'
import { recipeKey } from '../shared/character-delivery.mjs'
import { wearId } from '../shared/character-import.mjs'
import { detailLevels, lodInfo } from '../shared/character-levels.mjs'
import {
  dropUnused,
  orderForSize,
  roundShape,
  roundMotion,
  roundShading,
} from './character-packing.mjs'
import {
  meetingPoints,
  metresPerUnit,
  reducible,
} from './character-surface.mjs'

const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'meshopt.encoder': MeshoptEncoder,
    'meshopt.decoder': MeshoptDecoder,
  })
  .setLogger(new Logger(Logger.Verbosity.ERROR))

const objectIds = () => {
  const ids = new Map()
  return (object) => {
    if (!ids.has(object)) ids.set(object, ids.size)
    return ids.get(object)
  }
}

// One mesh for generated parts that always show together, with one draw per
// material. Fits, distinct transforms and independently hidden skin keep their
// own nodes. Hand-authored levels never enter these groups.
function mergeLevels(doc, generated) {
  const groups = new Map()
  const id = objectIds()
  for (const { original, sibling, parents } of generated) {
    const parts = sibling.getMesh().listPrimitives()
    if (parts.some((p) => p.listTargets().length || p.listExtensions().length))
      continue
    const key = JSON.stringify([
      sibling.getExtras().lod,
      parents.map(id),
      id(sibling.getSkin()),
      original.getMatrix(),
      wearId(original),
      original.getExtras().hiddenByWear ?? null,
    ])
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(sibling)
  }
  for (const [first, ...covered] of groups.values()) {
    if (!covered.length) continue
    const mesh = doc.createMesh()
    const parts = [first, ...covered].flatMap((n) =>
      n.getMesh().listPrimitives(),
    )
    for (const alike of Map.groupBy(parts, (p) => drawKey(p, id)).values())
      mesh.addPrimitive(alike.length > 1 ? joinPrimitives(alike) : alike[0])
    first.setMesh(mesh).setExtras({
      ...first.getExtras(),
      lodCovers: covered.map((n) => n.getExtras().lodOf),
    })
    for (const node of covered) node.dispose()
  }
}
const drawKey = (part, id) =>
  JSON.stringify([
    part.getMode(),
    !!part.getIndices(),
    id(part.getMaterial()),
    part
      .listSemantics()
      .sort()
      .map((semantic) => {
        const a = part.getAttribute(semantic)
        return [semantic, a.getType(), a.getComponentType(), a.getNormalized()]
      }),
  ])

// Clothes nobody in the publication wears, with their reduced levels.
function undress(nodes, worn) {
  const byName = new Map(nodes.map((node) => [node.getName(), node]))
  for (const node of nodes) {
    const lod = lodInfo(node)
    let p = (lod && byName.get(lod.of)) || node
    while (p && (!wearId(p) || worn.has(wearId(p)))) p = p.getParentNode()
    if (!p) continue
    // A node that carries or moves something else stays, without its mesh.
    const holds =
      node.listChildren().length ||
      node.listParents().some((o) => o instanceof Skin)
    if (holds) node.setMesh(null).setSkin(null)
    else node.dispose()
  }
}

// Nodes a level can stand in for: hiding one must hide exactly its own mesh,
// and the level must be able to name it and stay where it is.
function replaceable(root, nodes) {
  const names = new Map()
  for (const node of nodes)
    names.set(node.getName(), (names.get(node.getName()) ?? 0) + 1)
  // Never mix generated levels with the artist's grouping for a part.
  const authored = new Set(
    nodes.filter(lodInfo).flatMap((node) => {
      const covers = node.getExtras().lodCovers
      return [
        lodInfo(node).of,
        ...(Array.isArray(covers) ? covers : String(covers ?? '').split(',')),
      ].map((name) => String(name).trim())
    }),
  )
  const animated = new Set(
    root
      .listAnimations()
      .flatMap((a) => a.listChannels().map((c) => c.getTargetNode())),
  )
  return (node) =>
    node.getName() &&
    names.get(node.getName()) === 1 &&
    !authored.has(node.getName()) &&
    !node.listChildren().length &&
    !animated.has(node)
}

// The editor keeps the authored surface and gets every level beside it. A
// publication (`worn` lists its clothes) draws nothing finer than the first
// level, so that level takes the authored surface's place.
function dressModel(doc, worn) {
  const root = doc.getRoot()
  if (worn) undress(root.listNodes(), new Set(worn))
  const nodes = root.listNodes()
  const canReplace = replaceable(root, nodes)
  const originals = nodes.filter((node) => node.getMesh() && !lodInfo(node))
  const fixed = meetingPoints(new Set(originals.map((n) => n.getMesh())))
  const beside = worn ? detailLevels.slice(1) : detailLevels
  const generated = []
  for (const [mesh, users] of Map.groupBy(originals, (n) => n.getMesh())) {
    const metres = Math.max(...users.map(metresPerUnit))
    const reduced = reducible(doc, mesh, { metres, fixed })
    const levels = beside.map(({ level, error }) => [level, reduced(error)])
    if (worn) {
      const nearest = reduced(detailLevels[0].error)
      for (const node of users) node.setMesh(nearest)
    }
    for (const node of users.filter(canReplace)) {
      const parent = node.getParentNode()
      const parents = parent
        ? [parent]
        : root.listScenes().filter((s) => s.listChildren().includes(node))
      for (const [level, mesh] of levels) {
        const sibling = doc
          .createNode('LOD' + level + '.' + node.getName())
          .setTranslation(node.getTranslation())
          .setRotation(node.getRotation())
          .setScale(node.getScale())
          .setSkin(node.getSkin())
          .setMesh(mesh)
          .setWeights(node.getWeights())
          .setExtras({ lod: level, lodOf: node.getName() })
        for (const p of parents) p.addChild(sibling)
        generated.push({ original: node, sibling, parents })
      }
    }
  }
  for (const clip of root.listAnimations()) discardClip(clip)
  return generated
}

async function packModel(doc, generated) {
  await doc.transform(dropUnused(true), roundShading())
  mergeLevels(doc, generated)
  const drawn = doc
    .getRoot()
    .listNodes()
    .filter((n) => n.getMesh())
  for (const [mesh, users] of Map.groupBy(drawn, (n) => n.getMesh()))
    roundShape(mesh, Math.max(...users.map(metresPerUnit)))
  await doc.transform(orderForSize(), dropUnused(true))
}

// A clip's samplers outlive it and would keep its keys in the file.
function discardClip(clip) {
  for (const part of [...clip.listChannels(), ...clip.listSamplers()])
    part.dispose()
  clip.dispose()
}

function motionOnly(doc, selected) {
  const root = doc.getRoot()
  const names = selected && new Set(selected)
  for (const [index, a] of root.listAnimations().entries()) {
    if (!a.getName()) a.setName('동작 ' + (index + 1))
    if (names && !names.has(a.getName())) discardClip(a)
  }
  if (!root.listAnimations().length)
    throw Error('요청한 동작 클립을 찾을 수 없습니다.')
  for (const node of root.listNodes()) node.setMesh(null).setSkin(null)
}
export async function buildCharacter(bytes, recipe) {
  await Promise.all([
    MeshoptEncoder.ready,
    MeshoptDecoder.ready,
    MeshoptSimplifier.ready,
  ])
  const doc = await io.readBinary(new Uint8Array(bytes))
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]
  if (!scene) throw Error('캐릭터 장면을 찾을 수 없습니다.')
  scene.setExtras({
    ...scene.getExtras(),
    characterDelivery: recipeKey(recipe),
  })
  if (recipe.kind === 'model')
    await packModel(doc, dressModel(doc, recipe.wear))
  else if (recipe.kind === 'motion') {
    motionOnly(doc, recipe.clips)
    roundMotion(doc)
    await doc.transform(dropUnused(false))
  } else throw Error('알 수 없는 캐릭터 파일 종류입니다.')
  doc
    .createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE })
  return io.writeBinary(doc)
}
