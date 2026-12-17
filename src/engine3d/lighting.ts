import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { LightingPresetId } from "../types/megaview";

function createProceduralEnvScene(preset: LightingPresetId): THREE.Scene {
  if (preset === "studio") {
    return new RoomEnvironment();
  }

  const envScene = new THREE.Scene();
  const makePanel = (
    color: number,
    intensity: number,
    pos: [number, number, number],
    scale: [number, number, number]
  ) => {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.scale.set(...scale);
    m.lookAt(0, 0, 0);
    envScene.add(m);
  };

  if (preset === "neutral") {
    envScene.background = new THREE.Color(0x5b6472);
    makePanel(0xffffff, 2.2, [0, 8, 0], [16, 16, 1]);
    makePanel(0xdce6f5, 1.4, [8, 3, 6], [10, 8, 1]);
    makePanel(0xc8d4e8, 1.2, [-8, 3, -6], [10, 8, 1]);
    makePanel(0x2a2f3a, 0.8, [0, -6, 0], [18, 18, 1]);
  } else if (preset === "outdoor") {
    envScene.background = new THREE.Color(0x749cc9);
    makePanel(0xfff1d6, 4.5, [6, 9, 5], [7, 7, 1]);
    makePanel(0x9bc4f2, 2.0, [0, 10, 0], [22, 22, 1]);
    makePanel(0x4f5646, 0.9, [0, -6, 0], [24, 24, 1]);
  } else {
    // dark_rim
    envScene.background = new THREE.Color(0x090b10);
    makePanel(0x7dd3fc, 4.2, [-8, 4, -7], [5, 10, 1]);
    makePanel(0xfde68a, 3.4, [8, 5, -5], [4, 9, 1]);
    makePanel(0x334155, 1.0, [0, 8, 6], [12, 6, 1]);
  }

  return envScene;
}

export class LightingRig {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private pmrem: THREE.PMREMGenerator;
  private envCache = new Map<LightingPresetId, THREE.Texture>();

  public sunLight: THREE.DirectionalLight;
  public fillLight: THREE.DirectionalLight;
  public hemiLight: THREE.HemisphereLight;
  public shadowFloor: THREE.Mesh;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    this.renderer = renderer;
    this.scene = scene;
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.pmrem.compileEquirectangularShader();

    this.sunLight = new THREE.DirectionalLight(0xfff7ed, 1.8);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 0.2;
    this.sunLight.shadow.camera.far = 25;
    this.sunLight.shadow.camera.left = -3.2;
    this.sunLight.shadow.camera.right = 3.2;
    this.sunLight.shadow.camera.top = 3.2;
    this.sunLight.shadow.camera.bottom = -3.2;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;

    this.fillLight = new THREE.DirectionalLight(0xbfd8ff, 0.45);
    this.fillLight.position.set(-4, 2.5, -3);

    this.hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x1e222b, 0.35);

    const floorGeo = new THREE.PlaneGeometry(16, 16);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.38 });
    this.shadowFloor = new THREE.Mesh(floorGeo, floorMat);
    this.shadowFloor.rotation.x = -Math.PI / 2;
    this.shadowFloor.position.y = 0.001;
    this.shadowFloor.receiveShadow = true;

    scene.add(this.sunLight);
    scene.add(this.fillLight);
    scene.add(this.hemiLight);
    scene.add(this.shadowFloor);
  }

  public applyPreset(preset: LightingPresetId) {
    let envTex = this.envCache.get(preset);
    if (!envTex) {
      const envScene = createProceduralEnvScene(preset);
      const rt = this.pmrem.fromScene(envScene, 0.035);
      envTex = rt.texture;
      this.envCache.set(preset, envTex);

      // Clean up temporary geometry/materials inside procedural scene
      envScene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
        else m.material?.dispose?.();
      });
    }
    this.scene.environment = envTex;

    if (preset === "outdoor") {
      this.sunLight.color.setHex(0xfff1d6);
      this.hemiLight.color.setHex(0x9bc4f2);
      this.hemiLight.groundColor.setHex(0x2a2f26);
    } else if (preset === "dark_rim") {
      this.sunLight.color.setHex(0xbbe6ff);
      this.hemiLight.color.setHex(0x38bdf8);
      this.hemiLight.groundColor.setHex(0x0b0d12);
    } else {
      this.sunLight.color.setHex(0xfffaf2);
      this.hemiLight.color.setHex(0xdbeafe);
      this.hemiLight.groundColor.setHex(0x181b22);
    }
  }

  public updateSun(azimuthDeg: number, elevationDeg: number, intensity: number) {
    const az = THREE.MathUtils.degToRad(azimuthDeg);
    const el = THREE.MathUtils.degToRad(Math.max(2, Math.min(89, elevationDeg)));
    const dist = 7;
    const x = dist * Math.cos(el) * Math.sin(az);
    const y = dist * Math.sin(el);
    const z = dist * Math.cos(el) * Math.cos(az);
    this.sunLight.position.set(x, y, z);
    this.sunLight.intensity = intensity;
  }

  public updateEnvironment(envIntensity: number, envRotationDeg: number) {
    this.scene.environmentIntensity = envIntensity;
    if (this.scene.environmentRotation) {
      this.scene.environmentRotation.y = THREE.MathUtils.degToRad(envRotationDeg);
    }
  }

  public setShadows(enabled: boolean) {
    this.renderer.shadowMap.enabled = enabled;
    this.sunLight.castShadow = enabled;
    this.shadowFloor.visible = enabled;
  }

  public protectedTextures(): Set<THREE.Texture> {
    return new Set(this.envCache.values());
  }

  public dispose() {
    for (const tex of this.envCache.values()) {
      tex.dispose();
    }
    this.envCache.clear();
    this.pmrem.dispose();
    this.shadowFloor.geometry.dispose();
    (this.shadowFloor.material as THREE.Material).dispose();
  }
}
