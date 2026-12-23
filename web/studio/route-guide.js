import {
  routeLine,
  routePath,
  routeTimeline,
} from '../../shared/character-route.mjs'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { INK, selectedColor } from '../studio-marks.js'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { CreateRibbon } from '@babylonjs/core/Meshes/Builders/ribbonBuilder'
import { CreateDisc } from '@babylonjs/core/Meshes/Builders/discBuilder'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
// The path and its marks appear the moment a character is selected, on a
// scene that draws only when asked. Register their shaders up front so the
// first frame does not ask the site root for them.
import '@babylonjs/core/Shaders/default.vertex'
import '@babylonjs/core/Shaders/default.fragment'

// Where the route walks through something: the design system's danger
// colour (--red-600).
const warnColor = Color3.FromHexString('#b43c22')
const WARN = '#b43c22'
const MARK = 0.55
const SPACING = 0.15
// Width of the path on the floor, and of the white edge that keeps it apart
// from a floor of any colour.
const WIDTH = 0.14
const EDGE = 0.26

// The selected character's route in the editing scene: the path it walks,
// corners rounded as it will round them, and a numbered mark on the floor at
// each point (filled where it stops). The marks turn so their numbers read
// upright from the camera. Only `pointAt` can pick them, so they are neither
// selected like furniture nor in the way of a floor click.
export function routeGuide(world) {
  const { scene, rooms, camera } = world
  const root = new TransformNode('경로 안내', scene)
  root.setEnabled(false)
  // Marks stay out of the room's own rotation so they can face the camera.
  const floor = new TransformNode('경로 지점', scene)
  floor.setEnabled(false)
  let offsets = []
  const facing = scene.onBeforeRenderObservable.add(() => {
    if (!marks.length || !floor.isEnabled()) return
    // The top of a number points away from the camera along the floor.
    const yaw = Math.atan2(Math.cos(camera.alpha), Math.sin(camera.alpha))
    for (const mark of marks) mark.rotation.y = yaw
  })
  scene.onDisposeObservable.addOnce(() =>
    scene.onBeforeRenderObservable.remove(facing),
  )
  // Drawn over the scene, but the outline around the selection is cut out by
  // the stencil of the first group, so that one stays.
  scene.setRenderingAutoClearDepthStencil(1, true, true, false)
  const materials = new Map()
  let strips = []
  let marks = []
  let key = ''

  function material(number, stop, warn) {
    const id = number + (stop ? ' 멈춤' : '') + (warn ? ' 경고' : '')
    if (materials.has(id)) return materials.get(id)
    const size = 128
    const texture = new DynamicTexture('경로 지점 ' + id, size, scene, true)
    const ctx = texture.getContext()
    ctx.clearRect(0, 0, size, size)
    ctx.beginPath()
    ctx.arc(size / 2, size / 2, size / 2 - 8, 0, Math.PI * 2)
    ctx.fillStyle = stop ? INK : '#ffffff'
    ctx.fill()
    ctx.lineWidth = 8
    ctx.strokeStyle = warn ? WARN : stop ? '#ffffff' : INK
    ctx.stroke()
    ctx.fillStyle = stop ? '#ffffff' : INK
    ctx.font = '700 64px Pretendard, system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(number), size / 2, size / 2 + 4)
    texture.hasAlpha = true
    texture.update()
    const made = Object.assign(new StandardMaterial('경로 지점 ' + id, scene), {
      diffuseTexture: texture,
      emissiveColor: Color3.White(),
      disableLighting: true,
      useAlphaFromDiffuseTexture: true,
      backFaceCulling: false,
    })
    materials.set(id, made)
    return made
  }
  function clear() {
    for (const mesh of strips) mesh.dispose()
    for (const mark of marks) mark.dispose()
    strips = []
    marks = []
  }
  const paints = new Map()
  function paint(color) {
    const id = color.toHexString()
    if (!paints.has(id))
      paints.set(
        id,
        Object.assign(new StandardMaterial('경로 ' + id, scene), {
          emissiveColor: color,
          disableLighting: true,
          backFaceCulling: false,
        }),
      )
    return paints.get(id)
  }
  // A flat strip along `points`, `width` across and `lift` above them.
  function strip(name, points, color, width, lift) {
    const sides = [-1, 1].map((side) =>
      points.map((p, i) => {
        const along = (points[i + 1] ?? p).subtract(points[i - 1] ?? p)
        const length = Math.hypot(along.x, along.z) || 1
        const out = (side * width) / 2 / length
        return new Vector3(p.x - along.z * out, p.y + lift, p.z + along.x * out)
      }),
    )
    const mesh = CreateRibbon(name, { pathArray: sides }, scene)
    mesh.material = paint(color)
    mesh.isPickable = false
    mesh.renderingGroupId = 1
    mesh.parent = root
    strips.push(mesh)
  }
  // The path as the character walks it, its corners rounded and its floor
  // heights followed, as samples that know their leg.
  function path(route, scale) {
    const timeline = routeTimeline({ ...route, speed: 1 }, { scale })
    return routeLine(timeline, SPACING).map((p) =>
      Object.assign(new Vector3(p.x, p.y, p.z), { leg: p.leg }),
    )
  }
  // The stretches of `points` on legs in `legs`, as separate runs.
  function runs(points, legs) {
    const out = []
    let run = null
    for (const p of points) {
      if (!legs.has(p.leg)) {
        run = null
        continue
      }
      if (!run) out.push((run = []))
      run.push(p)
    }
    return out.filter((r) => r.length > 1)
  }
  function place(room, position) {
    const node = rooms.get(room) ?? null
    root.parent = node
    root.position.set(position[0], position[1] + 0.05, position[2])
    const matrix = node?.computeWorldMatrix(true)
    marks.forEach((mark, i) => {
      const at = new Vector3(
        position[0] + offsets[i][0],
        position[1] + offsets[i][1] + 0.09,
        position[2] + offsets[i][2],
      )
      mark.position.copyFrom(
        matrix ? Vector3.TransformCoordinates(at, matrix) : at,
      )
    })
    world.wake()
  }
  return Object.freeze({
    /**
     * Shows character `c`'s route; null or a character without one hides
     * it. `warnings` (see routeTerrain) colour the legs and points that walk
     * through something.
     */
    show(c, warnings = []) {
      if (!c?.route) {
        if (key) world.wake()
        root.setEnabled(false)
        floor.setEnabled(false)
        key = ''
        clear()
        return
      }
      root.setEnabled(true)
      floor.setEnabled(true)
      const next = JSON.stringify([
        c.route.points,
        c.route.mode,
        c.route.path,
        c.scale,
        warnings,
      ])
      if (next === key) return place(c.room, c.position)
      key = next
      clear()
      const points = path(c.route, c.scale)
      if (points.length > 1) {
        strip('경로 테두리', points, Color3.White(), EDGE, 0)
        strip('경로', points, selectedColor, WIDTH, 0.01)
      }
      const legs = new Set(warnings.flatMap((w) => [w.leg ?? []].flat()))
      for (const bad of runs(points, legs))
        strip('경로 경고', bad, warnColor, WIDTH, 0.02)
      const inside = new Set(warnings.map((w) => w.point))
      // A mark sits on the floor the route found under its point.
      const heights = routePath(c.route)?.y
      offsets = c.route.points.map((p, i) => [
        p.at[0],
        heights?.[i] ?? 0,
        p.at[1],
      ])
      marks = c.route.points.map((p, i) => {
        const mark = CreateDisc(
          '경로 지점 ' + (i + 1),
          { radius: MARK * Math.max(1, c.scale) },
          scene,
        )
        mark.rotation.x = -Math.PI / 2
        mark.material = material(i + 1, !!p.stop, inside.has(i))
        mark.isPickable = false
        mark.renderingGroupId = 1
        mark.parent = floor
        return mark
      })
      place(c.room, c.position)
    },
    /** Follows a character that is being dragged, before the edit is kept. */
    moveTo: place,
    /** The route point whose mark is under the pointer, or -1. */
    pointAt(x, y) {
      if (!floor.isEnabled() || !marks.length) return -1
      const hit = scene.pick(x, y, (mesh) => marks.includes(mesh))
      return hit?.pickedMesh ? marks.indexOf(hit.pickedMesh) : -1
    },
    /**
     * True when every point of `route` lies over room `room`'s floor with
     * the character at `position` there.
     */
    fits(route, room, position) {
      const node = rooms.get(room)
      const bounds = world.roomBounds.get(room)
      if (!node || !bounds) return false
      const matrix = node.computeWorldMatrix(true)
      const { min, max } = bounds
      return route.points.every((p) => {
        const at = Vector3.TransformCoordinates(
          new Vector3(
            position[0] + p.at[0],
            position[1],
            position[2] + p.at[1],
          ),
          matrix,
        )
        return (
          at.x >= min.x - 0.01 &&
          at.x <= max.x + 0.01 &&
          at.z >= min.z - 0.01 &&
          at.z <= max.z + 0.01
        )
      })
    },
  })
}
