import path from 'node:path'
import { blender } from './blender.mjs'
import { optimizeEditor } from '../world/optimize.mjs'

export async function renderEditor(source, work, output, rooms, onBakePercent, signal) {
  await blender('studio', source, work, undefined, signal, onBakePercent)
  signal?.throwIfAborted()
  await optimizeEditor(path.join(work, 'raw.glb'), output, rooms, onBakePercent)
}
