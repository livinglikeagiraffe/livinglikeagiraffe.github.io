import { CLAY_PROTECT_KIND } from '../clay-protect-loader.js'
import { giraffeProportions, restPose } from './pose.js'
import { characterOutfits } from './outfits.js'
import { STAND_IN_HEIGHT } from '../../shared/character-body.mjs'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode.js'
import { Mesh } from '@babylonjs/core/Meshes/mesh.js'
import { Bone } from '@babylonjs/core/Bones/bone.js'
import { Skeleton } from '@babylonjs/core/Bones/skeleton.js'
import { Matrix } from '@babylonjs/core/Maths/math.vector.js'
import '@babylonjs/core/Meshes/thinInstanceMesh.js'
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder.js'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial.js'
import { Color3 } from '@babylonjs/core/Maths/math.color.js'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture.js'

// What a character looks like in the scene: its own joints, one mesh dressed
// in an outfit (see outfits.js), the shadow under it, the translucent
// stand-in shown while a model loads or is missing, and the nodes a click
// selects it by. This module does not know routes or timetables.

/** A character's own joints and skeleton, standing under `root` at rest. */
function characterRig({ rig, bones }, root, scene) {
  const nodes = []
  for (const { name, parent, position, rotation, scaling } of rig) {
    const node = new TransformNode(name, scene)
    node.parent = parent < 0 ? root : nodes[parent]
    node.position.copyFrom(position)
    node.rotationQuaternion = rotation.clone()
    node.scaling.copyFrom(scaling)
    nodes.push(node)
  }
  const skeleton = new Skeleton(root.name, root.name, scene)
  const chain = []
  // A bone's matrix is relative to its parent's bind; -1 binds no vertex.
  const add = (at, inverseBind, index) => {
    const parent = chain[rig[at].parent] ?? null
    let bind = Matrix.Invert(inverseBind)
    if (parent) bind = bind.multiply(parent.getAbsoluteInverseBindMatrix())
    const bone = new Bone(rig[at].name, skeleton, parent, bind, null, null, index)
    bone.linkTransformNode(nodes[at])
    return bone
  }
  // Sockets move no vertex: a bone each would only cost time every frame.
  const moving = new Set()
  for (const { node } of bones)
    for (let at = node; at >= 0; at = rig[at].parent) moving.add(at)
  rig.forEach((_, at) => {
    if (!moving.has(at)) return
    const index = bones.findIndex((b) => b.node === at)
    chain[at] = add(at, index < 0 ? Matrix.Identity() : bones[index].inverseBind, index)
  })
  // Skins that bind the same joint differently each get a bone on it.
  bones.forEach((b, index) => {
    if (chain[b.node].getIndex() !== index) add(b.node, b.inverseBind, index)
  })
  return { nodes: new Map(nodes.map((node) => [node.name, node])), skeleton }
}

/**
 * `standIn` draws a placeholder while a model loads or is missing; `shadows`
 * lays a soft round shadow under each character. `onDressed(body)` runs when
 * an outfit that took more than the call to build is on the character, or
 * could not be built.
 */
export function characterView(world, { standIn: showStandIn, shadows, onDressed }) {
  const { scene, rooms } = world
  const outfits = characterOutfits(scene, { style: world.styleMaterial })
  let standIn = null
  function standInMaterial() {
    standIn ??= Object.assign(new StandardMaterial('캐릭터 자리', scene), {
      diffuseColor: Color3.FromHexString('#d9a05b'),
      alpha: 0.45,
    })
    return standIn
  }
  // Every shadow is one instance of a single soft round disc, so they all
  // take one draw. Each follows its character's root: root → disc radius.
  const shadowed = new Map()
  const underfoot = Matrix.RotationX(Math.PI / 2).multiply(
    Matrix.Translation(0, 0.02, 0),
  )
  const sized = new Matrix()
  const placed = new Matrix()
  let shadowDisc = null
  let shadowPlaces = null
  function drawShadows() {
    if (!shadowDisc) {
      if (!shadowed.size) return
      const texture = new DynamicTexture('캐릭터 그림자', 128, scene, false)
      const ctx = texture.getContext()
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
      g.addColorStop(0, 'rgba(0,0,0,0.42)')
      g.addColorStop(0.55, 'rgba(0,0,0,0.2)')
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, 128, 128)
      texture.hasAlpha = true
      texture.update()
      shadowDisc = MeshBuilder.CreateDisc('캐릭터 그림자', { radius: 1 }, scene)
      shadowDisc.isPickable = false
      // Instances are placed all over the world; the disc's own bounds
      // say nothing about where they are.
      shadowDisc.alwaysSelectAsActiveMesh = true
      shadowDisc.material = Object.assign(
        new StandardMaterial('캐릭터 그림자', scene),
        {
          diffuseTexture: texture,
          useAlphaFromDiffuseTexture: true,
          disableLighting: true,
          emissiveColor: Color3.Black(),
          backFaceCulling: false,
        },
      )
      world.hideFromGlass(shadowDisc)
    }
    shadowDisc.setEnabled(shadowed.size > 0)
    if (!shadowed.size) return
    if (shadowPlaces?.length !== shadowed.size * 16) {
      shadowPlaces = new Float32Array(shadowed.size * 16)
      shadowDisc.thinInstanceSetBuffer('matrix', shadowPlaces, 16, false)
    }
    let at = 0
    for (const [root, radius] of shadowed) {
      Matrix.ScalingToRef(radius, radius, radius, sized)
      sized.multiplyToRef(underfoot, placed)
      placed.multiplyToRef(root.computeWorldMatrix(true), sized)
      sized.copyToArray(shadowPlaces, at)
      at += 16
    }
    shadowDisc.thinInstanceBufferUpdated('matrix')
  }
  if (shadows) {
    const drawn = scene.onBeforeRenderObservable.add(drawShadows)
    scene.onDisposeObservable.addOnce(() =>
      scene.onBeforeRenderObservable.remove(drawn),
    )
  }
  // Clay keeps the face: the model's own marked vertices, else the giraffe
  // rule by height for a giraffe skeleton, else nothing. Both read the model
  // at rest, so the first outfit registers the mesh before it is placed.
  function includeClay(body) {
    const { mesh } = body
    if (body.protection === 'giraffe') world.includeClayGiraffe([mesh])
    else world.includeClay(mesh)
  }
  function putOn(body, outfit) {
    outfit.applyTo(body.mesh)
    body.outfit?.release()
    body.outfit = outfit
    if (body.next === outfit) body.next = null
    if (body.included) return
    body.included = true
    includeClay(body)
  }
  return {
    /**
     * Builds character `c` from a model's loaded `container` (library entry
     * `info`), or its stand-in without one. `file` is null for a stand-in.
     * A model shows nothing before its first `dress()`.
     */
    spawn(c, file, container, info) {
      const root = new TransformNode('캐릭터 · ' + c.label, scene)
      // An outfit may be finished in the middle of a frame. Nothing shows
      // before `place()` says where it stands.
      root.setEnabled(false)
      const owner = { type: 'character', id: c.id }
      world.owners.set(root, owner)
      const body = {
        root,
        file: null,
        nodes: new Map(),
        rest: new Map(),
        skeleton: null,
        mesh: null,
        model: null,
        proportions: null,
        protection: null,
        // What it has on, and what is still being made for it.
        outfit: null,
        next: null,
        included: false,
        get drawn() {
          return !file || !!body.outfit
        },
        get failed() {
          return !body.drawn && !!body.next?.failed
        },
      }
      if (container) {
        const model = outfits.model(container, info)
        Object.assign(body, { file, model }, characterRig(model, root, scene))
        body.rest = restPose(body.nodes.values())
        body.proportions = giraffeProportions(scene, body.nodes)
        body.protection = model.parts.some(({ mesh }) =>
          mesh.isVerticesDataPresent(CLAY_PROTECT_KIND),
        )
          ? 'vertices'
          : body.proportions
            ? 'giraffe'
            : null
        const mesh = new Mesh(root.name, scene)
        mesh.parent = root
        mesh.skeleton = body.skeleton
        mesh.sideOrientation = model.parts[0]?.mesh.sideOrientation
        mesh.hasVertexAlpha = true
        mesh.receiveShadows = true
        mesh.setEnabled(false)
        world.includeCharacterMesh?.(mesh)
        world.hideFromGlass(mesh)
        world.owners.set(mesh, owner)
        body.mesh = mesh
      } else if (showStandIn) {
        const mesh = MeshBuilder.CreateCapsule(
          '캐릭터 자리',
          { height: STAND_IN_HEIGHT, radius: 0.55 },
          scene,
        )
        mesh.position.y = STAND_IN_HEIGHT / 2
        mesh.material = standInMaterial()
        mesh.parent = root
        world.owners.set(mesh, owner)
        body.mesh = mesh
      }
      return body
    },
    /**
     * Draws the character as `c` is dressed (its wearables, colours and
     * fits) at reduced level `level` (0 is the original). It keeps what it
     * has on until the new outfit is built: during `work()`, or within this
     * call with `now`, for an edit someone is watching. One that cannot be
     * built never replaces it.
     */
    dress(body, c, level, { now = false } = {}) {
      if (!body.model) return
      const outfit = outfits.acquire(body.model, c, level)
      if (outfit.key === body.next?.key && !now) return outfit.release()
      body.next?.release()
      body.next = null
      if (outfit.key === body.outfit?.key) return outfit.release()
      if (now) outfit.finish()
      if (outfit.ready) return putOn(body, outfit)
      body.next = outfit
      if (outfit.failed) return
      outfit.whenSettled(() => {
        if (outfit.ready) putOn(body, outfit)
        onDressed?.(body)
      })
    },
    /** Builds what characters wait to be dressed in, for `ms` milliseconds. */
    work: outfits.work,
    /** True while a character waits for an outfit. */
    get working() {
      return outfits.waiting
    },
    /** Takes a spawned character out of the scene. */
    release(body) {
      world.owners.delete(body.root)
      world.owners.delete(body.mesh)
      shadowed.delete(body.root)
      body.proportions?.dispose()
      body.root.dispose(false, false)
      if (body.file) world.characterRoomChanged?.()
      body.skeleton?.dispose()
      body.next?.release()
      body.outfit?.release()
    },
    /**
     * Shows character `c` as placed: its room, place, facing, size and body
     * proportions. `info` is its model's library entry.
     */
    place(body, c, info) {
      // 100% is the model's default height; the stand-in is standIn tall.
      const fit = info
        ? info.height / (body.file ? info.measured : STAND_IN_HEIGHT)
        : 1
      const room = rooms.get(c.room) ?? null
      if (body.root.parent !== room) {
        body.root.parent = room
        if (body.file) world.characterRoomChanged?.()
      }
      if (shadows && body.file) shadowed.set(body.root, info.measured * 0.24)
      body.root.setEnabled(true)
      body.root.position.set(...c.position)
      body.root.rotationQuaternion = null
      body.root.rotation.set(0, (c.yaw * Math.PI) / 180, 0)
      body.root.scaling.setAll(c.scale * fit)
      body.proportions?.set(c.proportions)
    },
  }
}
