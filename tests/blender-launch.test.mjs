import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as wait } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { fakeBlender } from './fake-blender.mjs'

test(
  'Mac helper launches its bundled interpreter and worker from another checkout',
  {
    skip: process.platform !== 'darwin',
  },
  async (t) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-launch-'))
    t.after(() => fs.rm(tmp, { recursive: true, force: true }))
    const installed = path.join(tmp, 'installed helper')
    const checkout = path.join(tmp, 'older checkout')
    for (const dir of [installed, checkout]) {
      await fs.mkdir(path.join(dir, '.venv/bin'), { recursive: true })
      await fs.mkdir(path.join(dir, 'world'))
    }
    await fs.mkdir(path.join(installed, 'server'))
    const launcher = path.join(installed, 'server/blender.mjs')
    await fs.copyFile(
      new URL('../server/blender.mjs', import.meta.url),
      launcher,
    )
    // Use a tiny shell worker to exercise the real sandbox launcher without bpy.
    await fs.writeFile(
      path.join(installed, '.venv/bin/python'),
      '#!/bin/sh\nexec /bin/sh "$@"\n',
      { mode: 0o755 },
    )
    await fs.writeFile(
      path.join(installed, 'world/worker.py'),
      'cat "$2" > "$3/result"\n',
    )
    await fs.writeFile(
      path.join(checkout, '.venv/bin/python'),
      '#!/bin/sh\nexit 9\n',
      { mode: 0o755 },
    )
    await fs.writeFile(path.join(checkout, 'world/worker.py'), 'exit 8\n')
    await fs.writeFile(
      path.join(checkout, 'source.blend'),
      'bundled worker ran',
    )
    await promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `import { blender } from ${JSON.stringify(pathToFileURL(launcher).href)};
     await blender('studio', 'source.blend', 'output')`,
      ],
      { cwd: checkout },
    )
    assert.equal(
      await fs.readFile(path.join(checkout, 'output/result'), 'utf8'),
      'bundled worker ran',
    )
  },
)

test(
  '오래 걸리는 작업은 기다리고 진행이 멈춘 작업만 중단한다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-stall-'))
    t.after(() => fs.rm(tmp, { recursive: true, force: true }))
    for (const dir of ['.venv/bin', 'world', 'server'])
      await fs.mkdir(path.join(tmp, dir), { recursive: true })
    await fs.copyFile(
      new URL('../server/blender.mjs', import.meta.url),
      path.join(tmp, 'server/blender.mjs'),
    )
    await fs.writeFile(
      path.join(tmp, '.venv/bin/python'),
      '#!/bin/sh\nexec /bin/sh "$@"\n',
      { mode: 0o755 },
    )
    // Reports three percentages 0.8 s apart, then stands still when asked to.
    await fs.writeFile(
      path.join(tmp, 'world/worker.py'),
      `for n in 010 050 090; do printf $n > "$3/bake.percent"; sleep 0.8; done
[ "$1" = hang ] && exec sleep 30
exit 0
`,
    )
    await fs.writeFile(path.join(tmp, 'source.blend'), '')
    const { blender } = await import(
      pathToFileURL(path.join(tmp, 'server/blender.mjs')).href
    )
    const seen = []
    const start = (mode) =>
      blender(
        mode,
        path.join(tmp, 'source.blend'),
        path.join(tmp, mode),
        undefined,
        undefined,
        (percent) => seen.push(percent),
        1700,
      )
    await start('slow')
    assert.deepEqual(seen, [10, 50, 90])
    await assert.rejects(start('hang'), /오래 멈춰 있어/)
  },
)

test(
  '컴퓨터가 잠든 시간은 멈춘 시간으로 세지 않는다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-sleep-'))
    t.after(() => fs.rm(tmp, { recursive: true, force: true }))
    for (const dir of ['.venv/bin', 'world', 'server'])
      await fs.mkdir(path.join(tmp, dir), { recursive: true })
    await fs.copyFile(
      new URL('../server/blender.mjs', import.meta.url),
      path.join(tmp, 'server/blender.mjs'),
    )
    await fs.writeFile(
      path.join(tmp, '.venv/bin/python'),
      '#!/bin/sh\nexec /bin/sh "$@"\n',
      { mode: 0o755 },
    )
    await fs.writeFile(path.join(tmp, 'world/worker.py'), 'sleep 4\n')
    await fs.writeFile(path.join(tmp, 'source.blend'), '')
    // The worker needs 4 s. We stand still for 3 of them, as in a sleep.
    const running = promisify(execFile)(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `import { blender } from './server/blender.mjs';
     await blender('studio', 'source.blend', 'output', undefined, undefined, undefined, 2500)`,
      ],
      { cwd: tmp },
    )
    await wait(700)
    running.child.kill('SIGSTOP')
    await wait(3000)
    running.child.kill('SIGCONT')
    await running
  },
)

test(
  'Blender가 멈춘 이유는 할 일로 알리고 원래 정보는 기록에 남긴다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { root, load } = await fakeBlender(
      t,
      `case "$1" in
  killed) echo 'native trace' >&2; kill -KILL $$ ;;
  crashed) exit 11 ;;
  refused) echo 'ValueError: 방 기준점이 없습니다.' >&2; exit 1 ;;
esac
`,
    )
    const log = t.mock.method(console, 'error', () => {})
    const { blender } = await load('server/blender.mjs')
    const source = path.join(root, 'source.blend')
    await fs.writeFile(source, '')
    const fails = async (mode, message) => {
      await assert.rejects(blender(mode, source, path.join(root, mode)), {
        message,
      })
      return log.mock.calls.at(-1)?.arguments.join(' ') ?? ''
    }
    const advice = /^(?!.*SIGKILL).*다른 프로그램을 닫고 다시 시도하세요/
    const logged = await fails('killed', advice)
    assert.match(logged, /killed/)
    assert.match(logged, /SIGKILL/)
    assert.match(logged, /native trace/)
    assert.match(await fails('crashed', advice), /11/)
    await fails('refused', /방 기준점이 없습니다/)
  },
)

test(
  '멈추라고 한 Blender가 끝난 뒤에 돌아온다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    const { root, load } = await fakeBlender(
      t,
      'echo $$ > "$3/pid"\nexec sleep 30\n',
    )
    const { blender } = await load('server/blender.mjs')
    const source = path.join(root, 'source.blend')
    await fs.writeFile(source, '')
    const stop = new AbortController()
    const out = path.join(root, 'out')
    const running = blender('studio', source, out, undefined, stop.signal)
    const pid = async () =>
      Number(await fs.readFile(path.join(out, 'pid'), 'utf8').catch(() => 0))
    while (!(await pid())) await wait(20)
    const worker = await pid()
    stop.abort(Error('그만'))
    await assert.rejects(running, /그만/)
    assert.throws(() => process.kill(worker, 0), { code: 'ESRCH' })
  },
)

test(
  '그래픽 처리 중에 갑자기 꺼지면 발행 그림만 CPU로 한 번 더 굽는다',
  { skip: process.platform !== 'darwin' },
  async (t) => {
    t.mock.method(console, 'error', () => {})
    const runtime = await fakeBlender(
      t,
      `echo "$1:$RIRAGI_DEVICE" >> "$3/runs"
[ "$RIRAGI_DEVICE" = CPU ] || kill -BUS $$
`,
    )
    const { blender } = await runtime.load('server/blender.mjs')
    const source = path.join(runtime.root, 'source.blend')
    await fs.writeFile(source, '')
    const runs = async (dir) =>
      (await fs.readFile(path.join(dir, 'runs'), 'utf8')).trim().split('\n')

    const plate = path.join(runtime.root, 'plate')
    await blender('publish', source, plate)
    assert.deepEqual(await runs(plate), ['publish:', 'publish:CPU'])

    const studio = path.join(runtime.root, 'studio')
    await assert.rejects(blender('studio', source, studio), /갑자기 종료/)
    assert.deepEqual(await runs(studio), ['studio:'])
  },
)
