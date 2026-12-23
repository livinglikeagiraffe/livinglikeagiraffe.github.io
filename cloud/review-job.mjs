// What a publishing job is baked from, and what an edit does to one. Light
// depends on furniture and lamps only, so other edits keep the bake.
import { createHash } from 'node:crypto'
import { castKey } from '../shared/character-delivery.mjs'
import { characterSheet } from '../shared/character-sheet.mjs'
import { publisherVersion } from '../shared/helper-connection.mjs'
import { lightingInput } from '../shared/lighting-input.mjs'
import { characterListing } from './characters.mjs'

export const active = (job) => job?.token && job.deadline > Date.now()

export const bakeKey = (draft) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        publisherVersion,
        draft.model,
        ...lightingInput(draft.layout),
      ]),
    )
    .digest('hex')

export async function castOf(db, draft) {
  const cast = characterSheet(
    draft.layout,
    await characterListing(db, draft.layout),
  )
  return { cast, castKey: castKey(cast) }
}

/** A finished bake with this light, whichever revision it was made for. */
export const finishedBake = ({ published, previous, job }, key) =>
  [published, previous, job].find((s) => s?.asset && s.bakeKey === key)?.asset

export function jobAfterEdit(job, draft) {
  if (job?.kind !== 'review' || job.bakeKey !== bakeKey(draft)) return null
  // A running job moves on to the new revision and fills in the rest at the
  // end. A finished one stays behind, so its light can be used again.
  if (active(job)) return { ...job, revision: draft.id }
  return job.asset ? job : null
}

/** The baked light for a draft that was edited meanwhile: the helper starts
    once more, now only to pack the current draft with it. */
export async function continueWith(db, job, draft, asset) {
  return {
    ...job,
    ...(await castOf(db, draft)),
    reuseAsset: asset,
    recipes: undefined,
    startedFor: undefined,
    blend: undefined,
  }
}
