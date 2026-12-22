import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'

// Reuse the colour chart already bound to the continuous surfaces. A triangle
// partly hidden by furniture may have been sent to the fallback UV atlas.
// Check its visible fragments against the original Cycles position pass.
class SurfaceLight extends MaterialPluginBase {
  constructor(material, chart, projection) {
    super(material, 'RirajiSurfaceLight', 190, {})
    this.chart = chart
    this.projection = projection
    this.doNotSerialize = true
    this.registerForExtraEvents = true
    this._enable(true)
    this.markAllDefinesAsDirty()
  }
  getClassName() {
    return 'RirajiSurfaceLight'
  }
  getUniforms() {
    return { externalUniforms: ['chartU', 'chartV', 'chartZ'] }
  }
  getSamplers(list) {
    list.push('lightChart')
  }
  hardBindForSubMesh(_buffer, _scene, _engine, subMesh) {
    const effect = subMesh.effect,
      p = this.projection
    effect.setTexture('lightChart', this.chart)
    effect.setFloat4('chartU', p[0], p[1], p[2], p[3])
    effect.setFloat4('chartV', p[4], p[5], p[6], p[7])
    effect.setFloat4('chartZ', p[8], p[9], p[10], p[11])
  }
  getCustomCode(stage) {
    if (stage !== 'fragment') return null
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D lightChart;
        uniform vec4 chartU, chartV, chartZ;
        vec4 chartMatch(vec4 tap, float depth) {
          float valid = 1. - smoothstep(.65,1.35,abs(tap.a*255. - depth));
          return vec4(tap.rgb * valid,valid);
        }
        #ifdef WEBGL2
        // Reject neighbours behind the edge before filtering. Interpolating
        // two unrelated depths first can match a third, unrelated surface.
        vec4 chartTap(ivec2 at, ivec2 last, float depth) {
          return chartMatch(texelFetch(lightChart,clamp(at,ivec2(0),last),0),depth);
        }
        #endif
      `,
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
        vec4 spot = vec4(vPositionW,1.0);
        vec2 lightUV = vec2(dot(chartU,spot),dot(chartV,spot));
        // Let the projected footprint choose the mip. A negative bias
        // undersamples railings and other narrow, receding surfaces.
        float d = dot(chartZ,spot);
        vec4 cy = chartMatch(texture2D(lightChart,lightUV),d);
        #ifdef WEBGL2
          ivec2 grid = textureSize(lightChart,0);
          vec2 pixel = lightUV*vec2(grid)-.5;
          float footprint = max(length(dFdx(pixel)),length(dFdy(pixel)));
          float detail = 1. - smoothstep(.8,1.5,footprint);
          if (detail>0.) {
            ivec2 at = ivec2(floor(pixel)), last = grid-1;
            vec2 f = fract(pixel);
            vec4 fine = mix(
              mix(chartTap(at,last,d),chartTap(at+ivec2(1,0),last,d),f.x),
              mix(chartTap(at+ivec2(0,1),last,d),chartTap(at+ivec2(1,1),last,d),f.x),f.y);
            cy = mix(cy,fine,detail);
          }
        #endif
        cy.rgb /= max(cy.a,1.e-5);
        #ifdef GAMMAALBEDO
          cy.rgb = toLinearSpace(cy.rgb);
        #endif
        if (min(lightUV.x,lightUV.y)>0. && max(lightUV.x,lightUV.y)<1. && d>=3. && d<=253.)
          surfaceAlbedo=mix(surfaceAlbedo,cy.rgb,cy.a);
      `,
    }
  }
}
export function installSurfaceLight(meshes) {
  const materials = new Set(meshes.map((mesh) => mesh.material).filter(Boolean))
  const source = [...materials].find(
    (m) => m.metadata?.gltf?.extras?.riragiProjection,
  )
  const projection = source?.metadata.gltf.extras.riragiProjection
  if (
    !source?.albedoTexture ||
    !Array.isArray(projection) ||
    projection.length !== 12 ||
    !projection.every(Number.isFinite)
  )
    return
  for (const m of materials) {
    const info = m.metadata?.gltf?.extras
    if (m.unlit && info?.riragiBaked && !info.riragiProjection)
      new SurfaceLight(m, source.albedoTexture, projection)
  }
}
