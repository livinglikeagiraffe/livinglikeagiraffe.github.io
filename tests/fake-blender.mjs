// This checkout's server and helper code beside a worker that only pretends to
// be Blender, so a test runs the real path around a bake without baking.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const project = path.resolve(import.meta.dirname, '..')

/** `worker` is a shell script called with <mode> <source> <output folder>. */
export async function fakeBlender(t, worker) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), 'fake-blender-')),
  )
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  for (const name of ['server', 'shared', 'helper', 'package-lock.json'])
    await fs.cp(path.join(project, name), path.join(root, name), {
      recursive: true,
    })
  await fs.mkdir(path.join(root, 'world'))
  for (const entry of await fs.readdir(path.join(project, 'world'), {
    withFileTypes: true,
  }))
    if (entry.isFile())
      await fs.copyFile(
        path.join(project, 'world', entry.name),
        path.join(root, 'world', entry.name),
      )
  await fs.writeFile(path.join(root, 'package.json'), '{"type":"module"}')
  await fs.symlink(
    path.join(project, 'node_modules'),
    path.join(root, 'node_modules'),
  )
  await fs.mkdir(path.join(root, '.venv/bin'), { recursive: true })
  await fs.writeFile(
    path.join(root, '.venv/bin/python'),
    '#!/bin/sh\nexec /bin/sh "$@"\n',
    { mode: 0o755 },
  )
  await fs.writeFile(path.join(root, 'world/worker.py'), worker)
  await fs.writeFile(
    path.join(root, 'world/optimize.mjs'),
    `import { copyFile } from 'node:fs/promises'
export const optimizeVisitor = (from, to) => copyFile(from, to)
export const optimizeEditor = optimizeVisitor
`,
  )
  return {
    root,
    load: (name) => import(pathToFileURL(path.join(root, name)).href),
  }
}
