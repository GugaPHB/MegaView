import * as THREE from "three";
import type { WireUniforms } from "./shaderHooks";

const XRAY_VERT = `
attribute vec3 aBary;
varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vMvBary;

#include <common>
#include <skinning_pars_vertex>

void main() {
  vMvBary = aBary;
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
  vViewPos = -mvPosition.xyz;
  vNormalView = normalize(normalMatrix * objectNormal);
}
`;

const XRAY_FRAG = `
uniform float uXrayOpacity;
uniform float uFresnelEdge;
uniform float uWire;
uniform float uWireOnly;
uniform float uWireThickness;
uniform vec3 uWireColor;

varying vec3 vNormalView;
varying vec3 vViewPos;
varying vec3 vMvBary;

void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewPos);
  float ndv = abs(dot(N, V));
  float fresnel = pow(clamp(1.0 - ndv, 0.0, 1.0), mix(0.9, 3.8, uFresnelEdge));

  vec3 baseCol = mix(vec3(0.06, 0.24, 0.34), vec3(0.36, 0.90, 1.0), fresnel);
  float alpha = clamp(uXrayOpacity * (0.28 + fresnel * 1.45), 0.06, 0.95);

  if (uWire > 0.5 || uWireOnly > 0.5) {
    float barySum = vMvBary.x + vMvBary.y + vMvBary.z;
    float edgeFactor = 0.0;
    if (barySum > 0.01) {
      vec3 d = fwidth(vMvBary);
      vec3 a3 = smoothstep(vec3(0.0), max(d * max(uWireThickness, 0.45), vec3(1e-5)), vMvBary);
      edgeFactor = 1.0 - min(min(a3.x, a3.y), a3.z);
    }
    if (uWireOnly > 0.5) {
      if (edgeFactor < 0.08) discard;
      gl_FragColor = vec4(uWireColor, edgeFactor * 0.95);
      return;
    }
    baseCol = mix(baseCol, uWireColor, edgeFactor * 0.85);
    alpha = max(alpha, edgeFactor * 0.82);
  }

  gl_FragColor = vec4(baseCol, alpha);
}
`;

export interface XrayUniformBundle {
  uXrayOpacity: { value: number };
  uFresnelEdge: { value: number };
  wireUniforms: WireUniforms;
}

export function createXrayMaterial(
  bundle: XrayUniformBundle,
  side: THREE.Side = THREE.DoubleSide
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: XRAY_VERT,
    fragmentShader: XRAY_FRAG,
    transparent: true,
    depthWrite: false,
    side,
    uniforms: {
      uXrayOpacity: bundle.uXrayOpacity,
      uFresnelEdge: bundle.uFresnelEdge,
      uWire: bundle.wireUniforms.uWire,
      uWireOnly: bundle.wireUniforms.uWireOnly,
      uWireThickness: bundle.wireUniforms.uWireThickness,
      uWireColor: bundle.wireUniforms.uWireColor,
    },
  });
}
