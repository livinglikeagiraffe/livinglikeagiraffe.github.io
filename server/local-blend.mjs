import { spawn } from 'node:child_process'
import { acceptControls, editJob, sourceEditor } from './blend-author.mjs'
import {
  copyFileSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import express from 'express'
import { buildDir, catalog, root } from './world-files.mjs'
import { webStatus } from './web-publication.mjs'
import {
  sourceLimit,
  checkArchive,
  startBake,
  progressBake,
  cancelBake,
  finishBake,
  failBake,
} from './blend-jobs.mjs'

function run(command, args, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const proc = spawn(command, args, {
      detached: true,
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH,
        BLEND_ZIP_PYTHON: process.env.BLEND_ZIP_PYTHON,
      },
    })
    const stop = () => {
      if (proc.pid)
        try {
          process.kill(-proc.pid, 'SIGKILL')
        } catch {}
    }
    signal.addEventListener('abort', stop, { once: true })
    proc.once('error', reject)
    proc.once('close', (code) => {
      signal.removeEventListener('abort', stop)
      if (code === 0 && !signal.aborted) resolve()
      else reject(Error('conversion failed'))
    })
  })
}

const originals = join(root, 'blender-originals')
const original = (id) => join(originals, id + '.zip')
const jobDir = (id) => join(root, 'blend-zip', id)
export function mountBlendZip(app, store) {
  const jobs = new Map()
  const stopAll = () => {
    for (const stop of jobs.values()) stop.abort()
  }
  process.once('exit', stopAll)
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      stopAll()
      process.kill(process.pid, signal)
    })
  const old = store.state.bake
  if (old && old.stage !== 'failed') {
    store.updateBake((state) => ({
      next: {
        ...state,
        bake: {
          ...old,
          stage: 'failed',
          error: '서버가 재시작되었습니다. 다시 올려 주세요.',
        },
      },
    }))
    if (/^[a-f0-9-]{36}$/.test(old.id))
      rmSync(jobDir(old.id), { force: true, recursive: true })
  }
  async function convert(id, stop) {
    const dir = jobDir(id)
    const timeout = setTimeout(() => stop.abort(), 165 * 60000)
    try {
      const job = store.state.bake
      writeFileSync(
        join(dir, 'settings.json'),
        JSON.stringify({ indexOnly: !!job.indexOnly, edits: job.edits ?? [] }),
      )
      store.updateBake((s) => ({ next: progressBake(s, id, 'rendering') }))
      await run(
        'python3',
        ['-I', '-B', 'world/blend-zip/convert.py', dir],
        stop.signal,
      )
      const info = JSON.parse(readFileSync(join(dir, 'controls.json'), 'utf8'))
      const current =
        job.indexOnly &&
        readFileSync(join(buildDir(store.state.published.asset), 'world.glb'))
      if (!job.source) {
        mkdirSync(originals, { mode: 0o700, recursive: true })
        copyFileSync(join(dir, 'input.zip'), original(id))
      }
      store.updateBake((s) => ({
        next: acceptControls(progressBake(s, id, 'packing'), info, current),
      }))
      if (job.indexOnly) return
      await run(
        process.execPath,
        ['world/blend-zip/pack.mjs', dir],
        stop.signal,
      )
      store.updateBake((s) =>
        finishBake(
          s,
          id,
          readFileSync(join(dir, 'world.glb')),
          catalog(s.published.model),
        ),
      )
    } catch (error) {
      if (store.state.bake?.id === id) {
        rmSync(original(id), { force: true })
        try {
          store.updateBake((s) => ({
            next: failBake(
              s,
              id,
              [409, 422].includes(error.status) ? error.message : undefined,
            ),
          }))
        } catch {
          /* An expired task is already shown as failed. */
        }
      }
    } finally {
      clearTimeout(timeout)
      jobs.delete(id)
      rmSync(dir, { force: true, recursive: true })
    }
  }

  const route = '/api/admin/blend-zip'
  app.get(route + '/editor', (_req, res) => res.json(sourceEditor(store.state)))
  app.post(route + '/editor', (req, res) => {
    const next = editJob(
      startBake(store.state, req.body?.token),
      req.body.edits,
    )
    const { id, source } = next.bake
    const dir = jobDir(id)
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      copyFileSync(original(source), join(dir, 'input.zip'))
      store.updateBake(() => ({ next }))
    } catch {
      rmSync(dir, { force: true, recursive: true })
      return res.status(409).json({
        error: '보관된 원본을 찾을 수 없습니다. 사이트 담당자에게 알려 주세요.',
      })
    }
    const stop = new AbortController()
    jobs.set(id, stop)
    res.json(webStatus(next))
    void convert(id, stop).catch(() =>
      console.error('원본 임시 폴더 정리를 확인해 주세요.'),
    )
  })
  app.post(
    route,
    express.raw({
      type: 'application/octet-stream',
      limit: sourceLimit,
      inflate: false,
    }),
    (req, res) => {
      if (!Buffer.isBuffer(req.body))
        return res.status(415).json({ error: '원본 ZIP을 선택하세요.' })
      checkArchive(req.body, req.body.length)
      const next = startBake(
        store.state,
        req.query.token,
        req.query.link === '1',
      )
      const { id } = next.bake
      const dir = jobDir(id)
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        writeFileSync(join(dir, 'input.zip'), req.body, {
          flag: 'wx',
          mode: 0o600,
        })
        store.updateBake(() => ({ next }))
      } catch {
        rmSync(dir, { force: true, recursive: true })
        return res.status(503).json({
          error: '원본을 저장하지 못했습니다. 저장 공간을 확인해 주세요.',
        })
      }
      const stop = new AbortController()
      jobs.set(id, stop)
      res.json(webStatus(next))
      void convert(id, stop).catch(() =>
        console.error('원본 임시 폴더 정리를 확인해 주세요.'),
      )
    },
  )
  app.delete(route + '/:id', (req, res) => {
    const { id } = req.params
    store.updateBake((s) => ({ next: cancelBake(s, id) }))
    jobs.get(id)?.abort()
    rmSync(original(id), { force: true })
    res.json(webStatus(store.state))
  })
  app.use(route, (error, req, res, next) => {
    if (error.status === 413)
      return res
        .status(413)
        .json({ error: '원본 ZIP은 96MB까지 올릴 수 있습니다.' })
    next(error)
  })
}
