import * as THREE from "three";
import { SHADOW_GLSL, shadowUniforms } from "./shadowShader";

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

export interface XrayUniforms {
  uXrayOpacity: { value: number };
  uFresnelEdge: { value: number };
}

export interface MegaViewShaderState {
  xray?: XrayUniforms;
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

/** Luz que o LightingRig controla e todos os materiais PBR usam. */
export const lightUniforms = {
  uMvEnvDiffuse: { value: 1 },
  uMvSkyColor: { value: new THREE.Color(0) },
};

const DIR_LOOP = THREE.ShaderChunk.lights_fragment_begin.indexOf("getDirectionalLightInfo(");
const LIGHTS =
  THREE.ShaderChunk.lights_fragment_begin.slice(0, DIR_LOOP) +
  THREE.ShaderChunk.lights_fragment_begin
    .slice(DIR_LOOP)
    .replace("RE_Direct( directLight", "directLight.color *= mvSun;\n\t\tRE_Direct( directLight");

/** Sol e céu com as sombras do ShadowAtlas; onde o céu é bloqueado, o reflexo do ambiente também escurece. */
function installLighting(
  shader: { uniforms: Record<string, unknown>; fragmentShader: string },
  receivesShadow: boolean
) {
  Object.assign(shader.uniforms, lightUniforms, shadowUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "void main() {",
      `uniform float uMvEnvDiffuse;\nuniform vec3 uMvSkyColor;\n${SHADOW_GLSL}\nvoid main() {`
    )
    .replace(
      "#include <lights_fragment_begin>",
      `mat3 mvToWorld = transpose(mat3(viewMatrix));
vec3 mvWorld = cameraPosition - mvToWorld * vViewPosition;
vec3 mvSurface = normalize(mvToWorld * nonPerturbedNormal);
vec3 mvNormal = normalize(mvToWorld * normal);
${
  receivesShadow
    ? "float mvSun = mvSunVisible(mvWorld, mvSurface);\nvec2 mvSkyLight = mvSky(mvWorld, mvSurface, mvNormal);"
    : "float mvSun = 1.0;\nvec2 mvSkyLight = vec2(0.5 + 0.5 * mvNormal.y, 1.0);"
}
${LIGHTS}
#if defined( RE_IndirectDiffuse )
  irradiance += uMvSkyColor * mvSkyLight.x;
#endif`
    )
    .replace(
      "#include <lights_fragment_maps>",
      `#include <lights_fragment_maps>
#if defined( RE_IndirectDiffuse ) && defined( USE_ENVMAP )
  iblIrradiance *= uMvEnvDiffuse * mvSkyLight.y;
#endif
#if defined( RE_IndirectSpecular ) && defined( USE_ENVMAP )
  radiance *= mix( 1.0, mvSkyLight.y, 0.8 );
#endif`
    );
}

export function installMegaViewShader(material: THREE.Material) {
  if (material.userData.mvShaderInstalled) return;
  material.userData.mvShaderInstalled = true;

  material.onBeforeCompile = (shader) => {
    const state = getMegaViewShaderState(material);

    if ((material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
      // No X-Ray a luz atravessa o modelo.
      installLighting(shader, !state.xray);
    }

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
      gl_FragColor.a = max(gl_FragColor.a, edgeFactor * 0.85);
    }
  }`
        );
    }

    // 4. X-Ray: o mesmo material, translúcido; as bordas ficam mais opacas para a forma continuar legível.
    if (state.xray) {
      Object.assign(shader.uniforms, state.xray);
      const lit = (material as THREE.MeshStandardMaterial).isMeshStandardMaterial;
      shader.fragmentShader = shader.fragmentShader
        .replace("void main() {", "uniform float uXrayOpacity;\nuniform float uFresnelEdge;\nvoid main() {")
        .replace(
          "#include <dithering_fragment>",
          `#include <dithering_fragment>
  float mvRim = ${lit ? "pow(1.0 - abs(dot(normalize(vViewPosition), nonPerturbedNormal)), 3.0) * uFresnelEdge" : "0.0"};
  gl_FragColor.a *= mix(uXrayOpacity, 1.0, mvRim * 0.6);`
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
      s.xray ? "xr" : "-",
    ].join("|");
  };
}
