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
      `,
      CUSTOM_FRAGMENT_UPDATE_ALPHA: `
        vec4 spot = vec4(vPositionW,1.0);
        vec2 lightUV = vec2(dot(chartU,spot),dot(chartV,spot));
        vec4 cy = texture2D(lightChart,lightUV,-0.55);
        #ifdef GAMMAALBEDO
          cy.rgb = toLinearSpace(cy.rgb);
        #endif
        float d = dot(chartZ,spot);
        float weight = 1. - smoothstep(.65,1.35,abs(cy.a * 255. - d));
        if (min(lightUV.x,lightUV.y)>0. && max(lightUV.x,lightUV.y)<1. && d>=3. && d<=253.)
          surfaceAlbedo=mix(surfaceAlbedo,cy.rgb,weight);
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
