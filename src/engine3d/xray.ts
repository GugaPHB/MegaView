import * as THREE from "three";
import { getMegaViewShaderState, installMegaViewShader, type XrayUniforms } from "./shaderHooks";

/** Modelo e luzes também ficam nesta camada, para redesenhar só o modelo. */
export const MODEL_LAYER = 1;
/** Quanto do interior aparece em relação à superfície da frente. */
const INNER_SHARE = 0.45;

/** Cópia do material PBR sem duplicar texturas nem o estado de empacotamento. */
export function clonePbrMaterial(source: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  // Material.clone() serializa userData, e ali há texturas: sai antes e volta depois.
  const { userData } = source;
  source.userData = {};
  const copy = source.clone();
  source.userData = userData;
  getMegaViewShaderState(copy).swizzle = getMegaViewShaderState(source).swizzle;
  installMegaViewShader(copy);
  return copy;
}

/** Deixa um material translúcido sem perder textura, luz e relevo. Modifica o material recebido. */
export function makeTranslucent(material: THREE.Material, uniforms: XrayUniforms): THREE.Material {
  getMegaViewShaderState(material).xray = uniforms;
  installMegaViewShader(material);
  material.transparent = true;
  material.depthWrite = false;
  material.side = THREE.DoubleSide;
  material.forceSinglePass = true;
  material.needsUpdate = true;
  return material;
}

/**
 * Interior primeiro, fraco; depois só a superfície mais próxima, limpa. Sem essa separação, os triângulos
 * de dentro cobririam os da frente fora de ordem.
 */
export function renderTranslucent(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  materials: THREE.Material[],
  uniforms: XrayUniforms
) {
  const opacity = uniforms.uXrayOpacity.value;
  const layers = camera.layers.mask;
  const autoClear = renderer.autoClear;
  const setWrites = (color: boolean, depth: boolean) => {
    for (const m of materials) {
      m.colorWrite = color;
      m.depthWrite = depth;
    }
  };

  uniforms.uXrayOpacity.value = opacity * INNER_SHARE;
  renderer.render(scene, camera);

  uniforms.uXrayOpacity.value = opacity;
  renderer.autoClear = false;
  // Com cor de fundo o three limpa a tela mesmo com autoClear desligado.
  const { background } = scene;
  scene.background = null;
  camera.layers.set(MODEL_LAYER);
  setWrites(false, true);
  renderer.render(scene, camera);
  setWrites(true, false);
  renderer.render(scene, camera);

  scene.background = background;
  camera.layers.mask = layers;
  renderer.autoClear = autoClear;
}
