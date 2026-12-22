import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase.js'
import { MultiMaterial } from '@babylonjs/core/Materials/multiMaterial.js'
import { Color3 } from '@babylonjs/core/Maths/math.color.js'

// Parts of a character are drawn together when they differ only in base
// colour, metalness, roughness and specular strength: those four travel with
// the vertices, and one material of what the parts have in common draws them
// all, on every character that needs it.

/** Vertex kind holding metalness, roughness and specular strength. */
export const PART_SURFACE_KIND = 'partSurface'

const TEXTURES = [
  'albedoTexture',
  'bumpTexture',
  'metallicTexture',
  'ambientTexture',
  'emissiveTexture',
  'reflectanceTexture',
  'metallicReflectanceTexture',
]
const LAYERS = ['clearCoat', 'sheen', 'anisotropy', 'iridescence', 'detailMap']

// Multiplies the material's own (neutral or mapped) values.
class PartSurface extends MaterialPluginBase {
  constructor(material) {
    super(material, 'RiragiPartSurface', 190)
    this.doNotSerialize = true
    this._enable(true)
  }
  getClassName() {
    return 'RiragiPartSurface'
  }
  getAttributes(attributes) {
    attributes.push(PART_SURFACE_KIND)
  }
  getCustomCode(stage) {
    const varying = 'varying vec3 vPartSurface;\n'
    return stage === 'vertex'
      ? {
          CUSTOM_VERTEX_DEFINITIONS: 'attribute vec4 partSurface;\n' + varying,
          CUSTOM_VERTEX_MAIN_END: 'vPartSurface = partSurface.xyz;\n',
        }
      : {
          CUSTOM_FRAGMENT_DEFINITIONS: varying,
          CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
            metallicRoughness *= vPartSurface.xy;
            metallicReflectanceFactors.a *= vPartSurface.z;`,
        }
  }
}

/** The values of `material` that its parts carry themselves. */
export function carried(material) {
  return {
    color: [...material.albedoColor.asArray(), material.alpha],
    surface: [
      material.metallic ?? 1,
      material.roughness ?? 1,
      material.metallicF0Factor ?? 1,
    ],
  }
}

// Everything else about a material: parts with the same description share
// one. A layered material (clear coat, glass) is only ever its own.
function description(material) {
  const mapped = TEXTURES.map((slot) => material[slot]).filter(Boolean)
  const layered =
    LAYERS.some((layer) => material[layer]?.isEnabled) ||
    material.subSurface?.isRefractionEnabled ||
    material.subSurface?.isTranslucencyEnabled ||
    material.getActiveTextures().some((texture) => !mapped.includes(texture))
  if (layered) return 'own ' + material.uniqueId
  return JSON.stringify([
    TEXTURES.map((slot) => {
      const t = material[slot]
      return t && [
        t.getInternalTexture()?.uniqueId ?? t.uniqueId,
        t.coordinatesIndex, t.level, t.hasAlpha, t.wrapU, t.wrapV,
        t.uOffset, t.vOffset, t.uScale, t.vScale, t.uAng, t.vAng, t.wAng,
      ]
    }),
    material.transparencyMode,
    material.alphaCutOff,
    material.useAlphaFromAlbedoTexture,
    material.backFaceCulling,
    material.twoSidedLighting,
    material.unlit,
    // Specular-glossiness values are not among those the vertices carry.
    material.metallic === null && [
      material.reflectivityColor.asArray(),
      material.microSurface,
    ],
    material.emissiveColor.asArray(),
    material.emissiveIntensity,
    material.metallicReflectanceColor.asArray(),
    material.indexOfRefraction,
    material.ambientTextureStrength,
    material.useAmbientOcclusionFromMetallicTextureRed,
    material.useRoughnessFromMetallicTextureGreen,
    material.useMetallnessFromMetallicTextureBlue,
  ])
}

// Things made once per key and handed out until the last user is gone.
function leased(make, dispose) {
  const entries = new Map()
  return (key, ...from) => {
    let entry = entries.get(key)
    if (!entry) entries.set(key, (entry = { made: make(...from), users: 0 }))
    entry.users++
    return {
      made: entry.made,
      release() {
        if (--entry.users) return
        entries.delete(key)
        dispose(entry.made)
      },
    }
  }
}

/** The shared materials of one scene; `style` lights each new one. */
export function partSurfaces(scene, style) {
  const keys = new WeakMap()
  const keyOf = (material) => {
    if (!keys.has(material)) keys.set(material, description(material))
    return keys.get(material)
  }
  const single = leased(
    (source) => {
      const material = source.clone('캐릭터 · ' + source.name)
      material.albedoColor = Color3.White()
      material.alpha = 1
      if (material.metallic !== null) material.metallic = 1
      if (material.roughness !== null) material.roughness = 1
      material.metallicF0Factor = 1
      new PartSurface(material)
      style(material)
      return material
    },
    // Its textures are clones as well.
    (material) => material.dispose(false, true),
  )
  const combined = leased(
    (sources) => {
      const leases = sources.map((source) => single(keyOf(source), source))
      const material = new MultiMaterial('캐릭터 차림', scene)
      material.subMaterials = leases.map((lease) => lease.made)
      return { material, leases }
    },
    ({ material, leases }) => {
      material.dispose()
      for (const lease of leases) lease.release()
    },
  )
  return {
    keyOf,
    /**
     * A lease on the material that draws parts made of `sources`, one sub
     * material each, from vertices with `kinds`. The same surfaces and kinds
     * give the same material and keep a mesh's shaders; a mesh handed another
     * material loses them, as it must when its vertices carry other kinds.
     */
    acquire(sources, kinds) {
      const key = JSON.stringify([sources.map(keyOf), kinds])
      const { made, release } = combined(key, sources)
      return { material: made.material, release }
    },
  }
}
