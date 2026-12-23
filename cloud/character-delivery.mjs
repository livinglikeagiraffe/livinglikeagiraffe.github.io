import { Buffer } from 'node:buffer'
import {
  editorRecipes,
  editorDelivery,
  publishedDelivery,
  recipeKey,
  publicationRecipes,
} from '../shared/character-delivery.mjs'
import { characterProduct } from '../shared/character-product.mjs'
import { asset, commit, reject, waitingDeadline } from './state.mjs'

export const characterByteLimit = 32 * 1024 * 1024
const prefix = 'character-delivery/'
// Seed imports and uploads use different chunk sizes. Each chunk is
// independently base64 encoded, so account for its own padding.
async function availableFiles(db, files) {
  const found = new Set()
  const ids = [...new Set(files)]
  for (let start = 0; start < ids.length; start += 80) {
    const names = ids
      .slice(start, start + 80)
      .map((id) => 'character/' + id + '.glb')
    const { results } = await db
      .prepare(
        `
      SELECT name, count(*) AS parts, min(part) AS first, max(part) AS last,
        max(CASE WHEN part=0 THEN substr(content,1,16) END) AS header,
        sum((length(CAST(content AS BLOB)) / 4) * 3 -
          CASE WHEN substr(CAST(content AS BLOB), -2) = x'3D3D' THEN 2
               WHEN substr(CAST(content AS BLOB), -1) = x'3D' THEN 1
               ELSE 0 END) AS bytes
      FROM files WHERE name IN (${names.map(() => '?').join(',')}) GROUP BY name`,
      )
      .bind(...names)
      .all()
    for (const row of results) {
      const header = Buffer.from(row.header ?? '', 'base64')
      if (
        header.length !== 12 ||
        header.toString('ascii', 0, 4) !== 'glTF' ||
        header.readUInt32LE(4) !== 2
      )
        continue
      const bytes = header.readUInt32LE(8)
      if (
        bytes >= 28 &&
        row.first === 0 &&
        row.last + 1 === row.parts &&
        row.bytes === bytes
      )
        found.add(row.name.slice('character/'.length, -4))
    }
  }
  return found
}

export async function castAvailable(db, cast) {
  const files = new Set(cast?.files ?? [])
  return (await availableFiles(db, files)).size === files.size
}

async function products(db, recipes) {
  const candidates = new Map()
  const keys = [...new Set(recipes.map(recipeKey))]
  for (let start = 0; start < keys.length; start += 80) {
    const names = keys.slice(start, start + 80).map((k) => prefix + k)
    const { results } = await db
      .prepare(
        'SELECT name,value FROM settings WHERE name IN (' +
          names.map(() => '?').join(',') +
          ')',
      )
      .bind(...names)
      .all()
    for (const row of results) {
      try {
        const product = JSON.parse(row.value)
        if (/^[a-f0-9]{16}$/.test(product?.file))
          candidates.set(row.name.slice(prefix.length), product)
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error
      }
    }
  }
  const available = await availableFiles(
    db,
    [...candidates.values()].map((p) => p.file),
  )
  for (const [key, product] of candidates)
    if (!available.has(product.file)) candidates.delete(key)
  return candidates
}

export async function editorListing(db, listing) {
  const known = await products(db, editorRecipes(listing))
  return editorDelivery(listing, (r) => known.get(recipeKey(r)))
}

// Uploads store this plan in the same transaction as the catalog. Never
// change the recipe set underneath a helper that already claimed a task.
export async function planEditorBuild(db, previous, listing, secret) {
  const missing = await remaining(db, editorRecipes(listing))
  if (!missing.length) return null
  const recipes = missing.map((entry) => entry.recipe)
  if (previous?.token && previous.deadline > Date.now()) {
    if (
      previous.attempt ||
      JSON.stringify(previous.recipes) === JSON.stringify(recipes)
    )
      return previous
    return { ...previous, recipes }
  }
  return {
    id: crypto.randomUUID(),
    kind: 'characters',
    recipes,
    token: secret(),
    deadline: waitingDeadline(),
    status: '대기',
  }
}

export async function requestEditorBuild(db, current, listing, origin, secret) {
  const previous = current.state.characterBuild
  const task = await planEditorBuild(db, previous, listing, secret)
  if (!task) return { ready: true }
  if (task !== previous)
    await commit(db, current.version, {
      ...current.state,
      characterBuild: task,
    })
  return {
    id: task.id,
    status: task.status,
    ticket: origin + '/api/helper/' + task.id + '#' + task.token,
  }
}

export function recipesFor(task, layout) {
  return task.kind === 'characters'
    ? task.recipes
    : publicationRecipes(task.cast, layout)
}

export async function remaining(db, recipes) {
  const cached = await products(db, recipes)
  return recipes
    .filter((r) => !cached.has(recipeKey(r)))
    .map((recipe) => ({ key: recipeKey(recipe), recipe }))
}

export async function finishCast(db, sheet, layout) {
  const known = await products(db, publicationRecipes(sheet, layout))
  return publishedDelivery(sheet, layout, (r) => known.get(recipeKey(r)))
}

export async function characterTransfer(
  db,
  current,
  req,
  action,
  recipes,
  readBody,
) {
  const [, key, part] = action
  const recipe = recipes.find((r) => recipeKey(r) === key)
  if (!recipe) reject(403, '이 작업에 포함된 캐릭터만 처리할 수 있습니다.')
  if (part === 'source' && req.method === 'GET')
    return asset(db, 'character/' + recipe.source + '.glb')
  if (part !== 'result' || req.method !== 'PUT')
    reject(405, '지원하지 않는 캐릭터 작업입니다.')
  const bytes = await readBody(req, characterByteLimit)
  const result = characterProduct(bytes, recipe)
  await commit(
    db,
    current.version,
    current.state,
    { name: 'character/' + result.file + '.glb', bytes },
    {
      name: prefix + key,
      value: JSON.stringify({ ...result, bytes: bytes.byteLength }),
    },
    // Replace an incomplete file or stale manifest atomically. The output's
    // content hash is verified by characterProduct before reusing its name.
    [
      db
        .prepare(
          'DELETE FROM files WHERE name=? AND (SELECT version FROM world WHERE id=1)=?',
        )
        .bind('character/' + result.file + '.glb', current.version),
      db
        .prepare(
          'DELETE FROM settings WHERE name=? AND (SELECT version FROM world WHERE id=1)=?',
        )
        .bind(prefix + key, current.version),
    ],
  )
  return { ok: true }
}
