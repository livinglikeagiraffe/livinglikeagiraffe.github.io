import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'

const exec = promisify(execFile)
const runtime = fileURLToPath(new URL('../', import.meta.url))
const venv = path.join(runtime, '.venv')
const python = path.join(venv, 'bin', 'python')
const worker = path.join(runtime, 'world', 'worker.py')
// Cycles compiles its graphics programs once per computer, which takes minutes.
// Every job has a home of its own, so they are kept here between jobs. macOS
// keeps its half in a system folder; the suffix names one apart from other apps.
const programs = path.join(os.homedir(), 'Library', 'Caches', 'Giraffe Studio')
const metalSuffix = 'giraffe-studio-worker'
const quote = (value) => JSON.stringify(fs.realpathSync(value))
// A slow computer may take hours for a large picture, so a worker is stopped for
// standing still and never for the total time it needs. Compiling the graphics
// programs looks the same as standing still; a busy M1 Pro took over 8 minutes.
const stallTime = 30 * 60 * 1000
export async function blender(
  mode,
  source,
  dir,
  input,
  signal,
  onBakePercent,
  patience = stallTime,
) {
  fs.mkdirSync(dir, { recursive: true })
  const stall = new AbortController()
  const watchdog = awakeTimer(patience, () => stall.abort())
  const run = (device) =>
    runBlender(
      mode,
      source,
      dir,
      input,
      signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
      device,
    )
  // A graphics driver can take the whole worker down, which it cannot catch.
  const work = () =>
    run().catch((error) => {
      if (!error.crashed || !mode.startsWith('publish')) throw error
      watchdog.restart()
      return run('CPU')
    })
  try {
    if (!onBakePercent) return await work()
    return await reportingPercent(dir, work, (percent) => {
      watchdog.restart()
      onBakePercent(percent)
    })
  } catch (error) {
    signal?.throwIfAborted()
    if (stall.signal.aborted)
      throw Error(
        'Blender 작업이 오래 멈춰 있어 중단했습니다. 다른 프로그램을 닫고 다시 시도하세요.',
      )
    throw error
  } finally {
    watchdog.stop()
  }
}

// Counts only the time this computer was awake. After a sleep the clock jumps,
// though neither this process nor the worker had a chance to do anything.
export function awakeClock(tick, onTick = () => {}) {
  let awake = 0,
    last = Date.now()
  function elapsed() {
    const now = Date.now()
    if (now - last < 2 * tick) awake += now - last
    last = now
    return awake
  }
  const timer = setInterval(() => onTick(elapsed()), tick)
  return {
    elapsed,
    restart() {
      awake = 0
    },
    stop: () => clearInterval(timer),
  }
}
const awakeTimer = (patience, onEnd) =>
  awakeClock(Math.min(patience / 10, 30000), (waited) => {
    if (waited >= patience) onEnd()
  })

async function reportingPercent(dir, work, onPercent) {
  // Keep reading our own file descriptor across the sandbox boundary on both OSes.
  const file = path.join(dir, 'bake.percent')
  const fd = fs.openSync(file, 'wx+', 0o600)
  const bytes = Buffer.alloc(3)
  let last = -1
  const sample = () => {
    if (fs.readSync(fd, bytes, 0, 3, 0) !== 3) return
    const value = bytes.toString('ascii')
    if (!/^\d{3}$/.test(value)) return
    const percent = Number(value)
    if (percent <= 100 && percent > last) {
      last = percent
      onPercent(percent)
    }
  }
  let sampleError
  const timer = setInterval(() => {
    try {
      sample()
    } catch (error) {
      sampleError = error
      clearInterval(timer)
    }
  }, 500)
  try {
    await work()
    if (sampleError) throw sampleError
    sample()
  } finally {
    clearInterval(timer)
    fs.closeSync(fd)
    fs.rmSync(file, { force: true })
  }
}

// What a person can do about it; the log keeps the rest.
function failure({ code, signal, stderr = '' }, tooLarge) {
  if (tooLarge)
    return '장면이 커서 Blender의 메모리가 부족합니다. 가구나 큰 이미지를 줄인 뒤 다시 시도하세요.'
  const reasons = stderr
    .trim()
    .split('\n')
    .filter((line) => /Error:|오류|실패/.test(line))
    .slice(-2)
  if (!signal && reasons.length)
    return 'Blender 작업을 마치지 못했습니다 · ' + reasons.join(' · ')
  return signal || typeof code === 'number'
    ? 'Blender가 갑자기 종료되었습니다. 다른 프로그램을 닫고 다시 시도하세요.'
    : 'Blender를 시작하지 못했습니다. 컴퓨터를 다시 시작한 뒤 다시 시도하세요.'
}

async function runBlender(mode, source, dir, input, signal, device = '') {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'riragi-job-'))
  let running,
    tooLarge = false
  try {
    const args = [worker, mode, path.resolve(source), path.resolve(dir)]
    if (input) args.push(path.resolve(input))
    if (process.platform === 'win32') {
      running = exec(
        path.join(runtime, 'Giraffe Studio.exe'),
        ['--worker', path.resolve(dir), ...args],
        {
          cwd: runtime,
          windowsHide: true,
          signal,
        },
      )
      await running
      return
    }
    if (process.platform !== 'darwin')
      throw Error('이 운영체제에는 사용할 수 있는 Blender 도우미가 없습니다.')
    const caches = await exec('/usr/bin/getconf', ['DARWIN_USER_CACHE_DIR'])
    const metal = path.join(caches.stdout.trim(), metalSuffix)
    fs.mkdirSync(programs, { recursive: true })
    fs.mkdirSync(metal, { recursive: true, mode: 0o700 })
    const prefix = path.dirname(path.dirname(fs.realpathSync(python)))
    const reads = [
      venv,
      prefix,
      path.dirname(worker),
      source,
      dir,
      tmp,
      programs,
      metal,
    ]
    const except = (paths) =>
      paths.map((p) => '(require-not (subpath ' + quote(p) + '))').join('')
    const policy =
      '(version 1)(allow default)(deny network*)' +
      '(deny file-read-data (require-all (require-any (subpath "/Users")(subpath "/Volumes")) ' +
      except(reads) +
      '))' +
      '(deny file-write* (require-all ' +
      except([dir, tmp, programs, metal]) +
      '(require-not (literal "/dev/null"))))'
    running = exec('/usr/bin/sandbox-exec', ['-p', policy, python, ...args], {
      signal,
      cwd: tmp,
      killSignal: 'SIGKILL',
      maxBuffer: 16 * 1024 * 1024,
      env: {
        PATH: '/usr/bin:/bin',
        HOME: tmp,
        TMPDIR: tmp,
        XDG_CACHE_HOME: programs,
        DIRHELPER_USER_DIR_SUFFIX: metalSuffix,
        RIRAGI_DEVICE: device,
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONNOUSERSITE: '1',
      },
    })
    // macOS does not enforce RLIMIT_AS. Measure the separate Blender process.
    const watch = setInterval(async () => {
      try {
        const { stdout } = await exec('/bin/ps', [
          '-o',
          'rss=',
          '-p',
          String(running.child.pid),
        ])
        if (Number(stdout.trim()) > 6 * 1024 * 1024) {
          tooLarge = true
          running.child.kill('SIGKILL')
        }
      } catch {
        /* The worker has already exited. */
      }
    }, 1000)
    try {
      await running
    } finally {
      clearInterval(watch)
    }
  } catch (e) {
    // An abort answers before the process is gone. It may still be writing, and
    // the next worker needs its memory.
    const { child } = running ?? {}
    if (child?.pid && child.exitCode === null && child.signalCode === null)
      await once(child, 'exit')
    signal.throwIfAborted()
    console.error(
      'Blender ' + mode,
      e.signal ?? e.code ?? e.message,
      e.stderr?.slice(-6000) ?? '',
    )
    throw Object.assign(Error(failure(e, tooLarge)), {
      crashed: process.platform === 'darwin' && !!e.signal && !tooLarge,
    })
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
