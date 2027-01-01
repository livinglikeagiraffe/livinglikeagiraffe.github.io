import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  changeDraft,
  requireRevision,
  versionName,
  versionRecord,
} from './draft-versions.mjs'
import { storyRequest } from './story-publication.mjs'
import { webKey, webRequest } from './web-publication.mjs'
import { publishedState, restoredState } from './world-views.mjs'
import { validate, seed } from './layout.mjs'

import {
  root,
  writeAtomic,
  json,
  put,
  catalog,
  buildDir,
  versionFile,
} from './world-files.mjs'
import { progress } from './job-progress.mjs'
import { cachedLighting } from './baked-lighting.mjs'
import { assetKey, initialAsset } from './visitor-asset.mjs'

export function conflict(message) {
  return Object.assign(Error(message), { status: 409 })
}

const building = (job) => ['대기', '베이크', '최적화'].includes(job?.status)

export class WorldStore {
  #file = path.join(root, 'state.json')
  #state
  #castAvailable
  #bakes = new Set()
  constructor(castAvailable = () => true) {
    this.#castAvailable = castAvailable
    if (fs.existsSync(this.#file)) this.#state = json(this.#file)
    else {
      const draft = {
        id: randomUUID(),
        model: 'initial',
        layout: seed(catalog('initial')),
      }
      this.#save({
        draft,
        published: { ...draft, asset: initialAsset(draft) },
        previous: null,
        job: null,
      })
    }
    if (building(this.#state.job))
      this.#save({
        ...this.#state,
        job: {
          ...this.#state.job,
          status: '실패',
          error: '서버가 재시작되었습니다. 작업을 다시 요청하세요.',
        },
      })
  }
  #save(next) {
    put(this.#file, next)
    const old = this.#state
    this.#state = structuredClone(next)
    // The lock permits just one writer. Only retire this feature's own files
    // after the swap, never any of the editor's reusable bakes.
    if (old && old.webToken !== next.webToken) {
      const keys = (s) => [
        s.published.asset,
        s.previous?.asset,
        s.webReview && webKey(s.webReview.id),
      ]
      const sources=s=>[s.published.webModel?.author?.source,s.previous?.webModel?.author?.source,s.webReview?.webModel.author?.source,s.bake?.source,s.bake?.id]
      for(const id of sources(old)){
        if(!/^[a-f0-9-]{36}$/.test(id)||sources(next).includes(id)) continue
        try{ fs.unlinkSync(path.join(root,'blender-originals',id+'.zip')) }catch{}
      }
      const keep = keys(next)
      for (const key of keys(old)) {
        if (!/^web-[a-f0-9-]{36}$/.test(key) || keep.includes(key)) continue
        try {
          fs.unlinkSync(path.join(buildDir(key), 'world.glb'))
          fs.rmdirSync(buildDir(key))
        } catch {
          /* A failed cleanup cannot roll back a successful swap. */
        }
      }
    }
    this.#stopUnwanted()
  }
  #active(id) {
    return this.#state.job?.id === id && building(this.#state.job)
  }
  // A bake may outlive its job: as long as the draft keeps that light, the next
  // request finds it finished. Otherwise it only keeps others waiting.
  #stopUnwanted() {
    for (const bake of this.#bakes)
      if (!this.#active(bake.id) && bake.light !== assetKey(this.#state.draft)) {
        this.#bakes.delete(bake)
        bake.stop.abort(conflict('가구나 조명이 바뀌어 굽기를 멈췄습니다.'))
      }
  }
  get state() {
    return structuredClone(this.#state)
  }
  storyRequest(method, route, io) {
    const state = this.#state
    return storyRequest(state, method, route, {
      ...io,
      catalog,
      save: (next) => {
        if (this.#state !== state)
          throw conflict('다른 변경이 먼저 저장되었습니다. 다시 확인하세요.')
        this.#save(next)
      },
    })
  }
  updateBake(change) {
    const state = this.#state
    const { next, upload } = change(this.state)
    this.#saveWeb(state, next, upload)
  }
  #saveWeb(state, next, upload) {
    if (this.#state !== state)
      throw conflict('다른 변경이 먼저 저장되었습니다. 다시 확인하세요.')
    const file = upload && path.join(buildDir(upload.key), 'world.glb')
    if (file) writeAtomic(file, upload.data)
    try {
      this.#save(next)
    } catch (error) {
      if (file && this.#state === state) fs.rmSync(file, { force: true })
      throw error
    }
  }
  webRequest(method, route, io) {
    const state = this.#state
    return webRequest(state, method, route, {
      ...io,
      catalog,
      available: (snap) => {
        const file = path.join(buildDir(snap.asset), 'world.glb')
        const size = fs.statSync(file, { throwIfNoEntry: false })?.size
        return (
          size &&
          (!snap.webModel || size === snap.webModel.size) &&
          this.#castAvailable(snap.cast)
        )
      },
      save: (next, upload) => this.#saveWeb(state, next, upload),
    })
  }
  versions() {
    return structuredClone(this.#state.versions ?? [])
  }
  // Immutable layout files are written first. Only the atomic state swap
  // makes them visible; a failed swap may leave an unreferenced file.
  #record(next, records) {
    if (!records.length) return this.#save(next)
    const snapshot = this.#state.draft
    const index = this.#state.versions ?? []
    const additions = records.filter(
      (r) => !index.some((entry) => entry.id === r.id),
    )
    if (additions.length) {
      const file = versionFile(snapshot.id)
      if (!fs.existsSync(file)) put(file, snapshot)
    }
    this.#save({ ...next, versions: [...additions.reverse(), ...index] })
  }
  version(id) {
    const entry = this.#state.versions?.find((r) => r.id === id)
    if (!entry)
      throw Object.assign(Error('버전을 찾을 수 없습니다.'), { status: 404 })
    return json(versionFile(entry.revision))
  }
  nameVersion(expected, name) {
    requireRevision(this.#state.draft, expected)
    const record = versionRecord(this.#state.draft, 'named', versionName(name))
    this.#record(this.#state, [record])
    return this.#state.versions.find((entry) => entry.id === record.id)
  }
  restoreVersion(expected, id) {
    const { model, layout } = this.version(id)
    return this.edit(expected, model, layout, 'restore')
  }
  edit(expected, model, layout, reason) {
    requireRevision(this.#state.draft, expected)
    const { next, records } = changeDraft(
      this.#state,
      expected,
      model,
      validate(layout, catalog(model)),
      reason,
    )
    if (reason === 'restore' || next.job?.kind === 'review') next.job = null
    this.#record(next, records)
    return next.draft
  }
  beginReview(expected, castKey) {
    return this.#begin(expected, 'review', castKey)
  }
  beginPublication(expected, castKey) {
    return this.#begin(expected, 'publish', castKey)
  }
  #begin(expected, kind, castKey) {
    const { draft, job, published } = this.#state
    if (draft.id !== expected) throw conflict('저장된 최신 초안을 확인하세요.')
    if (kind === 'review' && job?.kind === 'publish' && building(job))
      throw conflict('현재 발행이 끝난 뒤 결과를 준비할 수 있습니다.')
    if (
      kind === 'publish' &&
      job?.kind === 'review' &&
      job.revision === expected &&
      (building(job) || job.status === '검토 가능')
    )
      throw conflict('준비한 결과를 열고 그 화면에서 공개하세요.')
    if (
      job?.revision === expected &&
      job.kind === kind &&
      (job.castKey ?? null) === (castKey ?? null)
    ) {
      if (building(job)) return { id: job.id }
      if (job.status === '검토 가능' && this.#assetExists(job.asset) && this.#castAvailable(job.cast))
        return { id: job.id }
      if (
        kind === 'publish' &&
        job.status === '공개 완료' &&
        published.asset === cachedLighting(draft) && this.#castAvailable(published.cast)
      )
        return { id: job.id }
    }

    const id = randomUUID()
    this.#save({
      ...this.#state,
      job: {
        id,
        kind,
        revision: expected,
        ...(castKey && { castKey }),
        status: '대기',
      },
    })
    // The worker can complete only this request. The authoritative snapshot and
    // destination never cross the callback boundary.
    const active = () => this.#active(id)
    const bake = { id, light: assetKey(draft), stop: new AbortController() }
    this.#bakes.add(bake)
    const pace = progress()
    const status = (status, error) => {
      this.#save({
        ...this.#state,
        job: {
          ...this.#state.job,
          status,
          error,
          bakePercent: undefined,
          minutesLeft: undefined,
        },
      })
    }
    return {
      id,
      isCurrent: active,
      signal: bake.stop.signal,
      // The worker calls this once it is done with the request, however it ended.
      end: () => {
        pace.at('완료')
        this.#bakes.delete(bake)
      },
      snapshot: structuredClone(draft),
      stage: (next, percent) => {
        if (!active()) return
        if (
          next === '베이크' &&
          this.#state.job.status === next &&
          Number.isInteger(percent)
        ) {
          if (
            percent >= 0 &&
            percent <= 100 &&
            percent > (this.#state.job.bakePercent ?? -1)
          ) {
            pace.at(next, percent)
            this.#state.job.bakePercent = percent
            this.#state.job.minutesLeft = pace.view.minutesLeft
          }
          return
        }
        const allowed = { 대기: '베이크', 베이크: '최적화' }
        if (allowed[this.#state.job.status] !== next)
          throw Error('잘못된 빌드 단계입니다.')
        status(next)
      },
      complete: (cast) => {
        if (!active()) return
        const snapshot = {
          ...draft,
          asset: cachedLighting(draft),
          ...(cast !== undefined && { cast }),
        }
        if (!snapshot.asset) throw Error('검증된 렌더 파일이 없습니다.')
        if (kind === 'publish') this.#publish(snapshot)
        else
          this.#save({
            ...this.#state,
            job: {
              ...this.#state.job,
              status: '검토 가능',
              ...(cast !== undefined && { cast }),
              asset: snapshot.asset,
            },
          })
      },
      fail: (error) => {
        if (active()) status('실패', error.message)
      },
    }
  }
  reviewedSnapshot(id) {
    const { job, draft } = this.#state
    if (
      !job ||
      job.id !== id ||
      job.kind !== 'review' ||
      job.status !== '검토 가능' ||
      job.revision !== draft.id
    )
      throw conflict(
        '초안이나 검토 대상이 변경되었습니다. 최신 초안의 결과를 다시 확인하세요.',
      )
    if (!this.#assetExists(job.asset) || !this.#castAvailable(job.cast)) {
      const error = '공개할 월드 또는 캐릭터 파일이 없습니다. 공개 전 미리보기를 다시 만드세요.'
      this.#save({ ...this.#state, job: { ...job, status: '실패', error } })
      throw conflict(error)
    }
    return structuredClone({
      ...draft,
      asset: job.asset,
      ...(Object.hasOwn(job, 'cast') && { cast: job.cast }),
    })
  }
  approveReview(id) {
    const { job } = this.#state
    if (job?.id === id && job.kind === 'review' && job.status === '공개 완료')
      return
    const snapshot = this.reviewedSnapshot(id)
    this.#publish(snapshot)
  }
  #assetExists(key) {
    return fs.existsSync(path.join(buildDir(key), 'world.glb'))
  }
  #publish(snapshot) {
    this.#save(publishedState(this.#state, snapshot))
  }
  restore() {
    if (!this.#state.previous) throw conflict('복원할 이전 공개본이 없습니다.')
    this.#save(restoredState(this.#state))
  }
}
