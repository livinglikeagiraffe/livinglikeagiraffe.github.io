// Recipes contain only immutable source IDs and sorted selections. The endpoints
// construct them from the library or a pinned sheet, never from a client path.
import { createHash } from "node:crypto";
import { characterClips } from "./character-route.mjs";

const sorted = (values) => [...new Set(values)].sort();
function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Catalog changes can leave the layout revision and its world bake unchanged.
export const castKey = (sheet) => sheet && digest(sheet);

// The number changes with what the converter makes of the same recipe.
export function recipeKey(recipe) {
  const selection = recipe.kind === "model" ? recipe.wear : recipe.clips;
  return digest([5, recipe.kind, recipe.source, selection]);
}

export function editorRecipes(library) {
  const sources = (entries, field) =>
    new Set(entries.filter((m) => !m.builtin).map((m) => m[field] ?? m.id));
  return [
    ...Array.from(sources(library.models, "file"), (source) => ({
      kind: "model",
      source,
      wear: null,
    })),
    ...Array.from(sources(library.motions, "file"), (source) => ({
      kind: "motion",
      source,
      clips: null,
    })),
  ];
}

export function publicationRecipes(sheet, layout) {
  if (!sheet) return [];
  const recipes = [];
  const outfits = new Map();
  for (const c of layout.characters ?? []) {
    const model = sheet.models[c.model ?? sheet.fallback];
    if (!model) continue;
    if (!outfits.has(model.file)) outfits.set(model.file, new Set());
    for (const id of c.wear ?? []) outfits.get(model.file).add(id);
  }
  for (const [source, wear] of outfits)
    recipes.push({ kind: "model", source, wear: sorted(wear) });
  const clips = [
    layout.defaults?.character,
    ...(layout.characters ?? []),
  ].flatMap(characterClips);
  const byFile = new Map();
  for (const clip of clips) {
    const slash = clip.indexOf("/");
    const id = clip.slice(0, slash);
    const source = sheet.motionFiles?.[id] ?? id;
    if (!sheet.files.includes(source)) continue;
    if (!byFile.has(source)) byFile.set(source, []);
    byFile.get(source).push(clip.slice(slash + 1));
  }
  for (const [source, names] of byFile)
    recipes.push({ kind: "motion", source, clips: sorted(names) });
  return recipes;
}

// A cache miss in the editor uses the authored file while the helper works.
// A publication uses every requested result, or fails before moving its pointer.
export function editorDelivery(library, lookup) {
  const models = new Map(),
    motions = new Map();
  const recipes = editorRecipes(library);
  for (const recipe of recipes) {
    const result = lookup(recipe);
    if (result)
      (recipe.kind === "model" ? models : motions).set(recipe.source, result);
  }
  // Preserve the catalog's file, byte count and authored levels for tools
  // that download a source to fit new clothes or register another version.
  const attach = (entry, display) => (display ? { ...entry, display } : entry);
  return {
    ...library,
    optimization: { total: recipes.length, ready: models.size + motions.size },
    models: library.models.map((m) => attach(m, models.get(m.file))),
    motions: library.motions.map((m) => attach(m, motions.get(m.file ?? m.id))),
  };
}

export function publishedDelivery(sheet, layout, lookup) {
  if (!sheet) return null;
  const models = {},
    motionFiles = {};
  const motionIds = new Map();
  for (const clip of [layout.defaults?.character, ...(layout.characters ?? [])].flatMap(characterClips)) {
    const id = clip.slice(0, clip.indexOf("/"));
    const source = sheet.motionFiles?.[id] ?? id;
    if (!motionIds.has(source)) motionIds.set(source, new Set());
    motionIds.get(source).add(id);
  }
  for (const recipe of publicationRecipes(sheet, layout)) {
    const result = lookup(recipe);
    if (!result) throw Error("캐릭터 전달용 파일 준비가 끝나지 않았습니다.");
    if (recipe.kind === "motion") {
      for (const id of motionIds.get(recipe.source) ?? []) motionFiles[id] = result.file;
    } else
      for (const [id, m] of Object.entries(sheet.models)) {
        if (m.file !== recipe.source) continue;
        models[id] = {
          ...m,
          ...result,
          wearables: (m.wearables ?? []).filter((w) =>
            recipe.wear.includes(w.id),
          ),
        };
      }
  }
  return {
    ...sheet,
    models,
    motionFiles,
    files: sorted([
      ...Object.values(models).map((m) => m.file),
      ...Object.values(motionFiles),
    ]),
  };
}
