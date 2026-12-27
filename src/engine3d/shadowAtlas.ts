import * as THREE from "three";
import { getMegaViewShaderState } from "./shaderHooks";
import { ATLAS_HEIGHT, ATLAS_WIDTH, MODEL_LAYER, SHADOW_TILES, SKY_TILES, SUN_TILES, shadowUniforms } from "./shadowShader";

/** Raio aparente do sol, em radianos: define a maciez da borda da sombra. */
const SUN_SOFTNESS = 0.022;
/** Com animação tocando, o céu é atualizado aos poucos. */
const SKY_PER_ANIMATED_FRAME = 16;

/** Espiral que espalha pontos por igual num disco ou hemisfério. */
const GOLDEN_ANGLE = 2.399963229728653;

/**
 * Sombras do sol (disco de 16 pontos) e do céu (48 direções) num único mapa de profundidade.
 * Só é refeito quando o modelo ou o sol mudam: girar a câmera usa sempre as mesmas sombras.
 */
export class ShadowAtlas {
  private target: THREE.WebGLRenderTarget;
  private camera = new THREE.OrthographicCamera();
  private depthMaterials = new Map<string, THREE.Material>();
  private directions = Array.from({ length: SHADOW_TILES }, () => new THREE.Vector3(0, 1, 0));
  private pendingSun = true;
  private pendingSky = true;
  private nextSky = 0;

  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene) {
    const depth = new THREE.DepthTexture(ATLAS_WIDTH, ATLAS_HEIGHT, THREE.UnsignedShortType);
    depth.compareFunction = THREE.LessEqualCompare;
    depth.minFilter = depth.magFilter = THREE.LinearFilter;
    this.target = new THREE.WebGLRenderTarget(ATLAS_WIDTH, ATLAS_HEIGHT, {
      format: THREE.RedFormat,
      depthTexture: depth,
    });
    this.target.scissorTest = true;
    this.camera.layers.set(MODEL_LAYER);
    shadowUniforms.uMvShadowAtlas.value = depth;

    for (let i = 0; i < SKY_TILES; i++) {
      const y = (i + 0.5) / SKY_TILES;
      const a = i * GOLDEN_ANGLE;
      const r = Math.sqrt(1 - y * y);
      this.setDirection(SUN_TILES + i, new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
    }
  }

  /** Região coberta: justa no modelo, para a sombra ter o máximo de definição. */
  public fit(center: THREE.Vector3, radius: number) {
    shadowUniforms.uMvShadowCenter.value.copy(center);
    shadowUniforms.uMvShadowRadius.value = radius;
    this.clearMaterials();
    this.invalidate();
  }

  public setSun(direction: THREE.Vector3) {
    const side = new THREE.Vector3(direction.z, 0, -direction.x).normalize();
    const up = new THREE.Vector3().crossVectors(direction, side);
    for (let i = 0; i < SUN_TILES; i++) {
      const r = Math.sqrt((i + 0.5) / SUN_TILES) * SUN_SOFTNESS;
      const a = i * GOLDEN_ANGLE;
      const d = direction.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r);
      this.setDirection(i, d.normalize());
    }
    this.pendingSun = true;
  }

  public invalidate() {
    this.pendingSun = true;
    this.pendingSky = true;
  }

  /** Refaz o que mudou. Chamar antes de desenhar a cena. */
  public update(animating: boolean) {
    if (!shadowUniforms.uMvShadowOn.value || !(this.pendingSun || this.pendingSky)) return;
    const tiles: number[] = [];
    if (this.pendingSun) for (let i = 0; i < SUN_TILES; i++) tiles.push(i);
    if (this.pendingSky) {
      for (let k = 0; k < (animating ? SKY_PER_ANIMATED_FRAME : SKY_TILES); k++) {
        tiles.push(SUN_TILES + ((this.nextSky + k) % SKY_TILES));
      }
      this.nextSky = animating ? (this.nextSky + SKY_PER_ANIMATED_FRAME) % SKY_TILES : 0;
    }
    this.bake(tiles);
    this.pendingSun = this.pendingSky = false;
  }

  private setDirection(tile: number, direction: THREE.Vector3) {
    const pole = Math.abs(direction.y) > 0.99 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const right = shadowUniforms.uMvTileRight.value[tile].crossVectors(pole, direction).normalize();
    shadowUniforms.uMvTileUp.value[tile].crossVectors(direction, right);
    this.directions[tile].copy(direction);
  }

  private bake(tiles: number[]) {
    const { renderer, scene, camera, target } = this;
    const radius = shadowUniforms.uMvShadowRadius.value;
    camera.left = camera.bottom = -radius;
    camera.right = camera.top = radius;
    camera.near = 0;
    camera.far = radius * 2;
    camera.updateProjectionMatrix();

    const originals = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.castShadow || !mesh.layers.test(camera.layers)) return;
      originals.set(mesh, mesh.material);
      mesh.material = Array.isArray(mesh.material)
        ? mesh.material.map((m) => this.depthMaterial(m))
        : this.depthMaterial(mesh.material);
    });

    const previous = renderer.getRenderTarget();
    const { autoClear } = renderer;
    const { background } = scene;
    scene.background = null;
    renderer.autoClear = true;
    for (const tile of tiles) {
      const [x, y, size] = tileRect(tile);
      target.viewport.set(x, y, size, size);
      target.scissor.set(x, y, size, size);
      camera.position.copy(shadowUniforms.uMvShadowCenter.value).addScaledVector(this.directions[tile], radius);
      camera.up.copy(shadowUniforms.uMvTileUp.value[tile]);
      camera.lookAt(shadowUniforms.uMvShadowCenter.value);
      camera.updateMatrixWorld();
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    }
    scene.background = background;
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(previous);
    for (const [mesh, material] of originals) mesh.material = material;
  }

  /** Material que só grava profundidade, respeitando recortes por alpha (folhas, grades). */
  private depthMaterial(source: THREE.Material): THREE.Material {
    const m = source as THREE.MeshStandardMaterial;
    const cutout = getMegaViewShaderState(source).cutout;
    const texture = cutout?.cutoutMap.value ?? (m.alphaTest > 0 ? m.alphaMap || m.map : null) ?? null;
    const usesGreen = cutout ? cutout.channel === "g" : Boolean(m.alphaMap);
    const alphaTest = cutout?.cutoutTest.value ?? m.alphaTest;
    const visible = source.colorWrite;
    const key = [source.side, texture?.uuid, usesGreen, alphaTest, visible].join("|");
    let depth = this.depthMaterials.get(key);
    if (!depth) {
      depth = new THREE.MeshBasicMaterial({
        colorWrite: false,
        visible,
        // Face de trás: evita que a superfície faça sombra nela mesma.
        side: source.side === THREE.FrontSide ? THREE.BackSide : source.side === THREE.BackSide ? THREE.FrontSide : THREE.DoubleSide,
        map: texture && !usesGreen ? texture : null,
        alphaMap: texture && usesGreen ? texture : null,
        alphaTest: texture ? alphaTest : 0,
      });
      this.depthMaterials.set(key, depth);
    }
    return depth;
  }

  private clearMaterials() {
    // As texturas pertencem ao modelo; aqui só os materiais são descartados.
    for (const m of this.depthMaterials.values()) m.dispose();
    this.depthMaterials.clear();
  }

  public dispose() {
    this.clearMaterials();
    this.target.depthTexture?.dispose();
    this.target.dispose();
  }
}

/** Mesma divisão usada por mvTile() no shader: sol em 4x4 de 1024, céu em 16x3 de 256. */
function tileRect(tile: number): [number, number, number] {
  if (tile < SUN_TILES) return [(tile % 4) * 1024, Math.floor(tile / 4) * 1024, 1024];
  const sky = tile - SUN_TILES;
  return [(sky % 16) * 256, 4096 + Math.floor(sky / 16) * 256, 256];
}
