import * as THREE from "three";
import type { LightingPresetId } from "../types/megaview";
import { createEnvironmentScene } from "./environments";
import { releaseSubtree } from "./release";
import { lightUniforms } from "./shaderHooks";
import { ShadowAtlas } from "./shadowAtlas";
import { MODEL_LAYER, SHADOW_GLSL, shadowUniforms } from "./shadowShader";

interface PresetLook {
  /** Multiplica o ambiente (reflexos e parte da luz difusa). */
  env: number;
  /** Luz difusa do céu, sombreada direção por direção (ShadowAtlas). */
  sky: number;
  skyColor: number;
  groundColor: number;
  sunColor: number;
}

const LOOKS: Record<LightingPresetId, PresetLook> = {
  neutral: { env: 1.3, sky: 4.4, skyColor: 0xffffff, groundColor: 0x6a6a6a, sunColor: 0xfffaf2 },
  studio: { env: 0.75, sky: 3.3, skyColor: 0xfff8f0, groundColor: 0x6a6660, sunColor: 0xfffaf2 },
  outdoor: { env: 1.1, sky: 4.6, skyColor: 0xc4dcf7, groundColor: 0x565c4e, sunColor: 0xfff1d6 },
  dark_rim: { env: 1.2, sky: 0.8, skyColor: 0x7cc7ee, groundColor: 0x0b0d12, sunColor: 0xbbe6ff },
};

const SUN_DISTANCE = 7;
/** Fração da luz difusa que continua vindo do mapa de ambiente; o resto vem do céu. */
const ENV_DIFFUSE = 0.25;

/** Chão invisível que só mostra a sombra. */
function makeShadowFloor(): THREE.Mesh {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: shadowUniforms,
    vertexShader: `varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`,
    fragmentShader: `varying vec3 vWorld;
${SHADOW_GLSL}
void main() {
  vec3 up = vec3(0.0, 1.0, 0.0);
  float light = mvSunVisible(vWorld, up) * 0.6 + min(mvSky(vWorld, up, up).x, 1.0) * 0.4;
  gl_FragColor = vec4(0.0, 0.0, 0.0, 0.6 * (1.0 - light));
}`,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 16), material);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.001;
  return floor;
}

export class LightingRig {
  private scene: THREE.Scene;
  private pmrem: THREE.PMREMGenerator;
  private envCache = new Map<LightingPresetId, THREE.Texture>();
  private look = LOOKS.neutral;
  private sunDirection = new THREE.Vector3();
  private shadows: ShadowAtlas;

  public sunLight = new THREE.DirectionalLight();
  /** Só a luz refletida pelo chão; a do céu é calculada no material, com sombra. */
  private groundLight = new THREE.HemisphereLight(0x000000);
  public shadowFloor = makeShadowFloor();

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.shadows = new ShadowAtlas(renderer, scene);
    lightUniforms.uMvEnvDiffuse.value = ENV_DIFFUSE;
    this.sunLight.layers.enable(MODEL_LAYER);
    this.groundLight.layers.enable(MODEL_LAYER);
    scene.add(this.sunLight, this.groundLight, this.shadowFloor);
  }

  public applyPreset(preset: LightingPresetId) {
    let envTex = this.envCache.get(preset);
    if (!envTex) {
      const envScene = createEnvironmentScene(preset);
      envTex = this.pmrem.fromScene(envScene, preset === "studio" ? 0.035 : 0.01).texture;
      this.envCache.set(preset, envTex);
      releaseSubtree(envScene);
    }
    this.scene.environment = envTex;

    this.look = LOOKS[preset];
    this.sunLight.color.setHex(this.look.sunColor);
    this.groundLight.groundColor.setHex(this.look.groundColor);
  }

  public updateSun(azimuthDeg: number, elevationDeg: number, intensity: number) {
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const el = THREE.MathUtils.degToRad(Math.max(2, Math.min(89, elevationDeg)));
    const direction = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.sunLight.intensity = intensity;
    if (direction.equals(this.sunDirection)) return;
    this.sunDirection.copy(direction);
    this.sunLight.position.copy(direction).multiplyScalar(SUN_DISTANCE);
    this.shadows.setSun(direction);
  }

  public updateEnvironment(envIntensity: number, envRotationDeg: number) {
    this.scene.environmentIntensity = envIntensity * this.look.env;
    this.scene.environmentRotation.y = THREE.MathUtils.degToRad(envRotationDeg);
    const sky = envIntensity * this.look.sky;
    lightUniforms.uMvSkyColor.value.setHex(this.look.skyColor).multiplyScalar(sky);
    this.groundLight.intensity = sky;
  }

  /** Região das sombras: justa no modelo. */
  public fitShadows(center: THREE.Vector3, radius: number) {
    this.shadows.fit(center, radius);
  }

  public setShadows(enabled: boolean) {
    if (enabled && !shadowUniforms.uMvShadowOn.value) this.shadows.invalidate();
    shadowUniforms.uMvShadowOn.value = enabled;
    this.shadowFloor.visible = enabled;
  }

  /** O modelo mudou (pose, visibilidade, recorte): as sombras serão refeitas no próximo desenho. */
  public invalidateShadows() {
    this.shadows.invalidate();
  }

  public updateShadows(animating: boolean) {
    this.shadows.update(animating);
  }

  public protectedTextures(): Set<THREE.Texture> {
    return new Set(this.envCache.values());
  }

  public dispose() {
    for (const tex of this.envCache.values()) tex.dispose();
    this.envCache.clear();
    this.pmrem.dispose();
    this.shadows.dispose();
    this.shadowFloor.geometry.dispose();
    (this.shadowFloor.material as THREE.Material).dispose();
  }
}
