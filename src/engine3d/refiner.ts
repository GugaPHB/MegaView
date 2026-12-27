import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { LightingRig } from "./lighting";

/**
 * Refinamento com a câmera parada: soma várias versões da mesma cena, cada uma com a luz do céu vindo
 * de uma direção (com sombra), o sol um pouco deslocado e a câmera a menos de um pixel. O resultado tem
 * oclusão real, sombra suave e menos serrilhado. Ao terminar, a GPU volta a ficar ociosa.
 *
 * As amostras são desenhadas no próprio canvas (mesmos shaders do modo rápido, sem recompilar) e copiadas.
 * Cada uma sai em duas passadas: luz pura, e só o que não passa pela curva de cor (fundo, grade, unlit).
 * A diferença entre elas (a luz) é somada, e a curva de cor é aplicada uma vez, no fim.
 */
const SAMPLES = 64;
const IDLE_MS = 120;
const MAX_PER_FRAME = 6;
/** Escala da luz pura para caber nos 8 bits do canvas: guarda até 4,5x o branco. */
const LIGHT_SCALE = 0.22;
/** Deslocamento da câmera em pixels; abaixo de 1 para não amaciar a textura. */
const JITTER = 0.7;

const VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function halton(index: number, base: number): number {
  let f = 1;
  let r = 0;
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    f /= base;
    r += f * (i % base);
  }
  return r;
}

export class StillRefiner {
  private frame: THREE.FramebufferTexture | null = null;
  private flatFrame: THREE.FramebufferTexture | null = null;
  private base: THREE.FramebufferTexture | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private flatSum: THREE.WebGLRenderTarget | null = null;
  private count = 0;
  private lastLive = 0;
  private lastStep = 0;
  private perFrame = 2;
  private size = new THREE.Vector2();
  private skyDir = new THREE.Vector3();

  private addQuad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { tFrame: { value: null }, tFlatFrame: { value: null }, uLight: { value: 1 }, uWeight: { value: 1 } },
      vertexShader: VERTEX,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tFrame; uniform sampler2D tFlatFrame; uniform float uLight; uniform float uWeight;
void main() {
  // O canvas mistura transparências em sRGB, então a separação também é feita em sRGB.
  vec3 flatColor = texture2D(tFlatFrame, vUv).rgb;
  vec3 light = max(texture2D(tFrame, vUv).rgb - flatColor, 0.0);
  gl_FragColor = vec4(uLight > 0.5 ? sRGBTransferEOTF(vec4(light, 1.0)).rgb : flatColor, uWeight);
}`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  );
  private showQuad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: {
        tBase: { value: null },
        tSum: { value: null },
        tFlat: { value: null },
        uMix: { value: 0 },
        toneMappingExposure: { value: 1 },
      },
      vertexShader: VERTEX,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tBase; uniform sampler2D tSum; uniform sampler2D tFlat; uniform float uMix;
#include <tonemapping_pars_fragment>
void main() {
  vec3 light = texture2D(tSum, vUv).rgb / ${LIGHT_SCALE.toFixed(3)};
  vec3 refined = sRGBTransferOETF(vec4(NeutralToneMapping(light), 1.0)).rgb + texture2D(tFlat, vUv).rgb;
  // Ruído de menos de 1 nível: evita faixas nos degradês escuros.
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  gl_FragColor = vec4(mix(texture2D(tBase, vUv).rgb, refined + n / 255.0, uMix), 1.0);
}`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  );

  constructor(
    private renderer: THREE.WebGLRenderer,
    private camera: THREE.PerspectiveCamera,
    private lighting: LightingRig,
    private drawScene: () => void,
    /** No X-Ray a luz atravessa o modelo: basta somar imagens prontas, sem separar a luz. */
    private isTranslucent: () => boolean
  ) {}

  /** A cena mudou e acabou de ser desenhada do jeito rápido. */
  public reset(now: number) {
    this.count = 0;
    this.lastLive = now;
  }

  /** Avança um pouco; chamar a cada quadro em que nada mudou. */
  public step(now: number) {
    if (this.count >= SAMPLES || now - this.lastLive < IDLE_MS) return;
    if (this.count === 0) this.start();
    else this.adapt(now - this.lastStep);
    this.lastStep = now;

    const end = Math.min(SAMPLES, this.count + this.perFrame);
    while (this.count < end) this.addSample(this.count++);
    this.camera.clearViewOffset();
    this.lighting.endSamples();
    this.show();
  }

  /** Placa lenta ou modelo pesado: menos amostras por quadro, para a tela não prender. */
  private adapt(elapsed: number) {
    if (elapsed > 28) this.perFrame = Math.max(1, this.perFrame >> 1);
    else if (elapsed < 20) this.perFrame = Math.min(MAX_PER_FRAME, this.perFrame + 1);
  }

  private start() {
    const { x, y } = this.renderer.getDrawingBufferSize(this.size);
    if (!this.sum || this.sum.width !== x || this.sum.height !== y) {
      this.releaseTargets();
      const options = { type: THREE.HalfFloatType, depthBuffer: false };
      this.sum = new THREE.WebGLRenderTarget(x, y, options);
      this.flatSum = new THREE.WebGLRenderTarget(x, y, options);
      this.frame = new THREE.FramebufferTexture(x, y);
      this.flatFrame = new THREE.FramebufferTexture(x, y);
      this.base = new THREE.FramebufferTexture(x, y);
    }
    this.drawScene();
    this.renderer.copyFramebufferToTexture(this.base!);
  }

  private addSample(i: number) {
    const { x, y } = this.size;
    const translucent = this.isTranslucent();
    const h = (i + 0.5) / SAMPLES;
    const a = halton(i + 1, 2) * Math.PI * 2;
    const r = Math.sqrt(1 - h * h);
    this.lighting.beginSample(
      this.skyDir.set(Math.cos(a) * r, h, Math.sin(a) * r),
      halton(i + 1, 3),
      halton(i + 1, 5),
      !translucent
    );
    this.camera.setViewOffset(x, y, (halton(i + 1, 2) - 0.5) * JITTER, (halton(i + 1, 3) - 0.5) * JITTER, x, y);
    const exposure = this.renderer.toneMappingExposure;
    if (translucent) {
      this.capture(this.flatFrame!, exposure);
    } else {
      this.capture(this.frame!, -LIGHT_SCALE);
      this.capture(this.flatFrame!, -1e-6);
    }
    this.renderer.toneMappingExposure = exposure;

    const u = (this.addQuad.material as THREE.ShaderMaterial).uniforms;
    u.tFrame.value = translucent ? this.flatFrame : this.frame;
    u.tFlatFrame.value = this.flatFrame;
    u.uWeight.value = 1 / (i + 1);
    u.uLight.value = 1;
    this.draw(this.addQuad, this.sum);
    u.uLight.value = 0;
    this.draw(this.addQuad, this.flatSum);
  }

  private capture(into: THREE.FramebufferTexture, exposure: number) {
    this.renderer.toneMappingExposure = exposure;
    this.drawScene();
    this.renderer.copyFramebufferToTexture(into);
  }

  private show() {
    const u = (this.showQuad.material as THREE.ShaderMaterial).uniforms;
    u.tBase.value = this.base;
    u.tSum.value = this.sum!.texture;
    u.tFlat.value = this.flatSum!.texture;
    u.uMix.value = THREE.MathUtils.smoothstep(this.count / SAMPLES, 0.1, 1);
    this.draw(this.showQuad, null);
  }

  private draw(quad: FullScreenQuad, target: THREE.WebGLRenderTarget | null) {
    const autoClear = this.renderer.autoClear;
    const shadowsPending = this.renderer.shadowMap.needsUpdate;
    this.renderer.autoClear = false;
    this.renderer.shadowMap.needsUpdate = false;
    this.renderer.setRenderTarget(target);
    quad.render(this.renderer);
    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = autoClear;
    this.renderer.shadowMap.needsUpdate = shadowsPending;
  }

  private releaseTargets() {
    this.sum?.dispose();
    this.flatSum?.dispose();
    this.frame?.dispose();
    this.flatFrame?.dispose();
    this.base?.dispose();
  }

  public dispose() {
    this.releaseTargets();
    for (const quad of [this.addQuad, this.showQuad]) {
      (quad.material as THREE.Material).dispose();
      quad.dispose();
    }
  }
}
