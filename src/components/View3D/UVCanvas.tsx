import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { ChevronDown, Maximize2 } from "lucide-react";
import {
  buildUvEdgesForTriangles,
  buildUvIslandBoundaryEdges,
  dedupIslandTrianglesByUv,
  type UvSceneData,
} from "../../engine3d/uvExtractor";
import type { UvBackgroundMapOption } from "../../engine3d/Viewer3D";
import { useAppStore } from "../../store/useAppStore";

interface UVCanvasProps {
  uv0: UvSceneData | null;
  uv1: UvSceneData | null;
  mapOptions: UvBackgroundMapOption[];
  onSelectIsland: (sel: { meshUuid: string; islandId: number } | null) => void;
}

const BG_VERT_SRC = `#version 300 es
precision highp float;
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const BG_FRAG_SRC = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 uCanvasSize;
uniform float uDpr;
uniform vec2 uOrigin;
uniform float uSquareSize;
uniform int uBgMode;
uniform int uHasMap;
uniform int uTexFlipY;
uniform int uChannelMode;
uniform int uInvertChannel;
uniform mat3 uTexMatrix;
uniform sampler2D uMapTex;

void main() {
  float cssX = gl_FragCoord.x / uDpr;
  float cssY = uCanvasSize.y - (gl_FragCoord.y / uDpr);

  vec3 col = vec3(0.067, 0.075, 0.094); // #111318 outside [0,1]
  vec2 uv = (vec2(cssX, cssY) - uOrigin) / max(uSquareSize, 1.0);

  if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
    // UV geometry maps aUv.y = 1.0 to top of square (uOrigin.y) and 0.0 to bottom.
    // OpenGL UV matching the plotted wireframe is therefore (uv.x, 1.0 - uv.y).
    vec2 uvOpenGL = vec2(uv.x, 1.0 - uv.y);
    col = vec3(0.090, 0.102, 0.129); // #171A21

    if (uBgMode == 0 && uHasMap == 1) {
      vec2 tUv = (uTexMatrix * vec3(uvOpenGL, 1.0)).xy;
      vec2 sampleUv = vec2(tUv.x, uTexFlipY == 1 ? (1.0 - tUv.y) : tUv.y);
      vec4 tex = texture(uMapTex, sampleUv);
      vec3 mapCol = tex.rgb;
      float blendAlpha = tex.a;
      if (uChannelMode >= 0) {
        float c = uChannelMode == 0 ? tex.r : uChannelMode == 1 ? tex.g : uChannelMode == 2 ? tex.b : tex.a;
        if (uInvertChannel == 1) c = 1.0 - c;
        mapCol = vec3(c);
        blendAlpha = 1.0;
      }
      col = mix(col, mapCol, 0.72 * blendAlpha);
    } else if (uBgMode == 1) {
      vec2 cell = floor(uvOpenGL * 8.0);
      float chk = mod(cell.x + cell.y, 2.0);
      col = mix(vec3(0.110, 0.125, 0.161), vec3(0.145, 0.169, 0.216), chk);
    }

    // 8x8 subdivision lines
    vec2 sub = fract(uvOpenGL * 8.0);
    vec2 subDistPx = min(sub, 1.0 - sub) * (uSquareSize / 8.0);
    if (subDistPx.x < 0.65 || subDistPx.y < 0.65) {
      col = mix(col, vec3(1.0), 0.06);
    }

    // [0,1] border
    vec2 edgeDistPx = min(uv, 1.0 - uv) * uSquareSize;
    if (edgeDistPx.x < 1.2 || edgeDistPx.y < 1.2) {
      col = mix(col, vec3(0.580, 0.639, 0.722), 0.42);
    }
  }

  fragColor = vec4(col, 1.0);
}
`;

const UV_GEOM_VERT_SRC = `#version 300 es
precision highp float;
in vec2 aUv;
uniform vec2 uCanvasSize;
uniform vec2 uOrigin;
uniform float uSquareSize;

void main() {
  float px = uOrigin.x + aUv.x * uSquareSize;
  float py = uOrigin.y + (1.0 - aUv.y) * uSquareSize;
  vec2 ndc = (vec2(px, py) / max(uCanvasSize, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}
`;

const UV_GEOM_FRAG_SRC = `#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 fragColor;
void main() {
  fragColor = uColor;
}
`;

// Screen-space thick line extrusion shader so UV island borders render wider than 1px under D3D11/ANGLE
const BORDER_VERT_SRC = `#version 300 es
precision highp float;
in vec2 aSegA;
in vec2 aSegB;
in vec2 aCorner;
uniform vec2 uCanvasSize;
uniform vec2 uOrigin;
uniform float uSquareSize;
uniform float uHalfWidthPx;
out float vDistPx;

vec2 uvToScreen(vec2 uv) {
  return vec2(uOrigin.x + uv.x * uSquareSize, uOrigin.y + (1.0 - uv.y) * uSquareSize);
}

void main() {
  vec2 p0 = uvToScreen(aSegA);
  vec2 p1 = uvToScreen(aSegB);
  vec2 d = p1 - p0;
  float len = length(d);
  vec2 tangent = len > 0.001 ? d / len : vec2(1.0, 0.0);
  vec2 normal = vec2(-tangent.y, tangent.x);

  float endSign = aCorner.x * 2.0 - 1.0;
  float pad = uHalfWidthPx + 0.75;
  vec2 basePt = mix(p0, p1, aCorner.x);
  vec2 px = basePt + tangent * (endSign * uHalfWidthPx * 0.65) + normal * (aCorner.y * pad);
  vDistPx = aCorner.y * pad;

  vec2 ndc = (px / max(uCanvasSize, vec2(1.0))) * 2.0 - 1.0;
  gl_Position = vec4(ndc.x, -ndc.y, 0.0, 1.0);
}
`;

const BORDER_FRAG_SRC = `#version 300 es
precision highp float;
in float vDistPx;
uniform float uHalfWidthPx;
uniform vec4 uColor;
out vec4 fragColor;
void main() {
  float dist = abs(vDistPx);
  float alpha = 1.0 - smoothstep(max(0.0, uHalfWidthPx - 0.75), uHalfWidthPx + 0.75, dist);
  if (alpha <= 0.01) discard;
  fragColor = vec4(uColor.rgb, uColor.a * alpha);
}
`;

function compileGlShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("Falha ao criar shader UV WebGL2");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || "Shader compile error";
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function linkGlProgram(gl: WebGL2RenderingContext, vert: string, frag: string): WebGLProgram {
  const vs = compileGlShader(gl, gl.VERTEX_SHADER, vert);
  const fs = compileGlShader(gl, gl.FRAGMENT_SHADER, frag);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "Program link error";
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function pointInTri(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): boolean {
  const d = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2);
  if (Math.abs(d) < 1e-9) return false;
  const a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / d;
  const b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / d;
  const c = 1 - a - b;
  return a >= 0 && b >= 0 && c >= 0;
}

function createCappedTexturePreview(tex: THREE.Texture | null): HTMLCanvasElement | null {
  if (!tex?.image) return null;
  try {
    const img = tex.image as CanvasImageSource & {
      width?: number;
      height?: number;
      data?: Uint8Array | Float32Array;
    };
    const srcW = img.width || 0;
    const srcH = img.height || 0;
    if (!srcW || !srcH) return null;

    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    if ((tex as THREE.DataTexture).isDataTexture && img.data) {
      const out = ctx.createImageData(dstW, dstH);
      const dst = out.data;
      const isFloat = img.data instanceof Float32Array;
      for (let y = 0; y < dstH; y++) {
        const sy = Math.min(srcH - 1, Math.floor((y / dstH) * srcH));
        for (let x = 0; x < dstW; x++) {
          const sx = Math.min(srcW - 1, Math.floor((x / dstW) * srcW));
          const si = (sy * srcW + sx) * 4;
          const di = (y * dstW + x) * 4;
          if (isFloat) {
            const f = img.data as Float32Array;
            dst[di] = Math.round(Math.min(1, Math.max(0, f[si])) * 255);
            dst[di + 1] = Math.round(Math.min(1, Math.max(0, f[si + 1])) * 255);
            dst[di + 2] = Math.round(Math.min(1, Math.max(0, f[si + 2])) * 255);
            dst[di + 3] = Math.round(Math.min(1, Math.max(0, f[si + 3])) * 255);
          } else {
            const u = img.data as Uint8Array;
            dst[di] = u[si];
            dst[di + 1] = u[si + 1];
            dst[di + 2] = u[si + 2];
            dst[di + 3] = u[si + 3];
          }
        }
      }
      ctx.putImageData(out, 0, 0);
      return canvas;
    }

    ctx.drawImage(img, 0, 0, dstW, dstH);
    return canvas;
  } catch {
    return null;
  }
}

function buildBorderQuadBuffer(boundarySegs: Float32Array): Float32Array {
  const segCount = Math.floor(boundarySegs.length / 4);
  if (segCount <= 0) return new Float32Array(0);
  // 6 vertices * 6 floats (aX, aY, bX, bY, cornerU, sideV) per segment
  const out = new Float32Array(segCount * 36);
  const corners: Array<[number, number]> = [
    [0, -1],
    [1, -1],
    [1, 1],
    [0, -1],
    [1, 1],
    [0, 1],
  ];
  let w = 0;
  for (let s = 0; s < segCount; s++) {
    const o = s * 4;
    const ax = boundarySegs[o];
    const ay = boundarySegs[o + 1];
    const bx = boundarySegs[o + 2];
    const by = boundarySegs[o + 3];
    for (let c = 0; c < 6; c++) {
      out[w++] = ax;
      out[w++] = ay;
      out[w++] = bx;
      out[w++] = by;
      out[w++] = corners[c][0];
      out[w++] = corners[c][1];
    }
  }
  return out;
}

interface GlState {
  gl: WebGL2RenderingContext;
  bgProg: WebGLProgram;
  geomProg: WebGLProgram;
  borderProg: WebGLProgram;
  bgVao: WebGLVertexArrayObject;
  bgVbo: WebGLBuffer;
  mapGlTex: WebGLTexture | null;
  hasMap: boolean;
  edgesVao: WebGLVertexArrayObject;
  edgesVbo: WebGLBuffer;
  edgesVertCount: number;
  hlTriVao: WebGLVertexArrayObject;
  hlTriVbo: WebGLBuffer;
  hlTriVertCount: number;
  hlEdgeVao: WebGLVertexArrayObject;
  hlEdgeVbo: WebGLBuffer;
  hlEdgeVertCount: number;
  hlBorderVao: WebGLVertexArrayObject;
  hlBorderVbo: WebGLBuffer;
  hlBorderVertCount: number;
}

export const UVCanvas: React.FC<UVCanvasProps> = React.memo(
  ({ uv0, uv1, mapOptions, onSelectIsland }) => {
    const uvChannel = useAppStore((s) => s.uvChannel);
    const uvBgMode = useAppStore((s) => s.uvBgMode);
    const selectedUvIsland = useAppStore((s) => s.selectedUvIsland);
    const selectedMaterialUuid = useAppStore((s) => s.selectedMaterialUuid);
    const setUvChannel = useAppStore((s) => s.setUvChannel);
    const setUvBgMode = useAppStore((s) => s.setUvBgMode);

    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const containerRef = useRef<HTMLDivElement | null>(null);
    const dropdownRef = useRef<HTMLDivElement | null>(null);
    const glStateRef = useRef<GlState | null>(null);
    const mapBitmapRef = useRef<HTMLCanvasElement | null>(null);
    const uploadedTexRef = useRef<THREE.Texture | null>(null);
    const boundaryFallbackRef = useRef<Float32Array | null>(null);
    const rafPendingRef = useRef(false);

    const [selectedMapId, setSelectedMapId] = useState<string>("albedo");
    const [mapMenuOpen, setMapMenuOpen] = useState(false);
    const [view, setView] = useState({ zoom: 0.82, panX: 0, panY: 0 });
    const viewRef = useRef(view);
    viewRef.current = view;

    const dragRef = useRef({ active: false, moved: false, lastX: 0, lastY: 0 });

    const activeUv = uvChannel === 1 && uv1?.hasUv1 ? uv1 : uv0;

    const activeMap = useMemo(() => {
      if (!mapOptions.length) return null;
      return mapOptions.find((m) => m.id === selectedMapId) ?? mapOptions[0];
    }, [mapOptions, selectedMapId]);

    useEffect(() => {
      setSelectedMapId("albedo");
      setMapMenuOpen(false);
    }, [uv0]);

    useEffect(() => {
      if (!mapOptions.length) return;
      if (!mapOptions.some((m) => m.id === selectedMapId)) {
        setSelectedMapId(mapOptions[0].id);
      }
    }, [mapOptions, selectedMapId]);

    // Close map dropdown when clicking outside or pressing Escape
    useEffect(() => {
      if (!mapMenuOpen) return;
      const onDown = (e: PointerEvent) => {
        if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
          setMapMenuOpen(false);
        }
      };
      const onKey = (e: KeyboardEvent) => {
        if (e.key === "Escape") setMapMenuOpen(false);
      };
      window.addEventListener("pointerdown", onDown);
      window.addEventListener("keydown", onKey);
      return () => {
        window.removeEventListener("pointerdown", onDown);
        window.removeEventListener("keydown", onKey);
      };
    }, [mapMenuOpen]);

    // 1. Initialize WebGL2 once
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: true,
        preserveDrawingBuffer: false,
      });
      if (!gl) {
        glStateRef.current = null;
        return;
      }

      const bgProg = linkGlProgram(gl, BG_VERT_SRC, BG_FRAG_SRC);
      const geomProg = linkGlProgram(gl, UV_GEOM_VERT_SRC, UV_GEOM_FRAG_SRC);
      const borderProg = linkGlProgram(gl, BORDER_VERT_SRC, BORDER_FRAG_SRC);

      const bgVao = gl.createVertexArray()!;
      const bgVbo = gl.createBuffer()!;
      gl.bindVertexArray(bgVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, bgVbo);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );
      const bgPosLoc = gl.getAttribLocation(bgProg, "aPos");
      gl.enableVertexAttribArray(bgPosLoc);
      gl.vertexAttribPointer(bgPosLoc, 2, gl.FLOAT, false, 0, 0);

      const geomPosLoc = gl.getAttribLocation(geomProg, "aUv");
      const makeDynamicVao = () => {
        const vao = gl.createVertexArray()!;
        const vbo = gl.createBuffer()!;
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
        gl.enableVertexAttribArray(geomPosLoc);
        gl.vertexAttribPointer(geomPosLoc, 2, gl.FLOAT, false, 0, 0);
        return { vao, vbo };
      };

      const edges = makeDynamicVao();
      const hlTri = makeDynamicVao();
      const hlEdge = makeDynamicVao();

      const hlBorderVao = gl.createVertexArray()!;
      const hlBorderVbo = gl.createBuffer()!;
      gl.bindVertexArray(hlBorderVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, hlBorderVbo);
      const locA = gl.getAttribLocation(borderProg, "aSegA");
      const locB = gl.getAttribLocation(borderProg, "aSegB");
      const locC = gl.getAttribLocation(borderProg, "aCorner");
      gl.enableVertexAttribArray(locA);
      gl.vertexAttribPointer(locA, 2, gl.FLOAT, false, 24, 0);
      gl.enableVertexAttribArray(locB);
      gl.vertexAttribPointer(locB, 2, gl.FLOAT, false, 24, 8);
      gl.enableVertexAttribArray(locC);
      gl.vertexAttribPointer(locC, 2, gl.FLOAT, false, 24, 16);

      gl.bindVertexArray(null);

      glStateRef.current = {
        gl,
        bgProg,
        geomProg,
        borderProg,
        bgVao,
        bgVbo,
        mapGlTex: null,
        hasMap: false,
        edgesVao: edges.vao,
        edgesVbo: edges.vbo,
        edgesVertCount: 0,
        hlTriVao: hlTri.vao,
        hlTriVbo: hlTri.vbo,
        hlTriVertCount: 0,
        hlEdgeVao: hlEdge.vao,
        hlEdgeVbo: hlEdge.vbo,
        hlEdgeVertCount: 0,
        hlBorderVao,
        hlBorderVbo,
        hlBorderVertCount: 0,
      };

      return () => {
        const st = glStateRef.current;
        if (!st) return;
        if (st.mapGlTex) gl.deleteTexture(st.mapGlTex);
        gl.deleteBuffer(st.bgVbo);
        gl.deleteVertexArray(st.bgVao);
        gl.deleteBuffer(st.edgesVbo);
        gl.deleteVertexArray(st.edgesVao);
        gl.deleteBuffer(st.hlTriVbo);
        gl.deleteVertexArray(st.hlTriVao);
        gl.deleteBuffer(st.hlEdgeVbo);
        gl.deleteVertexArray(st.hlEdgeVao);
        gl.deleteBuffer(st.hlBorderVbo);
        gl.deleteVertexArray(st.hlBorderVao);
        gl.deleteProgram(st.bgProg);
        gl.deleteProgram(st.geomProg);
        gl.deleteProgram(st.borderProg);
        glStateRef.current = null;
      };
    }, []);

    const drawNow = useCallback(() => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) return;

      const rect = container.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      const pw = Math.max(1, Math.round(w * dpr));
      const ph = Math.max(1, Math.round(h * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const v = viewRef.current;
      const squareSize = Math.min(w, h) * v.zoom;
      const originX = (w - squareSize) * 0.5 + v.panX;
      const originY = (h - squareSize) * 0.5 + v.panY;

      const st = glStateRef.current;
      if (st) {
        const gl = st.gl;
        gl.viewport(0, 0, pw, ph);
        gl.clearColor(0.067, 0.075, 0.094, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        // Pass 1: Background + Grid + Active PBR Map Preview
        gl.disable(gl.BLEND);
        gl.useProgram(st.bgProg);
        gl.bindVertexArray(st.bgVao);
        gl.uniform2f(gl.getUniformLocation(st.bgProg, "uCanvasSize"), w, h);
        gl.uniform1f(gl.getUniformLocation(st.bgProg, "uDpr"), dpr);
        gl.uniform2f(gl.getUniformLocation(st.bgProg, "uOrigin"), originX, originY);
        gl.uniform1f(gl.getUniformLocation(st.bgProg, "uSquareSize"), squareSize);
        gl.uniform1i(
          gl.getUniformLocation(st.bgProg, "uBgMode"),
          uvBgMode === "albedo" ? 0 : uvBgMode === "checker" ? 1 : 2
        );

        const texObj = activeMap?.texture ?? null;
        if (texObj) {
          texObj.updateMatrix();
        }
        gl.uniform1i(
          gl.getUniformLocation(st.bgProg, "uHasMap"),
          st.hasMap && st.mapGlTex ? 1 : 0
        );
        gl.uniform1i(
          gl.getUniformLocation(st.bgProg, "uTexFlipY"),
          texObj ? (texObj.flipY ? 1 : 0) : 1
        );
        gl.uniform1i(
          gl.getUniformLocation(st.bgProg, "uChannelMode"),
          activeMap ? activeMap.channel : -1
        );
        gl.uniform1i(
          gl.getUniformLocation(st.bgProg, "uInvertChannel"),
          activeMap?.invert ? 1 : 0
        );
        gl.uniformMatrix3fv(
          gl.getUniformLocation(st.bgProg, "uTexMatrix"),
          false,
          texObj ? texObj.matrix.elements : [1, 0, 0, 0, 1, 0, 0, 0, 1]
        );

        if (st.hasMap && st.mapGlTex) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, st.mapGlTex);
          gl.uniform1i(gl.getUniformLocation(st.bgProg, "uMapTex"), 0);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // Pass 2: UV Wireframe + Selected Island Fill + Subtle Inner Mesh
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(st.geomProg);
        gl.uniform2f(gl.getUniformLocation(st.geomProg, "uCanvasSize"), w, h);
        gl.uniform2f(gl.getUniformLocation(st.geomProg, "uOrigin"), originX, originY);
        gl.uniform1f(gl.getUniformLocation(st.geomProg, "uSquareSize"), squareSize);
        const colLoc = gl.getUniformLocation(st.geomProg, "uColor");

        if (st.edgesVertCount > 0) {
          gl.bindVertexArray(st.edgesVao);
          gl.uniform4f(colLoc, 0.490, 0.827, 0.988, 0.72); // crisp cyan #7DD3FC
          gl.drawArrays(gl.LINES, 0, st.edgesVertCount);
        }
        if (st.hlTriVertCount > 0) {
          gl.bindVertexArray(st.hlTriVao);
          gl.uniform4f(colLoc, 0.980, 0.800, 0.082, 0.28); // yellow #FACC15 fill
          gl.drawArrays(gl.TRIANGLES, 0, st.hlTriVertCount);
        }
        if (st.hlEdgeVertCount > 0) {
          gl.bindVertexArray(st.hlEdgeVao);
          gl.uniform4f(colLoc, 0.992, 0.878, 0.278, 0.52); // subtle warm interior #FDE047
          gl.drawArrays(gl.LINES, 0, st.hlEdgeVertCount);
        }

        // Pass 3: Selected Island Crisp Outer White Border + Dark Contrast Halo
        if (st.hlBorderVertCount > 0) {
          gl.useProgram(st.borderProg);
          gl.bindVertexArray(st.hlBorderVao);
          gl.uniform2f(gl.getUniformLocation(st.borderProg, "uCanvasSize"), w, h);
          gl.uniform2f(gl.getUniformLocation(st.borderProg, "uOrigin"), originX, originY);
          gl.uniform1f(gl.getUniformLocation(st.borderProg, "uSquareSize"), squareSize);
          const hwLoc = gl.getUniformLocation(st.borderProg, "uHalfWidthPx");
          const bColLoc = gl.getUniformLocation(st.borderProg, "uColor");

          // Dark contrast halo beneath white perimeter
          gl.uniform1f(hwLoc, 2.7);
          gl.uniform4f(bColLoc, 0.04, 0.06, 0.12, 0.85);
          gl.drawArrays(gl.TRIANGLES, 0, st.hlBorderVertCount);

          // Pure white perimeter line marking where the selected UV island ends
          gl.uniform1f(hwLoc, 1.55);
          gl.uniform4f(bColLoc, 1.0, 1.0, 1.0, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, st.hlBorderVertCount);
        }

        gl.bindVertexArray(null);
        return;
      }

      // Software Canvas 2D fallback (only if WebGL2 unavailable)
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#111318";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#171A21";
      ctx.fillRect(originX, originY, squareSize, squareSize);
      if (uvBgMode === "albedo" && mapBitmapRef.current) {
        ctx.save();
        ctx.globalAlpha = 0.72;
        if (activeMap?.texture?.flipY === false) {
          ctx.translate(originX, originY + squareSize);
          ctx.scale(1, -1);
          ctx.drawImage(mapBitmapRef.current, 0, 0, squareSize, squareSize);
        } else {
          ctx.drawImage(mapBitmapRef.current, originX, originY, squareSize, squareSize);
        }
        ctx.restore();
      }
      ctx.strokeStyle = "rgba(148, 163, 184, 0.42)";
      ctx.strokeRect(originX, originY, squareSize, squareSize);
      if (activeUv) {
        const uvToX = (u: number) => originX + u * squareSize;
        const uvToY = (vv: number) => originY + (1 - vv) * squareSize;
        ctx.strokeStyle = "rgba(125, 211, 252, 0.72)";
        ctx.beginPath();
        for (const mesh of activeUv.meshes) {
          const uvs = mesh.uvs;
          const em = mesh.edgeMask;
          for (let t = 0; t < mesh.triCount; t++) {
            const mUuid = mesh.materialUuids[mesh.triMaterialIndex[t]] ?? null;
            if (selectedMaterialUuid && mUuid !== selectedMaterialUuid) continue;
            const mask = em && t < em.length ? em[t] : 7;
            const o = t * 6;
            const x0 = uvToX(uvs[o]);
            const y0 = uvToY(uvs[o + 1]);
            const x1 = uvToX(uvs[o + 2]);
            const y1 = uvToY(uvs[o + 3]);
            const x2 = uvToX(uvs[o + 4]);
            const y2 = uvToY(uvs[o + 5]);
            if (mask & 4) {
              ctx.moveTo(x0, y0);
              ctx.lineTo(x1, y1);
            }
            if (mask & 1) {
              ctx.moveTo(x1, y1);
              ctx.lineTo(x2, y2);
            }
            if (mask & 2) {
              ctx.moveTo(x2, y2);
              ctx.lineTo(x0, y0);
            }
          }
        }
        ctx.stroke();

        const bSegs = boundaryFallbackRef.current;
        if (bSegs && bSegs.length >= 4) {
          ctx.strokeStyle = "#FFFFFF";
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          for (let i = 0; i < bSegs.length; i += 4) {
            ctx.moveTo(uvToX(bSegs[i]), uvToY(bSegs[i + 1]));
            ctx.lineTo(uvToX(bSegs[i + 2]), uvToY(bSegs[i + 3]));
          }
          ctx.stroke();
        }
      }
    }, [activeMap, activeUv, selectedMaterialUuid, uvBgMode]);

    const scheduleDraw = useCallback(() => {
      if (rafPendingRef.current) return;
      rafPendingRef.current = true;
      requestAnimationFrame(() => {
        rafPendingRef.current = false;
        drawNow();
      });
    }, [drawNow]);

    // 2. Upload active map texture ONCE per unique THREE.Texture object
    useEffect(() => {
      const texObj = activeMap?.texture ?? null;
      if (texObj && texObj === uploadedTexRef.current) {
        scheduleDraw();
        return;
      }
      uploadedTexRef.current = texObj;

      const bitmap = createCappedTexturePreview(texObj);
      mapBitmapRef.current = bitmap;
      const st = glStateRef.current;
      if (st) {
        const gl = st.gl;
        if (!bitmap || !texObj) {
          st.hasMap = false;
        } else {
          if (!st.mapGlTex) st.mapGlTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, st.mapGlTex);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
          gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_WRAP_S,
            texObj.wrapS === THREE.RepeatWrapping ? gl.REPEAT : gl.CLAMP_TO_EDGE
          );
          gl.texParameteri(
            gl.TEXTURE_2D,
            gl.TEXTURE_WRAP_T,
            texObj.wrapT === THREE.RepeatWrapping ? gl.REPEAT : gl.CLAMP_TO_EDGE
          );
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
          st.hasMap = true;
        }
      }
      scheduleDraw();
    }, [activeMap, scheduleDraw]);

    // 3. Upload ALL UV edges into GPU VBO ONLY when activeUv or material filter changes
    useEffect(() => {
      const st = glStateRef.current;
      if (!st) return;
      const gl = st.gl;

      if (!activeUv) {
        st.edgesVertCount = 0;
        scheduleDraw();
        return;
      }

      if (!selectedMaterialUuid) {
        let totalFloats = 0;
        for (const m of activeUv.meshes) totalFloats += m.edgeVerts.length;
        const merged = new Float32Array(totalFloats);
        let offset = 0;
        for (const m of activeUv.meshes) {
          merged.set(m.edgeVerts, offset);
          offset += m.edgeVerts.length;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, st.edgesVbo);
        gl.bufferData(gl.ARRAY_BUFFER, merged, gl.STATIC_DRAW);
        st.edgesVertCount = totalFloats / 2;
      } else {
        const chunks: Float32Array[] = [];
        let totalFloats = 0;
        for (const m of activeUv.meshes) {
          const matchingTris: number[] = [];
          for (let t = 0; t < m.triCount; t++) {
            if (m.materialUuids[m.triMaterialIndex[t]] === selectedMaterialUuid) {
              matchingTris.push(t);
            }
          }
          if (matchingTris.length > 0) {
            const chunk = buildUvEdgesForTriangles(m, matchingTris);
            chunks.push(chunk);
            totalFloats += chunk.length;
          }
        }
        const merged = new Float32Array(totalFloats);
        let offset = 0;
        for (const c of chunks) {
          merged.set(c, offset);
          offset += c.length;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, st.edgesVbo);
        gl.bufferData(gl.ARRAY_BUFFER, merged, gl.STATIC_DRAW);
        st.edgesVertCount = totalFloats / 2;
      }
      scheduleDraw();
    }, [activeUv, selectedMaterialUuid, scheduleDraw]);

    // 4. Upload selected UV island fill, interior edges, and outer white boundary VBO
    useEffect(() => {
      const st = glStateRef.current;
      if (!st) {
        boundaryFallbackRef.current = null;
        return;
      }
      const gl = st.gl;

      if (!activeUv || !selectedUvIsland) {
        st.hlTriVertCount = 0;
        st.hlEdgeVertCount = 0;
        st.hlBorderVertCount = 0;
        boundaryFallbackRef.current = null;
        scheduleDraw();
        return;
      }

      const mesh = activeUv.meshes.find((m) => m.meshUuid === selectedUvIsland.meshUuid);
      const tris = mesh?.islands.get(selectedUvIsland.islandId);
      if (!mesh || !tris || tris.length === 0) {
        st.hlTriVertCount = 0;
        st.hlEdgeVertCount = 0;
        st.hlBorderVertCount = 0;
        boundaryFallbackRef.current = null;
        scheduleDraw();
        return;
      }

      const uniqueTris = dedupIslandTrianglesByUv(mesh, tris);
      const triVerts = new Float32Array(uniqueTris.length * 6);
      for (let i = 0; i < uniqueTris.length; i++) {
        const t = uniqueTris[i];
        triVerts.set(mesh.uvs.subarray(t * 6, t * 6 + 6), i * 6);
      }
      const edgeVerts = buildUvEdgesForTriangles(mesh, uniqueTris);
      const boundarySegs = buildUvIslandBoundaryEdges(mesh, uniqueTris);
      boundaryFallbackRef.current = boundarySegs;
      const borderQuads = buildBorderQuadBuffer(boundarySegs);

      gl.bindBuffer(gl.ARRAY_BUFFER, st.hlTriVbo);
      gl.bufferData(gl.ARRAY_BUFFER, triVerts, gl.DYNAMIC_DRAW);
      st.hlTriVertCount = triVerts.length / 2;

      gl.bindBuffer(gl.ARRAY_BUFFER, st.hlEdgeVbo);
      gl.bufferData(gl.ARRAY_BUFFER, edgeVerts, gl.DYNAMIC_DRAW);
      st.hlEdgeVertCount = edgeVerts.length / 2;

      gl.bindBuffer(gl.ARRAY_BUFFER, st.hlBorderVbo);
      gl.bufferData(gl.ARRAY_BUFFER, borderQuads, gl.DYNAMIC_DRAW);
      st.hlBorderVertCount = borderQuads.length / 6;

      scheduleDraw();
    }, [activeUv, selectedUvIsland, scheduleDraw]);

    // Redraw whenever pan/zoom or bgMode or activeMap changes
    useEffect(() => {
      scheduleDraw();
    }, [view, uvBgMode, activeMap, scheduleDraw]);

    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const ro = new ResizeObserver(() => scheduleDraw());
      ro.observe(container);
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
        setView((prev) => ({
          ...prev,
          zoom: Math.max(0.25, Math.min(12, prev.zoom * factor)),
        }));
      };
      container.addEventListener("wheel", onWheel, { passive: false });
      return () => {
        ro.disconnect();
        container.removeEventListener("wheel", onWheel);
      };
    }, [scheduleDraw]);

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      dragRef.current = { active: true, moved: false, lastX: e.clientX, lastY: e.clientY };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.lastX;
      const dy = e.clientY - dragRef.current.lastY;
      if (Math.hypot(dx, dy) > 2) dragRef.current.moved = true;
      dragRef.current.lastX = e.clientX;
      dragRef.current.lastY = e.clientY;
      setView((prev) => ({ ...prev, panX: prev.panX + dx, panY: prev.panY + dy }));
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      const wasClick = dragRef.current.active && !dragRef.current.moved;
      dragRef.current.active = false;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      if (!wasClick || !activeUv || !containerRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      const squareSize = Math.min(rect.width, rect.height) * viewRef.current.zoom;
      const originX = (rect.width - squareSize) * 0.5 + viewRef.current.panX;
      const originY = (rect.height - squareSize) * 0.5 + viewRef.current.panY;
      const u = (e.clientX - rect.left - originX) / squareSize;
      const v = 1 - (e.clientY - rect.top - originY) / squareSize;

      for (const mesh of activeUv.meshes) {
        const uvs = mesh.uvs;
        for (let t = 0; t < mesh.triCount; t++) {
          if (
            selectedMaterialUuid &&
            mesh.materialUuids[mesh.triMaterialIndex[t]] !== selectedMaterialUuid
          ) {
            continue;
          }
          const o = t * 6;
          if (
            pointInTri(
              u,
              v,
              uvs[o],
              uvs[o + 1],
              uvs[o + 2],
              uvs[o + 3],
              uvs[o + 4],
              uvs[o + 5]
            )
          ) {
            onSelectIsland({ meshUuid: mesh.meshUuid, islandId: mesh.triToIsland[t] });
            return;
          }
        }
      }
      onSelectIsland(null);
    };

    return (
      <div className="flex flex-col flex-1 min-w-0 min-h-0 bg-[#111318]">
        {/* UV Panel Header (overflow visible so map switcher dropdown never clips) */}
        <div className="relative z-30 h-9 shrink-0 px-2 bg-[#171A21] border-b border-[#2A2F3A] flex items-center justify-between gap-1.5 text-xs whitespace-nowrap">
          <div className="flex items-center gap-1.5 min-w-0 shrink-0">
            <span className="font-mono font-semibold text-gray-200 text-[11px] shrink-0">
              UV{uvChannel}
              <span className="hidden xl:inline text-gray-400"> · [0,1]</span>
            </span>
            {uv1?.hasUv1 && (
              <div className="flex rounded bg-[#121418] p-0.5 border border-[#2A2F3A] shrink-0">
                {([0, 1] as const).map((ch) => (
                  <button
                    key={ch}
                    onClick={() => setUvChannel(ch)}
                    className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                      uvChannel === ch ? "bg-[#3B82F6] text-white" : "text-gray-400"
                    }`}
                  >
                    UV{ch}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <div className="relative flex rounded-md bg-[#121418] p-0.5 border border-[#2A2F3A]">
              {/* PBR Map Selector Dropdown */}
              <div ref={dropdownRef} className="relative flex items-center">
                <button
                  type="button"
                  data-testid="uv-map-selector"
                  disabled={!mapOptions.length}
                  title="Selecionar mapa PBR de fundo (Albedo, Normal, ORM...)"
                  onClick={() => {
                    if (uvBgMode !== "albedo") {
                      setUvBgMode("albedo");
                      if (mapOptions.length > 1) setMapMenuOpen(true);
                    } else if (mapOptions.length > 0) {
                      setMapMenuOpen((o) => !o);
                    }
                  }}
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] transition whitespace-nowrap ${
                    !mapOptions.length
                      ? "text-gray-600 cursor-not-allowed"
                      : uvBgMode === "albedo"
                        ? "bg-[#262C38] text-white cursor-pointer"
                        : "text-gray-400 hover:text-gray-200 cursor-pointer"
                  }`}
                >
                  <span>{activeMap ? activeMap.shortLabel : "Mapa"}</span>
                  {mapOptions.length > 0 && <ChevronDown className="w-2.5 h-2.5 opacity-75" />}
                </button>

                {mapMenuOpen && mapOptions.length > 0 && (
                  <div className="absolute right-0 top-full mt-1.5 w-60 max-h-72 overflow-y-auto rounded-lg bg-[#1A1D24] border border-[#2A2F3A] shadow-2xl py-1 z-50">
                    <div className="px-2.5 py-1 text-[9px] font-semibold tracking-wider text-gray-500 uppercase border-b border-[#252A34]">
                      Mapa de Fundo UV
                    </div>
                    {mapOptions.map((opt) => {
                      const isActive = opt.id === activeMap?.id && uvBgMode === "albedo";
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-uv-map-id={opt.id}
                          onClick={() => {
                            setSelectedMapId(opt.id);
                            setUvBgMode("albedo");
                            setMapMenuOpen(false);
                          }}
                          className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition cursor-pointer ${
                            isActive
                              ? "bg-[#262C38] text-[#7DD3FC] font-medium"
                              : "text-gray-300 hover:bg-[#222733] hover:text-white"
                          }`}
                        >
                          <span className="w-5 h-5 rounded bg-[#111318] border border-[#2A2F3A] overflow-hidden shrink-0 flex items-center justify-center text-[9px] font-mono text-gray-400">
                            {opt.channel >= 0 ? (
                              ["R", "G", "B", "A"][opt.channel]
                            ) : opt.thumbUrl ? (
                              <img
                                src={opt.thumbUrl}
                                alt={opt.shortLabel}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              opt.shortLabel.slice(0, 1)
                            )}
                          </span>
                          <span className="truncate flex-1">{opt.label}</span>
                          {isActive && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {(
                [
                  { id: "checker", label: "Checker" },
                  { id: "grid", label: "Grade" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => {
                    setMapMenuOpen(false);
                    setUvBgMode(opt.id);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer transition whitespace-nowrap ${
                    uvBgMode === opt.id
                      ? "bg-[#262C38] text-white"
                      : "text-gray-400 hover:text-gray-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              onClick={() => setView({ zoom: 0.82, panX: 0, panY: 0 })}
              title="Resetar vista UV"
              className="p-1 rounded bg-[#222630] hover:bg-[#2C313E] text-gray-300 cursor-pointer shrink-0"
            >
              <Maximize2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* UV Canvas */}
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onDoubleClick={() => setView({ zoom: 0.82, panX: 0, panY: 0 })}
          className="relative flex-1 min-h-0 overflow-hidden cursor-crosshair"
        >
          <canvas ref={canvasRef} className="block w-full h-full" />
          {activeUv?.hasUv0 && (
            <div className="pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-[#1A1D24]/85 border border-[#2A2F3A] text-[11px] font-mono text-gray-300">
              {activeUv.totalIslands} ilhas · {activeUv.coveragePct}%{activeUv.hasUdim ? " · UDIM" : ""}
              {selectedUvIsland ? " · Ilha selecionada" : ""}
            </div>
          )}
          {!activeUv?.hasUv0 && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-gray-500">
              Este modelo não possui coordenadas UV{uvChannel}.
            </div>
          )}
        </div>
      </div>
    );
  }
);
UVCanvas.displayName = "UVCanvas";
