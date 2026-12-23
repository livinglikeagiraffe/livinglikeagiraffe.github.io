// What a publishing job is baked from, and what an edit does to one. Light
// depends on furniture and lamps only, so other edits keep the bake.
import { createHash } from 'node:crypto'
import { castKey, publicationRecipes } from '../shared/character-delivery.mjs'
import { characterSheet } from '../shared/character-sheet.mjs'
import { publisherVersion } from '../shared/helper-connection.mjs'
import { lightingInput } from '../shared/lighting-input.mjs'
import { characterListing } from './characters.mjs'

export const active = (job) => job?.token && job.deadline > Date.now()

// `version`: the helper that bakes, which may be older than this studio.
export const bakeKey = (draft, version = publisherVersion) =>
  createHash('sha256')
    .update(
      JSON.stringify([version, draft.model, ...lightingInput(draft.layout)]),
    )
    .digest('hex')

export async function castOf(db, draft) {
  const cast = characterSheet(
    draft.layout,
    await characterListing(db, draft.layout),
  )
  return { cast, castKey: castKey(cast) }
}

/** A finished bake with this light. The latest one is kept in the state by
    itself, so nothing that happens to its job can lose it. */
export const finishedBake = ({ published, previous, baked }, key) =>
  [published, previous, baked].find((s) => s?.asset && s.bakeKey === key)?.asset

export function jobAfterEdit(job, draft) {
  const same =
    job?.kind === 'review' &&
    active(job) &&
    job.bakeKey === bakeKey(draft, job.version)
  // The job moves on to the new revision. When it has started already, the
  // helper starts once more after the bake and only packs the current draft.
  return same ? { ...job, revision: draft.id } : null
}

/** Everything a start settles, from the draft as it is at that moment. A job may
    have waited, moved on or changed hands since, so none of it is older. */
export async function workFor(db, state, version) {
  const { draft } = state
  const key = bakeKey(draft, version)
  const sheet = await castOf(db, draft)
  return {
    ...sheet,
    recipes: publicationRecipes(sheet.cast, draft.layout),
    startedFor: draft.id,
    bakeKey: key,
    reuseAsset: finishedBake(state, key),
    blend: undefined,
  }
}
