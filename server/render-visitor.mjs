import { writeSceneInput } from './blend-handoff.mjs'
import fs from 'node:fs'
import path from 'node:path'
import { blender } from './blender.mjs'
import { optimizeVisitor } from '../world/optimize.mjs'

export async function renderVisitor(
  snapshot,
  source,
  rooms,
  work,
  onStage,
  signal,
  withHandoff = false,
) {
  onStage('베이크')
  const input = writeSceneInput(snapshot, work)
  await blender(
    withHandoff ? 'publish-handoff' : 'publish',
    source,
    work,
    input,
    signal,
    (percent) => onStage('베이크', Math.floor(percent / 2)),
  )
  signal?.throwIfAborted()
  // One isolated worker per window keeps allocations and the CPU timeout
  // bounded independently of the room count. Never render from reduced meshes.
  if (
    !fs.existsSync(path.join(work, 'plate.json')) &&
    fs.existsSync(path.join(work, 'surface.depth'))
  ) {
    for (const [index, id] of rooms.entries()) {
      signal?.throwIfAborted()
      await blender('detail-' + id, source, work, input, signal)
      onStage('베이크', 50 + Math.floor((50 * (index + 1)) / rooms.length))
    }
  }
  signal?.throwIfAborted()
  onStage('베이크', 100)
  onStage('최적화')
  const candidate = path.join(work, 'world.glb')
  await optimizeVisitor(path.join(work, 'raw.glb'), candidate, rooms)
  signal?.throwIfAborted()
  return candidate
}
