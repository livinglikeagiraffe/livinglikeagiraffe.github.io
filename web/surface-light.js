import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'

// Reuse the colour chart already bound to the continuous surfaces. A triangle
// partly hidden by furniture may have been sent to the fallback UV atlas.
// Check its visible fragments against the original Cycles position pass.
class SurfaceLight extends MaterialPluginBase {
  constructor(material, chart, projection, detail, projected) {
    super(material, 'RirajiSurfaceLight', 190, {})
    this.detail = detail
    this.projected = projected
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
    return {
      externalUniforms: [
        'chartU',
        'chartV',
        'chartZ',
        'windowU',
        'windowV',
        'windowZ',
        'roomWeight',
      ],
    }
  }
  getSamplers(list) {
    list.push('lightChart')
    if (this.detail) list.push('roomChart')
  }
  hardBindForSubMesh(_buffer, _scene, _engine, subMesh) {
    const effect = subMesh.effect,
      p = this.projection
    effect.setTexture('lightChart', this.chart)
    effect.setFloat4('chartU', p[0], p[1], p[2], p[3])
    effect.setFloat4('chartV', p[4], p[5], p[6], p[7])
    effect.setFloat4('chartZ', p[8], p[9], p[10], p[11])
    const state = this.detail
    if (state) {
      effect.setTexture('roomChart', state.texture || this.chart)
      effect.setFloat('roomWeight', state.weight)
      const f = state.frame
      if (f) {
        effect.setFloat4('windowU', f[0], f[1], f[2], f[3])
        effect.setFloat4('windowV', f[4], f[5], f[6], f[7])
        effect.setFloat4('windowZ', f[8], f[9], f[10], f[11])
      }
    }
  }
  getCustomCode(stage) {
    if (stage !== 'fragment') return null
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        uniform sampler2D lightChart, roomChart;
        uniform vec4 windowU, windowV, windowZ;
        uniform float roomWeight;
        uniform vec4 chartU, chartV, chartZ;
        vec4 chartMatch(vec4 tap, float depth) {
          float valid = 1. - smoothstep(.65,1.35,abs(tap.a*255. - depth));
          return vec4(tap.rgb * valid,valid);
        }
        #ifdef WEBGL2
        // Reject neighbours behind the edge before filtering. Interpolating
        // two unrelated depths first can match a third, unrelated surface.
        vec4 chartTap(sampler2D sheet, ivec2 at, ivec2 last, float depth) {
          return chartMatch(texelFetch(sheet,clamp(at,ivec2(0),last),0),depth);
        }
        #endif
        vec4 sampleChart(sampler2D sheet, vec2 lightUV, float d) {
        // Let the projected footprint choose the mip. A negative bias
        // undersamples railings and other narrow, receding surfaces.
        vec4 cy = chartMatch(texture2D(sheet,lightUV),d);
        #ifdef WEBGL2
          ivec2 grid = textureSize(sheet,0);
          vec2 pixel = lightUV*vec2(grid)-.5;
          float footprint = max(length(dFdx(pixel)),length(dFdy(pixel)));
          float detail = 1. - smoothstep(.8,1.5,footprint);
          if (detail>0.) {
            ivec2 at = ivec2(floor(pixel)), last = grid-1;
            vec2 f = fract(pixel);
            vec4 fine = mix(
              mix(chartTap(sheet,at,last,d),chartTap(sheet,at+ivec2(1,0),last,d),f.x),
              mix(chartTap(sheet,at+ivec2(0,1),last,d),chartTap(sheet,at+ivec2(1,1),last,d),f.x),f.y);
            cy = mix(cy,fine,detail);
          }
        #endif
        cy.rgb /= max(cy.a,1.e-5);
        #ifdef GAMMAALBEDO
          cy.rgb = toLinearSpace(cy.rgb);
        #endif
        if (min(lightUV.x,lightUV.y)<=0. || max(lightUV.x,lightUV.y)>=1. || d<3. || d>253.)
          cy.a = 0.;
        return cy;
        }
      `,
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
        vec4 spot = vec4(vPositionW,1.0);
        ${
          this.projected
            ? ''
            : `
        vec2 lightUV = vec2(dot(chartU,spot),dot(chartV,spot));
        vec4 baseLight = sampleChart(lightChart,lightUV,dot(chartZ,spot));
        surfaceAlbedo=mix(surfaceAlbedo,baseLight.rgb,baseLight.a);
        `
        }
        ${
          this.detail
            ? `
        if (roomWeight > 0.) {
          vec2 uvRoom = vec2(dot(windowU,spot),dot(windowV,spot));
          vec4 fineLight = sampleChart(roomChart,uvRoom,dot(windowZ,spot));
          vec2 edgeRoom = min(uvRoom,1.-uvRoom);
          float fade = smoothstep(0.,.018,min(edgeRoom.x,edgeRoom.y));
          surfaceAlbedo=mix(surfaceAlbedo,fineLight.rgb,fineLight.a*fade*roomWeight);
        }
        `
            : ''
        }
      `,
    }
  }
}
export function installSurfaceLight(meshes, detail) {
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
    if (m.unlit && info?.riragiBaked && (detail || !info.riragiProjection))
      new SurfaceLight(
        m,
        source.albedoTexture,
        projection,
        detail,
        !!info.riragiProjection,
      )
  }
}
