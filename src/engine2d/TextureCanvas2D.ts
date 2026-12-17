import type { Alpha2DMode, Bg2DMode, ChannelId, DecodedTextureData, PixelReadout } from "../types/megaview";

export interface Render2DParams {
  channels: Record<ChannelId, boolean>;
  soloChannel: ChannelId | null;
  soloStyle: "grayscale" | "tinted";
  alphaMode: Alpha2DMode;
  tileMode: 1 | 2 | 3;
  showPixelGrid: boolean;
  bgMode: Bg2DMode;
  exposure: number;
  invertGreen: boolean;
}

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 aPos;
out vec2 vUv;
uniform vec2 uCanvasSize;
uniform vec2 uImageSize;
uniform vec2 uPan;
uniform float uZoom;
uniform float uTile;

void main() {
  // aPos is [-1, 1] quad
  vec2 scaledSize = uImageSize * uZoom * uTile;
  vec2 pixelPos = aPos * (scaledSize * 0.5) + uPan;
  vec2 ndc = (pixelPos / max(uCanvasSize, vec2(1.0))) * 2.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
  vUv = aPos * 0.5 + 0.5;
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uTex;
uniform vec2 uImageSize;
uniform float uZoom;
uniform float uTile;
uniform vec4 uChannels;
uniform int uSolo;
uniform int uSoloStyle;
uniform int uAlphaMode;
uniform int uInvertGreen;
uniform int uIsHdr;
uniform float uExposure;
uniform int uShowGrid;
uniform int uBgMode;

vec3 acesToneMap(vec3 x) {
  float a = 2.51;
  float b = 0.03;
  float c = 2.43;
  float d = 0.59;
  float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

vec3 sampleBackdrop(vec2 screenPos) {
  if (uBgMode == 1) return vec3(0.04, 0.045, 0.055);
  if (uBgMode == 2) return vec3(0.24, 0.26, 0.30);
  if (uBgMode == 3) return vec3(0.92, 0.93, 0.95);
  vec2 cell = floor(screenPos / 12.0);
  float chk = mod(cell.x + cell.y, 2.0);
  return mix(vec3(0.095, 0.105, 0.13), vec3(0.145, 0.16, 0.195), chk);
}

void main() {
  vec2 tiledUv = fract(vUv * uTile);
  vec4 raw = texture(uTex, tiledUv);

  if (uInvertGreen == 1) {
    raw.g = 1.0 - raw.g;
  }

  vec3 rgb = raw.rgb;
  if (uIsHdr == 1) {
    rgb *= uExposure;
    if (uSolo < 0) {
      rgb = linearToSrgb(acesToneMap(rgb));
    } else {
      rgb = clamp(rgb, 0.0, 1.0);
    }
  }

  float a = clamp(raw.a, 0.0, 1.0);
  vec3 bg = sampleBackdrop(gl_FragCoord.xy);
  vec3 composited;

  if (uSolo >= 0) {
    float val = (uSolo == 0) ? rgb.r : (uSolo == 1) ? rgb.g : (uSolo == 2) ? rgb.b : a;
    if (uSoloStyle == 1 && uSolo < 3) {
      composited = vec3(
        uSolo == 0 ? val : 0.0,
        uSolo == 1 ? val : 0.0,
        uSolo == 2 ? val : 0.0
      );
    } else {
      composited = vec3(val);
    }
  } else if (uChannels.a < 0.5) {
    // Ignore Alpha: recover un-premultiplied RGB if needed and show opaque RGB even where A = 0
    vec3 ignoreRgb = (uAlphaMode == 1 && a > 0.004) ? clamp(rgb / a, 0.0, 1.0) : rgb;
    composited = ignoreRgb * uChannels.rgb;
  } else {
    vec3 masked = rgb * uChannels.rgb;
    if (uAlphaMode == 1) {
      // Premultiplied Over: RGB already multiplied by alpha
      composited = clamp(masked + bg * (1.0 - a), 0.0, 1.0);
    } else {
      // Straight Over: standard PNG/TGA unpremultiplied alpha
      composited = mix(bg, masked, a);
    }
  }

  // Adaptive contrast-aware pixel grid overlay visible at every zoom level
  if (uShowGrid == 1) {
    float gridStep = uZoom >= 4.0 ? 1.0 : exp2(ceil(log2(max(1.0, 24.0 / max(uZoom, 0.05)))));
    vec2 contTexel = vUv * uTile * uImageSize;
    vec2 cellPx = contTexel / gridStep;
    vec2 dCell = fwidth(cellPx);
    vec2 minorDist = abs(fract(cellPx - 0.5) - 0.5) / max(dCell, vec2(0.0001));
    float minorLine = 1.0 - min(min(minorDist.x, minorDist.y), 1.0);

    vec2 majorPx = contTexel / (gridStep * 8.0);
    vec2 dMajor = fwidth(majorPx);
    vec2 majorDist = abs(fract(majorPx - 0.5) - 0.5) / max(dMajor, vec2(0.0001));
    float majorLine = 1.0 - min(min(majorDist.x, majorDist.y), 1.0);

    float lineAlpha = max(minorLine * 0.34, majorLine * 0.58);
    float lum = dot(composited, vec3(0.299, 0.587, 0.114));
    vec3 gridColor = lum > 0.5 ? vec3(0.08, 0.12, 0.18) : vec3(0.75, 0.85, 0.98);
    composited = mix(composited, gridColor, clamp(lineAlpha, 0.0, 0.72));
  }

  // Subtle border around each tile when tileMode > 1
  if (uTile > 1.5) {
    vec2 edge = min(tiledUv, 1.0 - tiledUv) * uImageSize * uZoom;
    if (edge.x < 1.0 || edge.y < 1.0) {
      composited = mix(composited, vec3(0.22, 0.74, 0.97), 0.35);
    }
  }

  fragColor = vec4(composited, 1.0);
}
`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("Falha ao criar shader WebGL2.");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) || "Erro desconhecido";
    gl.deleteShader(sh);
    throw new Error(`Shader compile error: ${info}`);
  }
  return sh;
}

export class TextureCanvas2D {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  private texture: WebGLTexture | null = null;
  private floatLinearExt: OES_texture_float_linear | null;
  private textureData: DecodedTextureData | null = null;
  private pan = { x: 0, y: 0 };
  private zoom = 1;
  private params: Render2DParams = {
    channels: { r: true, g: true, b: true, a: true },
    soloChannel: null,
    soloStyle: "grayscale",
    alphaMode: "straight",
    tileMode: 1,
    showPixelGrid: false,
    bgMode: "checker",
    exposure: 1,
    invertGreen: false,
  };
  private rafPending = false;
  private onViewChange?: (zoom: number, pan: { x: number; y: number }) => void;

  constructor(
    canvas: HTMLCanvasElement,
    onViewChange?: (zoom: number, pan: { x: number; y: number }) => void
  ) {
    this.canvas = canvas;
    this.onViewChange = onViewChange;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error("WebGL2 não disponível neste WebView.");
    }
    this.gl = gl;
    this.floatLinearExt = gl.getExtension("OES_texture_float_linear");

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram()!;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(prog) || "Erro ao linkar programa WebGL2");
    }
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.program = prog;

    const vao = gl.createVertexArray()!;
    const vbo = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    const posLoc = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.vao = vao;
    this.vbo = vbo;
  }

  public setTexture(tex: DecodedTextureData, resetView = true) {
    this.textureData = tex;
    this.uploadTexture(tex);
    if (resetView) {
      this.fitToViewport();
    } else {
      this.scheduleRender();
    }
  }

  public updateBytes(rgbaBytes: Uint8Array, width: number, height: number) {
    if (!this.textureData) return;
    this.textureData = {
      ...this.textureData,
      width,
      height,
      pixelFormat: "rgba8",
      data: rgbaBytes,
    };
    this.uploadTexture(this.textureData);
    this.scheduleRender();
  }

  private uploadTexture(tex: DecodedTextureData) {
    const gl = this.gl;
    if (this.texture) {
      gl.deleteTexture(this.texture);
    }
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (tex.pixelFormat === "rgba32f" && tex.data instanceof Float32Array) {
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA32F,
        tex.width,
        tex.height,
        0,
        gl.RGBA,
        gl.FLOAT,
        tex.data
      );
      const filter = this.floatLinearExt ? gl.LINEAR : gl.NEAREST;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    } else {
      const bytes = tex.data instanceof Uint8Array ? tex.data : new Uint8Array(tex.data.buffer);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        tex.width,
        tex.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes
      );
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
    this.texture = t;
  }

  public setParams(next: Render2DParams) {
    this.params = next;
    this.scheduleRender();
  }

  public getView(): { zoom: number; pan: { x: number; y: number } } {
    return { zoom: this.zoom, pan: { ...this.pan } };
  }

  public setZoom(nextZoom: number) {
    this.zoom = Math.max(0.05, Math.min(64, nextZoom));
    this.onViewChange?.(this.zoom, this.pan);
    this.scheduleRender();
  }

  public setActualSize() {
    this.pan = { x: 0, y: 0 };
    this.zoom = 1;
    this.onViewChange?.(this.zoom, this.pan);
    this.scheduleRender();
  }

  public fitToViewport() {
    if (!this.textureData) return;
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.max(100, rect.width);
    const ch = Math.max(100, rect.height);
    const pad = 48;
    const tile = this.params.tileMode;
    const iw = this.textureData.width * tile;
    const ih = this.textureData.height * tile;
    const scale = Math.min((cw - pad) / iw, (ch - pad) / ih, 4);
    this.zoom = Math.max(0.05, scale);
    this.pan = { x: 0, y: 0 };
    this.onViewChange?.(this.zoom, this.pan);
    this.scheduleRender();
  }

  public panBy(dx: number, dy: number) {
    this.pan.x += dx;
    this.pan.y += dy;
    this.onViewChange?.(this.zoom, this.pan);
    this.scheduleRender();
  }

  public zoomAt(factor: number, clientX: number, clientY: number) {
    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left - rect.width * 0.5;
    const cy = clientY - rect.top - rect.height * 0.5;
    const oldZoom = this.zoom;
    const newZoom = Math.max(0.05, Math.min(64, oldZoom * factor));
    const ratio = newZoom / oldZoom;
    this.pan.x = cx - (cx - this.pan.x) * ratio;
    this.pan.y = cy - (cy - this.pan.y) * ratio;
    this.zoom = newZoom;
    this.onViewChange?.(this.zoom, this.pan);
    this.scheduleRender();
  }

  public screenToTexel(clientX: number, clientY: number): { x: number; y: number } | null {
    if (!this.textureData) return null;
    const rect = this.canvas.getBoundingClientRect();
    const cx = clientX - rect.left - rect.width * 0.5 - this.pan.x;
    const cy = clientY - rect.top - rect.height * 0.5 - this.pan.y;
    const tile = this.params.tileMode;
    const totalW = this.textureData.width * this.zoom * tile;
    const totalH = this.textureData.height * this.zoom * tile;
    const u = cx / totalW + 0.5;
    const v = cy / totalH + 0.5;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    const tiledU = (u * tile) % 1;
    const tiledV = (v * tile) % 1;
    const px = Math.min(this.textureData.width - 1, Math.max(0, Math.floor(tiledU * this.textureData.width)));
    const py = Math.min(this.textureData.height - 1, Math.max(0, Math.floor(tiledV * this.textureData.height)));
    return { x: px, y: py };
  }

  public readTexelAt(clientX: number, clientY: number): PixelReadout | null {
    const pos = this.screenToTexel(clientX, clientY);
    if (!pos || !this.textureData) return null;
    const idx = (pos.y * this.textureData.width + pos.x) * 4;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 255;

    if (this.textureData.pixelFormat === "rgba32f" && this.textureData.data instanceof Float32Array) {
      r = Math.round(Math.min(1, Math.max(0, this.textureData.data[idx])) * 255);
      g = Math.round(Math.min(1, Math.max(0, this.textureData.data[idx + 1])) * 255);
      b = Math.round(Math.min(1, Math.max(0, this.textureData.data[idx + 2])) * 255);
      a = Math.round(Math.min(1, Math.max(0, this.textureData.data[idx + 3])) * 255);
    } else {
      const d = this.textureData.data as Uint8Array;
      r = d[idx] ?? 0;
      g = d[idx + 1] ?? 0;
      b = d[idx + 2] ?? 0;
      a = d[idx + 3] ?? 255;
    }

    const hex =
      "#" +
      [r, g, b]
        .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
        .join("");
    return { x: pos.x, y: pos.y, r, g, b, a, hex };
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.scheduleRender();
  }

  public scheduleRender() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => {
      this.rafPending = false;
      this.renderNow();
    });
  }

  public renderNow() {
    const gl = this.gl;
    const rect = this.canvas.getBoundingClientRect();
    const cw = Math.max(1, rect.width);
    const ch = Math.max(1, rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(1, Math.round(cw * dpr));
    const ph = Math.max(1, Math.round(ch * dpr));
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }

    gl.viewport(0, 0, pw, ph);
    gl.clearColor(0.071, 0.078, 0.094, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (!this.texture || !this.textureData) return;

    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);

    const isNearest = this.zoom >= 4.0 || (this.textureData.pixelFormat === "rgba32f" && !this.floatLinearExt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, isNearest ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, isNearest ? gl.NEAREST : gl.LINEAR);

    const loc = (name: string) => gl.getUniformLocation(this.program, name);
    gl.uniform1i(loc("uTex"), 0);
    gl.uniform2f(loc("uCanvasSize"), cw, ch);
    gl.uniform2f(loc("uImageSize"), this.textureData.width, this.textureData.height);
    gl.uniform2f(loc("uPan"), this.pan.x, this.pan.y);
    gl.uniform1f(loc("uZoom"), this.zoom);
    gl.uniform1f(loc("uTile"), this.params.tileMode);
    gl.uniform4f(
      loc("uChannels"),
      this.params.channels.r ? 1 : 0,
      this.params.channels.g ? 1 : 0,
      this.params.channels.b ? 1 : 0,
      this.params.channels.a ? 1 : 0
    );
    const soloIdx =
      this.params.soloChannel === "r"
        ? 0
        : this.params.soloChannel === "g"
          ? 1
          : this.params.soloChannel === "b"
            ? 2
            : this.params.soloChannel === "a"
              ? 3
              : -1;
    gl.uniform1i(loc("uSolo"), soloIdx);
    gl.uniform1i(loc("uSoloStyle"), this.params.soloStyle === "tinted" ? 1 : 0);
    gl.uniform1i(loc("uAlphaMode"), this.params.alphaMode === "premultiplied" ? 1 : 0);
    gl.uniform1i(loc("uInvertGreen"), this.params.invertGreen ? 1 : 0);
    gl.uniform1i(loc("uIsHdr"), this.textureData.pixelFormat === "rgba32f" ? 1 : 0);
    gl.uniform1f(loc("uExposure"), this.params.exposure);
    gl.uniform1i(loc("uShowGrid"), this.params.showPixelGrid ? 1 : 0);

    const bgIdx =
      this.params.bgMode === "black"
        ? 1
        : this.params.bgMode === "gray"
          ? 2
          : this.params.bgMode === "white"
            ? 3
            : 0;
    gl.uniform1i(loc("uBgMode"), bgIdx);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.bindVertexArray(null);
  }

  public dispose() {
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    gl.deleteBuffer(this.vbo);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program);
  }
}

export function generateChannelThumbnails(tex: DecodedTextureData): Record<ChannelId, string> {
  const thumbSize = 144;
  const c = document.createElement("canvas");
  c.width = thumbSize;
  c.height = thumbSize;
  const ctx = c.getContext("2d")!;
  const imgData = ctx.createImageData(thumbSize, thumbSize);
  const out: Record<ChannelId, string> = { r: "", g: "", b: "", a: "" };
  const isFloat = tex.pixelFormat === "rgba32f" && tex.data instanceof Float32Array;
  const fData = isFloat ? (tex.data as Float32Array) : null;
  const uData = !isFloat ? (tex.data as Uint8Array) : null;

  const channels: ChannelId[] = ["r", "g", "b", "a"];
  channels.forEach((ch, chIdx) => {
    const dst = imgData.data;
    for (let y = 0; y < thumbSize; y++) {
      const sy = Math.min(tex.height - 1, Math.floor((y / thumbSize) * tex.height));
      for (let x = 0; x < thumbSize; x++) {
        const sx = Math.min(tex.width - 1, Math.floor((x / thumbSize) * tex.width));
        const sIdx = (sy * tex.width + sx) * 4 + chIdx;
        const dIdx = (y * thumbSize + x) * 4;
        const v = fData
          ? Math.round(Math.min(1, Math.max(0, fData[sIdx])) * 255)
          : (uData![sIdx] ?? 0);
        dst[dIdx] = v;
        dst[dIdx + 1] = v;
        dst[dIdx + 2] = v;
        dst[dIdx + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    out[ch] = c.toDataURL("image/png");
  });

  return out;
}
