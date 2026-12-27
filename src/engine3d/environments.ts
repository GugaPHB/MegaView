import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { LightingPresetId } from "../types/megaview";

const VERTEX = `varying vec3 vDir; varying vec2 vPos;
void main() { vDir = position; vPos = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

type Vec3 = [number, number, number];

/** Cúpula em degradê: céu, horizonte e chão. */
function addDome(scene: THREE.Scene, sky: THREE.Color, horizon: THREE.Color, ground: THREE.Color) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: { sky: { value: sky }, horizon: { value: horizon }, ground: { value: ground } },
    vertexShader: VERTEX,
    fragmentShader: `varying vec3 vDir; uniform vec3 sky, horizon, ground;
void main() {
  float y = normalize(vDir).y;
  vec3 c = y > 0.0 ? mix(horizon, sky, smoothstep(0.0, 0.8, y)) : mix(horizon, ground, smoothstep(0.0, 0.35, -y));
  gl_FragColor = vec4(c, 1.0);
}`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 48, 32), material));
}

/** Caixa de luz com bordas suaves: é o que aparece como brilho nos metais. */
function addSoftbox(scene: THREE.Scene, color: THREE.Color, position: Vec3, width: number, height: number) {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { color: { value: color } },
    vertexShader: VERTEX,
    fragmentShader: `varying vec2 vPos; uniform vec3 color;
void main() {
  vec2 e = smoothstep(0.0, 0.18, vPos) * smoothstep(0.0, 0.18, 1.0 - vPos);
  gl_FragColor = vec4(color, e.x * e.y);
}`,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  mesh.position.set(...position);
  mesh.lookAt(0, 0, 0);
  scene.add(mesh);
}

const grey = (v: number) => new THREE.Color(v, v, v);
const tint = (hex: number, v: number) => new THREE.Color(hex).multiplyScalar(v);

export function createEnvironmentScene(preset: LightingPresetId): THREE.Scene {
  if (preset === "studio") return new RoomEnvironment();

  const scene = new THREE.Scene();
  if (preset === "neutral") {
    // Cinza puro: a luz não tinge a textura. Fundo escuro e caixas fortes dão contraste aos metais.
    addDome(scene, grey(0.55), grey(0.32), grey(0.12));
    addSoftbox(scene, grey(6), [6, 7, 8], 8, 6);
    addSoftbox(scene, grey(4), [-10, 3, 4], 4, 9);
    addSoftbox(scene, grey(4), [-3, 5, -10], 9, 4);
    addSoftbox(scene, grey(3), [11, 2, -3], 3, 8);
  } else if (preset === "outdoor") {
    addDome(scene, tint(0x9bc4f2, 1.6), tint(0xdbe7f2, 1.1), tint(0x4f5646, 0.7));
    addSoftbox(scene, tint(0xfff1d6, 6), [6, 9, 5], 6, 6);
  } else {
    addDome(scene, grey(0.02), tint(0x090b10, 1), grey(0.005));
    addSoftbox(scene, tint(0x7dd3fc, 5), [-8, 4, -7], 5, 10);
    addSoftbox(scene, tint(0xfde68a, 4), [8, 5, -5], 4, 9);
    addSoftbox(scene, tint(0x64748b, 1.2), [0, 8, 6], 12, 6);
  }
  return scene;
}
