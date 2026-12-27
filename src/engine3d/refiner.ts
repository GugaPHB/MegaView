import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

/**
 * Com a câmera parada, soma versões da mesma imagem deslocadas em menos de um pixel: o serrilhado some.
 * Luz e sombra não mudam, e a GPU volta a ficar ociosa ao terminar.
 */
const SAMPLES = 16;
const IDLE_MS = 120;
/** Deslocamento em pixels; abaixo de 1 para não amaciar a textura. */
const JITTER = 0.7;

const VERTEX = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function makeQuad() {
  return new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { tImage: { value: null }, uWeight: { value: 1 } },
      vertexShader: VERTEX,
      fragmentShader: `varying vec2 vUv; uniform sampler2D tImage; uniform float uWeight;
void main() { gl_FragColor = vec4(texture2D(tImage, vUv).rgb, uWeight); }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    })
  );
}

export class StillRefiner {
  private frame: THREE.FramebufferTexture | null = null;
  private sum: THREE.WebGLRenderTarget | null = null;
  private count = 0;
  private lastLive = 0;
  private size = new THREE.Vector2();
  private quad = makeQuad();

  constructor(
    private renderer: THREE.WebGLRenderer,
    private camera: THREE.PerspectiveCamera,
    private drawScene: () => void
  ) {}

  /** A cena mudou e acabou de ser desenhada. */
  public reset(now: number) {
    this.count = 0;
    this.lastLive = now;
  }

  /** Uma amostra por quadro em que nada mudou. */
  public step(now: number) {
    if (this.count >= SAMPLES || now - this.lastLive < IDLE_MS) return;
    const { x, y } = this.renderer.getDrawingBufferSize(this.size);
    if (!this.sum || this.sum.width !== x || this.sum.height !== y) {
      this.releaseTargets();
      this.sum = new THREE.WebGLRenderTarget(x, y, { type: THREE.HalfFloatType, depthBuffer: false });
      this.frame = new THREE.FramebufferTexture(x, y);
    }

    // A primeira amostra é a imagem que já está na tela, sem deslocamento.
    const i = this.count++;
    const angle = i * 2.399963229728653;
    const radius = (Math.sqrt(i / SAMPLES) * JITTER) / 2;
    this.camera.setViewOffset(x, y, Math.cos(angle) * radius, Math.sin(angle) * radius, x, y);
    this.drawScene();
    this.camera.clearViewOffset();
    this.renderer.copyFramebufferToTexture(this.frame!);

    this.draw(this.frame!, 1 / (i + 1), this.sum);
    this.draw(this.sum.texture, 1, null);
  }

  private draw(image: THREE.Texture, weight: number, target: THREE.WebGLRenderTarget | null) {
    const { uniforms } = this.quad.material as THREE.ShaderMaterial;
    uniforms.tImage.value = image;
    uniforms.uWeight.value = weight;
    const { autoClear } = this.renderer;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
    this.renderer.setRenderTarget(null);
    this.renderer.autoClear = autoClear;
  }

  private releaseTargets() {
    this.sum?.dispose();
    this.frame?.dispose();
  }

  public dispose() {
    this.releaseTargets();
    (this.quad.material as THREE.Material).dispose();
    this.quad.dispose();
  }
}
