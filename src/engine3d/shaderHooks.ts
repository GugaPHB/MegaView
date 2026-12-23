import * as THREE from "three";

export interface SwizzleUniforms {
  uMvAoCh: { value: number };
  uMvRoughnessCh: { value: number };
  uMvRoughnessInv: { value: number };
  uMvMetalnessCh: { value: number };
}

export interface WireUniforms {
  uWire: { value: number };
  uWireOnly: { value: number };
  uWireThickness: { value: number };
  uWireColor: { value: THREE.Color };
}

export interface CutoutUniforms {
  cutoutMap: { value: THREE.Texture };
  cutoutUv: { value: THREE.Matrix3 };
  cutoutTest: { value: number };
  channel: "a" | "g";
}

export interface MegaViewShaderState {
  swizzle?: SwizzleUniforms;
  wire?: WireUniforms;
  cutout?: CutoutUniforms;
}

export function getMegaViewShaderState(material: THREE.Material): MegaViewShaderState {
  if (!material.userData.mvShader) {
    material.userData.mvShader = {};
  }
  return material.userData.mvShader as MegaViewShaderState;
}

export function installMegaViewShader(material: THREE.Material) {
  if (material.userData.mvShaderInstalled) return;
  material.userData.mvShaderInstalled = true;

  material.onBeforeCompile = (shader) => {
    const state = getMegaViewShaderState(material);

    // 1. PBR Swizzle (ORM / ARM / RMA / MRAO / Unity Mask / Separate R/G/B)
    if (state.swizzle) {
      Object.assign(shader.uniforms, state.swizzle);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          `uniform int uMvAoCh;
uniform int uMvRoughnessCh;
uniform int uMvRoughnessInv;
uniform int uMvMetalnessCh;
float mvSampleChannel(vec4 texel, int ch, int inv) {
  float v = (ch == 0) ? texel.r : (ch == 1) ? texel.g : (ch == 2) ? texel.b : texel.a;
  return inv == 1 ? (1.0 - v) : v;
}
void main() {`
        )
        .replace(
          "#include <roughnessmap_fragment>",
          `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
  roughnessFactor *= mvSampleChannel( texelRoughness, uMvRoughnessCh, uMvRoughnessInv );
#endif`
        )
        .replace(
          "#include <metalnessmap_fragment>",
          `float metalnessFactor = metalness;
#ifdef USE_METALNESSMAP
  vec4 texelMetalness = texture2D( metalnessMap, vMetalnessMapUv );
  metalnessFactor *= mvSampleChannel( texelMetalness, uMvMetalnessCh, 0 );
#endif`
        )
        .replace(
          "#include <aomap_fragment>",
          `#ifdef USE_AOMAP
  float ambientOcclusion = ( mvSampleChannel( texture2D( aoMap, vAoMapUv ), uMvAoCh, 0 ) - 1.0 ) * aoMapIntensity + 1.0;
  reflectedLight.indirectDiffuse *= ambientOcclusion;
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  #if defined( USE_ENVMAP ) && defined( STANDARD )
    float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
    reflectedLight.indirectSpecular *= computeSpecularOcclusion( dotNV, ambientOcclusion, material.roughness );
  #endif
#endif`
        );
    }

    // 2. Cutout AlphaTest propagation for channel stand-ins
    if (state.cutout) {
      const c = state.cutout;
      shader.uniforms.cutoutMap = c.cutoutMap;
      shader.uniforms.cutoutUv = c.cutoutUv;
      shader.uniforms.cutoutTest = c.cutoutTest;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          "uniform sampler2D cutoutMap;\nuniform mat3 cutoutUv;\nuniform float cutoutTest;\nvoid main() {"
        )
        .replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>\n#ifdef USE_UV\n  if ( texture2D( cutoutMap, ( cutoutUv * vec3( vUv, 1.0 ) ).xy ).${c.channel} < cutoutTest ) discard;\n#endif`
        );
    }

    // 3. Single-pass Barycentric Wireframe Overlay
    if (state.wire) {
      Object.assign(shader.uniforms, state.wire);
      shader.vertexShader = shader.vertexShader
        .replace(
          "void main() {",
          "attribute vec3 aBary;\nvarying vec3 vMvBary;\nvoid main() {"
        )
        .replace(
          "#include <begin_vertex>",
          "#include <begin_vertex>\n  vMvBary = aBary;"
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          "void main() {",
          `varying vec3 vMvBary;
uniform float uWire;
uniform float uWireOnly;
uniform float uWireThickness;
uniform vec3 uWireColor;
void main() {`
        )
        .replace(
          "#include <dithering_fragment>",
          `#include <dithering_fragment>
  if (uWire > 0.5 || uWireOnly > 0.5) {
    float barySum = vMvBary.x + vMvBary.y + vMvBary.z;
    float edgeFactor = 0.0;
    if (barySum > 0.01) {
      vec3 d = fwidth(vMvBary);
      vec3 a3 = smoothstep(vec3(0.0), max(d * max(uWireThickness, 0.4), vec3(1e-5)), vMvBary);
      edgeFactor = 1.0 - min(min(a3.x, a3.y), a3.z);
    }
    if (uWireOnly > 0.5) {
      if (edgeFactor < 0.08) discard;
      gl_FragColor = vec4(uWireColor, edgeFactor);
    } else {
      gl_FragColor.rgb = mix(gl_FragColor.rgb, uWireColor, edgeFactor * 0.85);
    }
  }`
        );
    }
  };

  material.customProgramCacheKey = () => {
    const s = getMegaViewShaderState(material);
    return [
      "mv",
      s.swizzle ? "sw" : "-",
      s.cutout ? `co:${s.cutout.channel}` : "-",
      s.wire ? "wr" : "-",
    ].join("|");
  };
}
