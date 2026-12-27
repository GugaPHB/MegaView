import * as THREE from "three";

/**
 * Khronos Neutral: mantém matiz e saturação da textura. Com exposição negativa, a curva sai de cena e o
 * material escreve a luz pura multiplicada por esse valor; o StillRefiner usa isso para somar amostras.
 */
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(
  /vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/,
  `vec3 CustomToneMapping( vec3 color ) {
	return toneMappingExposure < 0.0 ? color * -toneMappingExposure : NeutralToneMapping( color );
}`
);

export function applyViewerToneMapping(renderer: THREE.WebGLRenderer) {
  renderer.toneMapping = THREE.CustomToneMapping;
  renderer.toneMappingExposure = 1;
}
