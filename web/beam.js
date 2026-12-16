import { Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector'
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
import { Constants } from '@babylonjs/core/Engines/constants'

// Blender's grazing-angle and height falloff are lost in standard glTF.
// The worker only tags a known transparent/emission graph. Never evaluate
// shader code supplied by an asset.
export function installBeams(scene, meshes) {
  const converted = new Map()
  for (const mesh of meshes) {
    const source = mesh.material
    const data = source?.metadata?.gltf?.extras?.riragiBeam
    if (
      !Array.isArray(data) ||
      data.length !== 8 ||
      !data.every(Number.isFinite)
    )
      continue
    if (!converted.has(source)) {
      const [low, high, a, b, exponent, r, g, blue] = data
      if (high <= low || exponent <= 0) continue
      const material = new ShaderMaterial(
        '빛 · ' + source.name,
        scene,
        {
          vertexSource: `
          precision highp float;
          attribute vec3 position,normal;
          uniform mat4 world,view,worldViewProjection;
          varying float facing, height;
          void main(){
            height=(world*vec4(position,1.)).y;
            mat3 m=mat3(view*world);
            vec3 n=normalize(mat3(cross(m[1],m[2]),cross(m[2],m[0]),cross(m[0],m[1]))*normal);
            facing=abs(n.z);
            gl_Position=worldViewProjection*vec4(position,1.);
          }`,
          fragmentSource: `
          precision highp float;
          uniform vec4 ramp;
          uniform vec3 radiance;
          uniform float power;
          varying float facing, height;
          void main(){
            float t=clamp((height-ramp.x)/(ramp.y-ramp.x),0.,1.);
            float alpha=mix(ramp.z,ramp.w,t)*pow(clamp(facing,0.,1.),power);
            gl_FragColor=vec4(pow(max(vec3(0.),radiance*alpha),vec3(1.0/2.2)),1.0);
          }`,
        },
        {
          attributes: ['position', 'normal'],
          uniforms: [
            'world',
            'view',
            'worldViewProjection',
            'ramp',
            'power',
            'radiance',
          ],
          needAlphaBlending: true,
        },
      )
      material.setVector4('ramp', new Vector4(low, high, a, b))
      material.setVector3('radiance', new Vector3(r, g, blue))
      material.setFloat('power', exponent)
      material.backFaceCulling = false
      material.disableDepthWrite = true
      material.alphaMode = Constants.ALPHA_ADD
      converted.set(source, material)
    }
    if (!mesh.isAnInstance) mesh.material = converted.get(source)
  }
}
