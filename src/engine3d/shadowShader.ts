import * as THREE from "three";

/** Camada só com o modelo: usada pelas sombras e pelo X-Ray. */
export const MODEL_LAYER = 1;
export const SUN_TILES = 16;
export const SKY_TILES = 48;
/** Sol em 4x4 de 1024; céu em 16x3 de 256, de propósito menor: suaviza a oclusão. */
export const ATLAS_WIDTH = 4096;
export const ATLAS_HEIGHT = 4864;
export const SHADOW_TILES = SUN_TILES + SKY_TILES;

const vectors = () => Array.from({ length: SHADOW_TILES }, () => new THREE.Vector3());

/** Compartilhado por todos os materiais que recebem luz; quem escreve é ShadowAtlas e LightingRig. */
export const shadowUniforms = {
  uMvShadowAtlas: { value: null as THREE.DepthTexture | null },
  uMvShadowOn: { value: true },
  uMvShadowCenter: { value: new THREE.Vector3() },
  uMvShadowRadius: { value: 1 },
  uMvTileRight: { value: vectors() },
  uMvTileUp: { value: vectors() },
};

/** mvTile(): 1 = iluminado, 0 = na sombra. `p` é a posição relativa ao centro, em raios do modelo. */
export const SHADOW_GLSL = `
uniform sampler2DShadow uMvShadowAtlas;
uniform bool uMvShadowOn;
uniform vec3 uMvShadowCenter;
uniform float uMvShadowRadius;
uniform vec3 uMvTileRight[${SHADOW_TILES}];
uniform vec3 uMvTileUp[${SHADOW_TILES}];
vec3 mvTileDirection(int i) { return cross(uMvTileRight[i], uMvTileUp[i]); }
float mvTile(int i, vec3 p, float bias) {
  vec2 q = vec2(dot(p, uMvTileRight[i]), dot(p, uMvTileUp[i]));
  if (max(abs(q.x), abs(q.y)) > 0.995) return 1.0;
  q = q * 0.5 + 0.5;
  int s = i - ${SUN_TILES};
  vec2 uv = i < ${SUN_TILES}
    ? (vec2(i % 4, i / 4) + q) * 1024.0
    : vec2(0.0, 4096.0) + (vec2(s % 16, s / 16) + q) * 256.0;
  uv /= vec2(${ATLAS_WIDTH}.0, ${ATLAS_HEIGHT}.0);
  return textureLod(uMvShadowAtlas, vec3(uv, min(0.5 - 0.5 * dot(p, mvTileDirection(i)) - bias, 1.0)), 0.0);
}
float mvSunVisible(vec3 world, vec3 normal) {
  if (!uMvShadowOn) return 1.0;
  if (dot(normal, mvTileDirection(0)) < -0.05) return 0.0;
  vec3 p = (world - uMvShadowCenter) / uMvShadowRadius + normal * 0.003;
  float sum = 0.0;
  for (int i = 0; i < ${SUN_TILES}; i++) sum += mvTile(i, p, 0.001);
  return sum / ${SUN_TILES}.0;
}
/** x: luz difusa do céu que chega (1 = virado para cima, sem bloqueio); y: fração do céu visível. */
vec2 mvSky(vec3 world, vec3 surface, vec3 normal) {
  if (!uMvShadowOn) return vec2(0.5 + 0.5 * normal.y, 1.0);
  vec3 p = (world - uMvShadowCenter) / uMvShadowRadius + surface * 0.012;
  float light = 0.0, open = 0.0, count = 0.0;
  for (int i = ${SUN_TILES}; i < ${SHADOW_TILES}; i++) {
    vec3 d = mvTileDirection(i);
    float facing = dot(surface, d);
    if (facing <= 0.0) continue;
    float visible = mvTile(i, p, 0.004);
    light += visible * max(dot(normal, d), 0.0);
    open += visible;
    count += 1.0;
  }
  return vec2(light * ${(2 / SKY_TILES).toFixed(5)}, count > 0.0 ? open / count : 1.0);
}
`;
