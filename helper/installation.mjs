// The helper's folder on this computer. It owns which release is current, the
// tools that releases share, and what may be deleted.
//
//   current.json         the release to run and the Node that runs it
//   releases/<id>/       our code, about 1 MB, replaced on every update
//   parts/<name>/        Node, Blender and packages, kept until a release stops
//                        naming them in its parts.json. A `ready` file marks a
//                        part that finished installing.
//   connection.key       pairs this computer with its browser across updates
//
// The launchers run this file before anything is installed, so it and
// release.mjs may import only Node's own modules and shared/helper-connection.
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const onWindows = process.platform === 'win32'
export const platform = onWindows ? 'windows' : 'mac'
export const nodeIn = (part) =>
  onWindows ? path.join(part, 'node.exe') : path.join(part, 'bin', 'node')

// Folders that releases before v13 left directly in the root, one full copy of
// Blender each. macOS also linked to them by build name.
const legacy = /^(install\.[A-Za-z0-9]{8}|[0-9a-f]{20})(\.old)?$/
const beat = 5000
const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])

export class Installation {
  constructor(root) {
    this.root = root
    fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  }

  release(id) {
    return path.join(this.root, 'releases', id)
  }

  #ready(name) {
    return path.join(this.root, 'parts', name, 'ready')
  }

  /** The release to run, or null when anything it needs is missing. */
  get current() {
    try {
      const { id, node } = JSON.parse(
        fs.readFileSync(path.join(this.root, 'current.json'), 'utf8'),
      )
      const dir = this.release(id)
      const parts = JSON.parse(
        fs.readFileSync(path.join(dir, 'parts.json'), 'utf8'),
      )
      const whole = parts.every((name) => fs.existsSync(this.#ready(name)))
      return whole ? { id, node, dir, parts } : null
    } catch {
      return null
    }
  }

  activate(id, node) {
    const file = path.join(this.root, 'current.json')
    fs.writeFileSync(file + '.next', JSON.stringify({ id, node }), {
      mode: 0o600,
    })
    fs.renameSync(file + '.next', file)
  }

  // An interrupted installation resumes with the parts it had finished.
  async part(name, build) {
    const dir = path.join(this.root, 'parts', name)
    const ready = this.#ready(name)
    if (!fs.existsSync(ready)) {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.mkdirSync(dir, { recursive: true })
      await build(dir)
      fs.writeFileSync(ready, '')
    }
    return dir
  }

  // One installer at a time across processes. The holder keeps touching the
  // file; one that stands still while we watch belongs to a process that died.
  async exclusively(work) {
    const file = path.join(this.root, 'installing')
    let seen = 0,
      still = 0
    for (;;) {
      try {
        fs.closeSync(fs.openSync(file, 'wx', 0o600))
        break
      } catch (error) {
        if (error.code !== 'EEXIST') throw error
      }
      const touched = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs
      still = touched === seen ? still + 1 : 0
      seen = touched
      if (still * 1000 > beat * 4) fs.rmSync(file, { force: true })
      else await wait(1000)
    }
    const timer = setInterval(() => {
      const now = new Date()
      fs.utimesSync(file, now, now)
    }, beat)
    try {
      return await work()
    } finally {
      clearInterval(timer)
      fs.rmSync(file, { force: true })
    }
  }

  // Deletes what neither the current release nor a running process uses.
  sweep() {
    return this.exclusively(async () => {
      const { current, root } = this
      if (!current) return
      const unused = [
        ...list(root).filter((name) => legacy.test(name)),
        ...list(path.join(root, 'releases'))
          .filter((id) => id !== current.id)
          .map((id) => path.join('releases', id)),
        ...list(path.join(root, 'parts'))
          .filter((name) => !current.parts.includes(name))
          .map((name) => path.join('parts', name)),
      ].map((name) => path.join(root, name))
      const running = onWindows ? '' : await openFolders()
      const inUse = (dir) => running.includes('n' + real(dir) + path.sep)
      for (const dir of unused.filter((dir) => !inUse(dir))) {
        try {
          // Windows refuses to rename a folder while a program runs from it.
          const last = onWindows && !dir.endsWith('.old') ? dir + '.old' : dir
          if (last !== dir) fs.renameSync(dir, last)
          fs.rmSync(last, { recursive: true, force: true })
        } catch {
          /* Still in use. The next start tries again. */
        }
      }
    })
  }

  // The new process outlives this one, whoever started it.
  startBridge() {
    const { node, dir } = this.current
    const log = fs.openSync(path.join(this.root, 'helper.log'), 'a', 0o600)
    spawn(node, [path.join(dir, 'helper', 'bridge.mjs'), this.root], {
      cwd: dir,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', log, log],
    }).unref()
    fs.closeSync(log)
  }
}

// Where this person's programs run from and in, one `n<path>/` per line. lsof
// reports an error when it may not look at some process; what it lists counts.
async function openFolders() {
  const { stdout } = await exec(
    '/usr/sbin/lsof',
    ['-a', '-u', String(process.getuid()), '-d', 'cwd,txt', '-Fn'],
    // Without a locale lsof escapes the letters of a Korean folder name.
    { maxBuffer: 64 << 20, env: { LC_ALL: 'en_US.UTF-8' } },
  ).catch((error) => error)
  if (!stdout)
    throw Error('실행 중인 프로그램을 확인하지 못해 정리를 미룹니다.')
  return stdout.replaceAll('\n', path.sep + '\n')
}

// Virus scanners hold on to files that were just written.
export async function rename(from, to) {
  for (let n = 0; ; n++)
    try {
      return fs.renameSync(from, to)
    } catch (error) {
      if (n === 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code))
        throw error
      await wait(500)
    }
}

function real(file) {
  try {
    return fs.realpathSync(file)
  } catch {
    return file
  }
}
