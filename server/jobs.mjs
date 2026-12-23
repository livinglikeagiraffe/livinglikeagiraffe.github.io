import { exportHandoff } from './blend-handoff.mjs'
import { compareHandoff } from './compare-handoff.mjs'
import fs from 'node:fs'
import { castKey } from '../shared/character-delivery.mjs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { studioFile, buildStudioAsset } from './studio-asset.mjs'
import { catalog, root, modelDir, put, json } from './world-files.mjs'
import { conflict } from './store.mjs'
import { blender } from './blender.mjs'
import { progress } from './job-progress.mjs'
import { assetKey } from './visitor-asset.mjs'
import { cachedLighting, bakeLighting } from './baked-lighting.mjs'

const preparing = '편집용 월드 준비'

export class Jobs {
  #tail = Promise.resolve()
  #downloads = new Map()
  #preparing = new Map()
  constructor(store, prepareCast = async () => undefined) {
    this.prepareCast = prepareCast
    this.store = store
  }
  #enqueue(fn) {
    const next = this.#tail.then(fn)
    this.#tail = next.catch(() => {})
    return next
  }
  publish(expected, sheet) {
    return this.#schedule(
      this.store.beginPublication(expected, castKey(sheet)),
      sheet,
    )
  }
  prepareReview(expected, sheet) {
    return this.#schedule(
      this.store.beginReview(expected, castKey(sheet)),
      sheet,
    )
  }
  #schedule(ticket, sheet) {
    if (ticket.snapshot)
      this.#enqueue(async () => {
        try {
          if (!ticket.isCurrent()) return
          const cast = await this.prepareCast(ticket.snapshot.layout, sheet)
          if (!ticket.isCurrent()) return
          await bakeLighting(ticket.snapshot, ticket.stage, ticket.signal)
          ticket.complete(cast)
        } catch (error) {
          ticket.fail(error)
        } finally {
          ticket.end()
        }
      })
    return ticket.id
  }
  async previewLighting(revision, signal) {
    const snapshot = this.store.state.draft
    if (snapshot.id !== revision)
      throw conflict('최신 초안을 다시 열어 주세요.')
    const appearance = assetKey(snapshot)
    const asset =
      cachedLighting(snapshot) ||
      (await this.#enqueue(() => {
        if (assetKey(this.store.state.draft) !== appearance)
          throw conflict('조명 준비 중 초안이 바뀌었습니다.')
        signal?.throwIfAborted()
        return bakeLighting(snapshot, undefined, signal)
      }))
    if (assetKey(this.store.state.draft) !== appearance)
      throw conflict('조명 준비 중 초안이 바뀌었습니다.')
    return { ...snapshot, asset }
  }
  download(snap) {
    const dir = path.join(root, 'handoffs', snap.id)
    const file = path.join(dir, 'world.blend')
    if (
      fs.existsSync(file) &&
      fs.existsSync(path.join(dir, 'ready.json')) &&
      json(path.join(dir, 'ready.json'))?.sourceLights === true
    )
      return Promise.resolve(file)
    if (!this.#downloads.has(snap.id)) {
      const pending = this.#enqueue(async () => {
        put(path.join(dir, 'snapshot.json'), snap)
        await exportHandoff(
          snap,
          path.join(modelDir(snap.model), 'source.blend'),
          dir,
        )
        put(path.join(dir, 'ready.json'), { sourceLights: true })
        return file
      }).finally(() => this.#downloads.delete(snap.id))
      this.#downloads.set(snap.id, pending)
    }
    return this.#downloads.get(snap.id)
  }
  studioAsset(model) {
    const file = studioFile(model)
    return fs.existsSync(file) ? Promise.resolve(file) : this.#prepare(model)
  }
  #prepare(model) {
    const track = progress()
    this.#preparing.set(model, track)
    return this.#enqueue(() => {
      track.at(preparing)
      return buildStudioAsset(model, (percent) => track.at(preparing, percent))
    }).finally(() => {
      track.at('완료')
      if (this.#preparing.get(model) === track) this.#preparing.delete(model)
    })
  }
  /** How far the editing file of `model` is, or null when none is being made. */
  preparation(model) {
    return this.#preparing.get(model)?.view ?? null
  }
  async upload(buffer) {
    const id = randomUUID(),
      dir = modelDir(id)
    fs.mkdirSync(dir, { recursive: true })
    const source = path.join(dir, 'source.blend')
    fs.writeFileSync(source, buffer)
    try {
      await this.#enqueue(() => blender('inspect', source, dir))
      const candidate = catalog(id)
      if (
        !/^[a-f0-9-]{36}$/.test(candidate.handoff) ||
        !fs.existsSync(
          path.join(root, 'handoffs', candidate.handoff, 'ready.json'),
        )
      )
        throw conflict('이 파일의 인계 기준을 찾을 수 없습니다.')
      await this.studioAsset(id)
      return this.compare(id)
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw e
    }
  }
  compare(id, choices = {}) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('모델 ID 오류')
    const candidate = catalog(id)
    const base = json(
      path.join(root, 'handoffs', candidate.handoff, 'snapshot.json'),
    )
    const { draft, published } = this.store.state
    return compareHandoff(
      id,
      candidate,
      base,
      catalog(base.model),
      draft,
      published,
      choices,
    )
  }
}
