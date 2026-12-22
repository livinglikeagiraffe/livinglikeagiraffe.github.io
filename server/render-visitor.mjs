import { writeSceneInput } from './blend-handoff.mjs'
import path from 'node:path'
import { blender } from './blender.mjs'
import { readPlan } from '../world/layers.mjs'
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
  await blender(
    withHandoff ? 'publish-handoff' : 'publish',
    source,
    work,
    writeSceneInput(snapshot, work),
    signal,
    (percent) => onStage('베이크', percent),
  )
  // An orthographic world leaves its picture to one worker per band, each
  // within the memory and time that a single worker may use.
  const bands = (await readPlan(work))?.bands ?? []
  for (const index of bands.keys()) {
    signal?.throwIfAborted()
    await blender(
      'publish',
      source,
      work,
      writeSceneInput(snapshot, work, index),
      signal,
      (percent) =>
        onStage('베이크', Math.floor((100 * index + percent) / bands.length)),
    )
  }
  signal?.throwIfAborted()
  onStage('베이크', 100)
  onStage('최적화')
  const candidate = path.join(work, 'world.glb')
  await optimizeVisitor(path.join(work, 'raw.glb'), candidate, rooms)
  signal?.throwIfAborted()
  return candidate
}
