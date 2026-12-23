import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Constants } from '@babylonjs/core/Engines/constants'
import { ToHalfFloat } from '@babylonjs/core/Misc/halfFloat'

// Fixed-room textures already contain the source view transform. Only live PBR
// surfaces pass through the scene's Blender-generated HDR-to-display table.
export function studioDisplay(scene, encoded, getFields) {
  // One ambient cube per grid point, read per pixel: a bench along three walls
  // takes the light of each wall, not of the middle of the room.
  const tables = new WeakMap()
  const unlit = {
    size: 1,
    min: [0, 0],
    max: [1, 1],
    samples: new Array(18).fill(0),
  }
  function table(field) {
    if (tables.has(field)) return tables.get(field)
    const { size, samples } = field
    const pixels = new Uint16Array(size * 6 * size * 4)
    for (let row = 0; row < size; row++)
      for (let column = 0; column < size; column++)
        for (let axis = 0; axis < 6; axis++) {
          const from = 18 * (row * size + column) + 3 * axis
          const to = 4 * (row * size * 6 + axis * size + column)
          for (let j = 0; j < 3; j++)
            pixels[to + j] = ToHalfFloat(samples[from + j])
        }
    const texture = RawTexture.CreateRGBATexture(
      pixels,
      size * 6,
      size,
      scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
      Constants.TEXTURETYPE_HALF_FLOAT,
    )
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE
    tables.set(field, texture)
    return texture
  }
  function fieldOf(mesh) {
    let room = mesh
    while (room && !room.metadata?.gltf?.extras?.roomId) room = room.parent
    return getFields()[room?.metadata?.gltf?.extras?.roomId] ?? unlit
  }
  const lut = new Texture(
    'data:image/png;base64,' + encoded,
    scene,
    true,
    true,
    Texture.BILINEAR_SAMPLINGMODE,
  )
  lut.wrapU = lut.wrapV = Texture.CLAMP_ADDRESSMODE
  // A table, not a picture: anisotropic samples would mix in the next slice and
  // turn bright red light cyan.
  lut.anisotropicFilteringLevel = 1
  class BlenderDisplay extends MaterialPluginBase {
    constructor(material) {
      super(material, 'BlenderDisplay', 200, {}, true)
      this.registerForExtraEvents = true
      this._enable(true)
    }
    isReadyForSubMesh() {
      return lut.isReady()
    }
    getUniforms() {
      return { externalUniforms: ['studioFieldOrigin', 'studioFieldSpan'] }
    }
    hardBindForSubMesh(_buffer, _scene, _engine, subMesh) {
      const field = fieldOf(subMesh.getRenderingMesh())
      const { effect } = subMesh
      effect.setTexture('studioFieldSampler', table(field))
      const { min, max, size } = field
      effect.setFloat3('studioFieldOrigin', min[0], min[1], size)
      effect.setFloat2(
        'studioFieldSpan',
        Math.max(0.001, max[0] - min[0]),
        Math.max(0.001, max[1] - min[1]),
      )
    }
    getSamplers(samplers) {
      samplers.push('studioDisplaySampler', 'studioFieldSampler')
    }
    bindForSubMesh(_buffer, _scene, _engine, subMesh) {
      subMesh.effect.setTexture('studioDisplaySampler', lut)
    }
    getCustomCode(stage) {
      if (stage !== 'fragment') return null
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
          uniform sampler2D studioDisplaySampler;
          uniform sampler2D studioFieldSampler;
          uniform vec3 studioFieldOrigin;
          uniform vec2 studioFieldSpan;
          vec3 studioIrradiance(vec3 position, vec3 normal) {
            float size = studioFieldOrigin.z;
            vec2 at = clamp((position.xz - studioFieldOrigin.xy) / studioFieldSpan, 0.0, 1.0) * (size - 1.0) + 0.5;
            vec3 side = vec3(normal.x > 0.0 ? 0.0 : 1.0, normal.y > 0.0 ? 2.0 : 3.0, normal.z > 0.0 ? 4.0 : 5.0);
            vec3 weights = normal * normal;
            vec2 scale = vec2(1.0 / (6.0 * size), 1.0 / size);
            return weights.x * texture2D(studioFieldSampler, vec2(side.x * size + at.x, at.y) * scale).rgb +
              weights.y * texture2D(studioFieldSampler, vec2(side.y * size + at.x, at.y) * scale).rgb +
              weights.z * texture2D(studioFieldSampler, vec2(side.z * size + at.x, at.y) * scale).rgb;
          }
          vec3 studioDisplayRGB(vec3 linearRGB) {
            vec3 uvw = clamp(log2(1.0 + 16.0 * max(linearRGB, vec3(0.0))) / 10.0, 0.0, 1.0) * 31.0;
            vec2 uv = vec2((32.0 * floor(uvw.b) + uvw.r + 0.5) / 1024.0, (uvw.g + 0.5) / 32.0);
            vec2 next = uv + vec2(step(floor(uvw.b), 30.0) / 32.0, 0.0);
            return mix(texture2D(studioDisplaySampler, uv).rgb, texture2D(studioDisplaySampler, next).rgb, fract(uvw.b));
          }`,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
          finalDiffuse += surfaceAlbedo * studioIrradiance(vPositionW, normalW);
        `,
        CUSTOM_FRAGMENT_BEFORE_FOG:
          'finalColor.rgb = toLinearSpace(studioDisplayRGB(finalColor.rgb));',
      }
    }
  }
  return (material) => new BlenderDisplay(material)
}
