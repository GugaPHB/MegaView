import * as THREE from "three";
import type { LightingPresetId } from "../types/megaview";
import { createEnvironmentScene } from "./environments";
import { releaseSubtree } from "./release";
import { lightUniforms } from "./shaderHooks";
import { MODEL_LAYER } from "./xray";

interface PresetLook {
  /** Multiplica o ambiente (reflexos e parte da luz difusa). */
  env: number;
  /** Luz difusa do céu, a parte que o refinamento parado sombreia de verdade. */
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
/** Raio aparente do sol, em radianos: define a maciez da borda da sombra. */
const SUN_SOFTNESS = 0.035;
/** Fração da luz difusa que continua vindo do mapa de ambiente; o resto vem do céu. */
const ENV_DIFFUSE = 0.25;

function makeShadowLight(mapSize: number): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight(0xffffff, 0);
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.camera.near = 0.2;
  light.shadow.camera.far = 25;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.015;
  return light;
}

export class LightingRig {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private pmrem: THREE.PMREMGenerator;
  private envCache = new Map<LightingPresetId, THREE.Texture>();
  private look = LOOKS.neutral;
  private sunDirection = new THREE.Vector3(0, 1, 0);
  private skyIntensity = 0;

  public sunLight = makeShadowLight(2048);
  /** Só acende durante o refinamento: uma direção do céu por amostra. Vem depois do sol (ver shaderHooks). */
  private skyLight = makeShadowLight(1024);
  private hemiLight = new THREE.HemisphereLight();
  public shadowFloor: THREE.Mesh;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    lightUniforms.uMvEnvDiffuse.value = ENV_DIFFUSE;

    this.skyLight.shadow.intensity = 0;
    this.skyLight.shadow.autoUpdate = false;
    this.fitShadows(new THREE.Vector3(), 3.2);

    this.shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 16),
      new THREE.ShadowMaterial({ opacity: 0.38 })
    );
    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.position.y = 0.001;
    this.shadowFloor.receiveShadow = true;

    for (const light of [this.sunLight, this.skyLight, this.hemiLight]) light.layers.enable(MODEL_LAYER);
    scene.add(
      this.sunLight,
      this.sunLight.target,
      this.skyLight,
      this.skyLight.target,
      this.hemiLight,
      this.shadowFloor
    );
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
    this.skyLight.color.setHex(this.look.skyColor);
    this.hemiLight.color.setHex(this.look.skyColor);
    this.hemiLight.groundColor.setHex(this.look.groundColor);
  }

  public updateSun(azimuthDeg: number, elevationDeg: number, intensity: number) {
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const el = THREE.MathUtils.degToRad(Math.max(2, Math.min(89, elevationDeg)));
    this.sunDirection.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
    this.aim(this.sunLight, this.sunDirection);
    this.sunLight.intensity = intensity;
  }

  public updateEnvironment(envIntensity: number, envRotationDeg: number) {
    this.scene.environmentIntensity = envIntensity * this.look.env;
    this.scene.environmentRotation.y = THREE.MathUtils.degToRad(envRotationDeg);
    this.skyIntensity = envIntensity * this.look.sky;
    this.hemiLight.intensity = this.skyIntensity;
  }

  /** Ajusta as sombras ao tamanho do modelo: mais pontos do mapa em cima dele, borda mais nítida. */
  public fitShadows(center: THREE.Vector3, radius: number) {
    for (const light of [this.sunLight, this.skyLight]) {
      light.target.position.copy(center);
      const cam = light.shadow.camera;
      cam.left = cam.bottom = -radius;
      cam.right = cam.top = radius;
      cam.updateProjectionMatrix();
    }
    this.aim(this.sunLight, this.sunDirection);
  }

  public setShadows(enabled: boolean) {
    this.renderer.shadowMap.enabled = enabled;
    this.sunLight.castShadow = enabled;
    this.skyLight.castShadow = enabled;
    this.shadowFloor.visible = enabled;
  }

  /** Uma amostra do refinamento: troca a luz uniforme do céu por uma direção com sombra e move o sol dentro do disco. */
  public beginSample(sky: THREE.Vector3, sunU: number, sunV: number, litBySky: boolean) {
    this.aim(this.skyLight, sky);
    if (litBySky) {
      // A média de N·L no hemisfério é 1/2: o dobro mantém o mesmo brilho da luz uniforme.
      this.skyLight.intensity = this.skyIntensity * 2;
      this.hemiLight.color.setHex(0x000000);
    }
    this.skyLight.shadow.intensity = 1;
    this.skyLight.shadow.needsUpdate = true;

    const r = Math.sqrt(sunU) * SUN_SOFTNESS;
    const a = sunV * Math.PI * 2;
    const side = new THREE.Vector3(this.sunDirection.z, 0, -this.sunDirection.x).normalize();
    const up = new THREE.Vector3().crossVectors(this.sunDirection, side);
    const dir = this.sunDirection
      .clone()
      .addScaledVector(side, Math.cos(a) * r)
      .addScaledVector(up, Math.sin(a) * r)
      .normalize();
    this.aim(this.sunLight, dir);
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Volta à luz usada enquanto a câmera se move. */
  public endSamples() {
    this.skyLight.intensity = 0;
    this.skyLight.shadow.intensity = 0;
    this.skyLight.shadow.needsUpdate = false;
    this.hemiLight.color.setHex(this.look.skyColor);
    this.aim(this.sunLight, this.sunDirection);
    this.renderer.shadowMap.needsUpdate = true;
  }

  private aim(light: THREE.DirectionalLight, direction: THREE.Vector3) {
    light.position.copy(light.target.position).addScaledVector(direction, SUN_DISTANCE);
  }

  public protectedTextures(): Set<THREE.Texture> {
    return new Set(this.envCache.values());
  }

  public dispose() {
    for (const tex of this.envCache.values()) tex.dispose();
    this.envCache.clear();
    this.pmrem.dispose();
    this.sunLight.dispose();
    this.skyLight.dispose();
    this.shadowFloor.geometry.dispose();
    (this.shadowFloor.material as THREE.Material).dispose();
  }
}
