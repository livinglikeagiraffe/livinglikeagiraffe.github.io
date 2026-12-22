import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { seed } from '../server/layout.mjs'
import { assetKey } from '../server/visitor-asset.mjs'

/** The prepared world in `dir`, with a source that bakes again quickly. */
export function copyPreparedWorld(dir) {
  const source = '.world/models/initial'
  const copy = path.join(dir, 'models/initial')
  fs.cpSync(source, copy, { recursive: true })
  execFileSync('.venv/bin/python', [
    'tests/quick-source.py',
    path.resolve(copy, 'source.blend'),
  ])
  const model = JSON.parse(fs.readFileSync(path.join(source, 'catalog.json')))
  const key = assetKey({ model: 'initial', layout: seed(model) })
  fs.cpSync(path.join('.world/builds', key), path.join(dir, 'builds', key), {
    recursive: true,
  })
}
