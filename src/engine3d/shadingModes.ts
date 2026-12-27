import * as THREE from "three";
import { channelIndex, PACKING_PRESETS } from "../lib/packingPresets";
import type {
  DecodedTextureData,
  MaterialSlotSummary,
  MaterialSummary,
  PackingPresetId,
  ShadingMode,
} from "../types/megaview";
import { ensureMaterialPackingMeta, type MaterialPackingMeta } from "./pbrPacking";
import { releaseMaterials } from "./release";
import { getMegaViewShaderState, installMegaViewShader, type WireUniforms, type XrayUniforms } from "./shaderHooks";
import { attachWireToMaterial, prepareBarycentricGeometry } from "./wireframe";
import { clonePbrMaterial, makeTranslucent, MODEL_LAYER, renderTranslucent } from "./xray";

let sharedUvChecker: THREE.CanvasTexture | null = null;

export function getUvCheckerTexture(): THREE.CanvasTexture {
  if (sharedUvChecker) return sharedUvChecker;
  const size = 512;
  const cells = 16;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const step = size / cells;
  const palette = ["#2B3240", "#C8CED8", "#3B82F6", "#10B981", "#F59E0B", "#EC4899"];

  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const even = (x + y) % 2 === 0;
      ctx.fillStyle = even ? palette[0] : palette[1];
      ctx.fillRect(x * step, y * step, step, step);
      if ((x + y) % 4 === 0) {
        ctx.fillStyle = palette[((x + y) / 4) % 4 + 2] + "55";
        ctx.fillRect(x * step + 2, y * step + 2, step - 4, step - 4);
      }
    }
  }
  ctx.strokeStyle = "#38BDF8";
  ctx.lineWidth = 4;
  ctx.strokeRect(0, 0, size, size);

  sharedUvChecker = new THREE.CanvasTexture(canvas);
  sharedUvChecker.colorSpace = THREE.SRGBColorSpace;
  sharedUvChecker.wrapS = THREE.RepeatWrapping;
  sharedUvChecker.wrapT = THREE.RepeatWrapping;
  sharedUvChecker.needsUpdate = true;
  return sharedUvChecker;
}

function makeThumbDataUrl(tex: THREE.Texture | null | undefined): string | null {
  if (!tex) return null;
  const img = tex.image as (CanvasImageSource & { width?: number; height?: number }) | undefined;
  if (!img) return null;

  try {
    const size = 48;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;

    if ((tex as THREE.DataTexture).isDataTexture && "data" in img && img.data) {
      const dataImg = img as unknown as { data: Uint8Array; width: number; height: number };
      const tmp = document.createElement("canvas");
      tmp.width = dataImg.width;
      tmp.height = dataImg.height;
      const tCtx = tmp.getContext("2d")!;
      const clamped = new Uint8ClampedArray(dataImg.data.length);
      clamped.set(dataImg.data);
      tCtx.putImageData(new ImageData(clamped, dataImg.width, dataImg.height), 0, 0);
      ctx.drawImage(tmp, 0, 0, size, size);
      return canvas.toDataURL("image/png");
    }

    if (img.width && img.height) {
      ctx.drawImage(img, 0, 0, size, size);
      return canvas.toDataURL("image/png");
    }
  } catch {
    return null;
  }
  return null;
}

export function extractTextureAsDecoded2D(
  tex: THREE.Texture,
  fallbackName: string
): DecodedTextureData | null {
  const img = tex.image as (CanvasImageSource & {
    width?: number;
    height?: number;
    data?: Uint8Array | Float32Array;
  }) | undefined;
  if (!img || !img.width || !img.height) return null;

  const width = img.width;
  const height = img.height;

  if ((tex as THREE.DataTexture).isDataTexture && img.data instanceof Uint8Array) {
    const hasAlpha = img.data.some((_, idx) => idx % 4 === 3 && img.data![idx] < 255);
    return {
      width,
      height,
      formatLabel: "Embedded Texture",
      bitDepth: 8,
      hasAlpha,
      pixelFormat: "rgba8",
      colorSpace: tex.colorSpace === THREE.SRGBColorSpace ? "srgb" : "linear",
      originalChannels: hasAlpha ? 4 : 3,
      data: new Uint8Array(img.data),
      sourceName: tex.name || fallbackName,
      sourcePath: tex.userData?.sourcePath,
    };
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  const imgData = ctx.getImageData(0, 0, width, height);
  const bytes = new Uint8Array(imgData.data.buffer);
  let hasAlpha = false;
  for (let i = 3; i < bytes.length; i += 4) {
    if (bytes[i] < 255) {
      hasAlpha = true;
      break;
    }
  }

  return {
    width,
    height,
    formatLabel: "Embedded Texture",
    bitDepth: 8,
    hasAlpha,
    pixelFormat: "rgba8",
    colorSpace: tex.colorSpace === THREE.SRGBColorSpace ? "srgb" : "linear",
    originalChannels: hasAlpha ? 4 : 3,
    data: bytes,
    sourceName: tex.name || fallbackName,
    sourcePath: tex.userData?.sourcePath,
  };
}

function attachCutoutIfNeeded(standIn: THREE.Material, original: THREE.MeshStandardMaterial) {
  if (!(original.alphaTest > 0)) return;
  const source = original.alphaMap || original.map;
  if (!source) return;
  if (source.matrixAutoUpdate) source.updateMatrix();
  const state = getMegaViewShaderState(standIn);
  standIn.defines = { ...(standIn.defines || {}), USE_UV: "" };
  state.cutout = {
    cutoutMap: { value: source },
    cutoutUv: { value: source.matrix },
    cutoutTest: { value: original.alphaTest },
    channel: original.alphaMap ? "g" : "a",
  };
  installMegaViewShader(standIn);
}

function texDisplayName(tex?: THREE.Texture | null): string | null {
  if (!tex) return null;
  return (tex.userData?.fileName as string | undefined) || tex.name || null;
}

/**
 * Renders a single channel (r/g/b/a) of a packed or grayscale PBR texture as pure grayscale
 * in inspection channels (Roughness / Metalness / AO), optionally inverting (1 - v) for Smoothness.
 */
function createSingleChannelInspectionMaterial(
  tex: THREE.Texture,
  chIdx: number,
  invert: boolean,
  original: THREE.MeshStandardMaterial
): THREE.ShaderMaterial {
  if (tex.matrixAutoUpdate) tex.updateMatrix();
  const mat = new THREE.ShaderMaterial({
    side: original.side,
    uniforms: {
      uMap: { value: tex },
      uUvTransform: { value: tex.matrix },
      uCh: { value: chIdx },
      uInv: { value: invert ? 1 : 0 },
    },
    vertexShader: `
      uniform mat3 uUvTransform;
      varying vec2 vUv;
      #include <common>
      #include <skinning_pars_vertex>
      void main() {
        vUv = (uUvTransform * vec3(uv, 1.0)).xy;
        #include <skinbase_vertex>
        #include <begin_vertex>
        #include <skinning_vertex>
        #include <project_vertex>
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform int uCh;
      uniform int uInv;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float v = (uCh == 0) ? t.r : (uCh == 1) ? t.g : (uCh == 2) ? t.b : t.a;
        if (uInv == 1) v = 1.0 - v;
        gl_FragColor = vec4(vec3(v), 1.0);
        #include <dithering_fragment>
      }
    `,
  });
  return mat;
}

export class ShadingController {
  private root: THREE.Object3D | null = null;
  private originalByMesh = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private standinCache = new Map<string, THREE.Material>();
  private hiddenMaterials = new Set<string>();
  private mode: ShadingMode = "full_pbr";
  private xray = false;
  private wirePrepared = false;
  private translucent = new Set<THREE.Material>();

  public wireUniforms: WireUniforms;
  public xrayUniforms: XrayUniforms;

  constructor(wireUniforms: WireUniforms, xrayUniforms: XrayUniforms) {
    this.wireUniforms = wireUniforms;
    this.xrayUniforms = xrayUniforms;
  }

  public bindRoot(root: THREE.Object3D) {
    this.clearCache();
    this.root = root;
    this.wirePrepared = false;
    this.hiddenMaterials.clear();

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
      this.originalByMesh.set(mesh, mesh.material);
      mesh.layers.enable(MODEL_LAYER);
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) {
        if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          ensureMaterialPackingMeta(m as THREE.MeshStandardMaterial);
        }
      }
    });
  }

  public setWireframeEnabled(enabled: boolean) {
    if (enabled && this.root && !this.wirePrepared) {
      prepareBarycentricGeometry(this.root);
      this.wirePrepared = true;
      for (const mat of this.allOriginalMaterials()) {
        attachWireToMaterial(mat, this.wireUniforms);
      }
      this.clearStandinCache();
      this.apply();
    }
  }

  public setMode(mode: ShadingMode, xray: boolean) {
    this.mode = mode;
    this.xray = xray;
    this.apply();
  }

  public get isTranslucent() {
    return this.translucent.size > 0;
  }

  public render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    if (this.isTranslucent) {
      renderTranslucent(renderer, scene, camera, [...this.translucent], this.xrayUniforms);
    } else {
      renderer.render(scene, camera);
    }
  }

  public setMaterialHidden(uuid: string, hidden: boolean) {
    if (hidden) this.hiddenMaterials.add(uuid);
    else this.hiddenMaterials.delete(uuid);
    this.apply();
  }

  public invalidateMaterialStandins() {
    this.clearStandinCache();
    this.apply();
  }

  public getMaterialByUuid(uuid: string): THREE.MeshStandardMaterial | null {
    for (const m of this.allOriginalMaterials()) {
      if (m.uuid === uuid && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        return m as THREE.MeshStandardMaterial;
      }
    }
    return null;
  }

  private allOriginalMaterials(): Set<THREE.Material> {
    const out = new Set<THREE.Material>();
    for (const entry of this.originalByMesh.values()) {
      for (const m of Array.isArray(entry) ? entry : [entry]) {
        if (m) out.add(m);
      }
    }
    return out;
  }

  public apply() {
    if (!this.root) return;

    this.translucent.clear();
    for (const [mesh, origEntry] of this.originalByMesh.entries()) {
      // A luz atravessa o que é translúcido.
      mesh.receiveShadow = !this.xray;
      const resolveOne = (orig: THREE.Material): THREE.Material => {
        if (!orig) return orig;
        if (this.hiddenMaterials.has(orig.uuid)) {
          const hKey = `${orig.uuid}|hidden`;
          let blank = this.standinCache.get(hKey);
          if (!blank) {
            blank = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
            this.standinCache.set(hKey, blank);
          }
          return blank;
        }

        if (this.mode === "full_pbr" && !this.xray) {
          if (this.wirePrepared) attachWireToMaterial(orig, this.wireUniforms);
          return orig;
        }

        const key = `${orig.uuid}|${this.mode}|${this.xray}`;
        let built = this.standinCache.get(key);
        if (!built) {
          const std = orig as THREE.MeshStandardMaterial;
          built = this.mode === "full_pbr" ? clonePbrMaterial(std) : this.buildStandin(std, this.mode);
          if (this.xray) makeTranslucent(built, this.xrayUniforms);
          this.standinCache.set(key, built);
        }
        if (this.wirePrepared) attachWireToMaterial(built, this.wireUniforms);
        if (this.xray) this.translucent.add(built);
        return built;
      };

      mesh.material = Array.isArray(origEntry)
        ? origEntry.map(resolveOne)
        : resolveOne(origEntry);
    }
  }

  private buildStandin(mat: THREE.MeshStandardMaterial, mode: ShadingMode): THREE.Material {
    if (mode === "unlit") {
      return new THREE.MeshBasicMaterial({
        map: mat.map || null,
        color: mat.map ? 0xffffff : mat.color ? mat.color.clone() : 0xcccccc,
        alphaMap: mat.alphaMap || null,
        alphaTest: mat.alphaTest,
        transparent: mat.transparent,
        opacity: mat.opacity,
        side: mat.side,
        vertexColors: mat.vertexColors,
        toneMapped: false,
      });
    }

    if (mode === "clay") {
      const clay = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0x9ca3af),
        roughness: 0.78,
        metalness: 0.04,
        side: mat.side,
      });
      attachCutoutIfNeeded(clay, mat);
      installMegaViewShader(clay);
      return clay;
    }

    if (mode === "normal_geom") {
      const nm = new THREE.MeshNormalMaterial({ side: mat.side });
      attachCutoutIfNeeded(nm, mat);
      return nm;
    }

    if (mode === "uv_checker") {
      const uvm = new THREE.MeshBasicMaterial({
        map: getUvCheckerTexture(),
        side: mat.side,
        toneMapped: false,
      });
      attachCutoutIfNeeded(uvm, mat);
      return uvm;
    }

    const meta = ensureMaterialPackingMeta(mat);

    if (mode === "roughness" || mode === "metalness" || mode === "ao") {
      const slotTex =
        mode === "roughness"
          ? mat.roughnessMap || meta.packedTexture
          : mode === "metalness"
            ? mat.metalnessMap || meta.packedTexture
            : mat.aoMap || meta.packedTexture;

      if (slotTex) {
        const sharedRoMet =
          Boolean(mat.roughnessMap && mat.metalnessMap) &&
          (mat.roughnessMap === mat.metalnessMap ||
            Boolean(
              mat.roughnessMap?.source && mat.roughnessMap.source === mat.metalnessMap?.source
            ));
        const isPacked =
          meta.preset !== "separate" || meta.packedTexture !== null || sharedRoMet;
        const ch = !isPacked
          ? "r"
          : mode === "roughness"
            ? meta.mapping.roughness === "none"
              ? "g"
              : meta.mapping.roughness
            : mode === "metalness"
              ? meta.mapping.metalness === "none"
                ? "b"
                : meta.mapping.metalness
              : meta.mapping.ao === "none"
                ? "r"
                : meta.mapping.ao;
        const invert = mode === "roughness" && meta.mapping.invertRoughness;
        return createSingleChannelInspectionMaterial(slotTex, channelIndex(ch), invert, mat);
      }

      const val =
        mode === "roughness" ? (mat.roughness ?? 1) : mode === "metalness" ? (mat.metalness ?? 0) : 1;
      const scalarMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(val, val, val),
        side: mat.side,
        toneMapped: false,
      });
      attachCutoutIfNeeded(scalarMat, mat);
      return scalarMat;
    }

    // albedo | normal | emissive | opacity
    let tex: THREE.Texture | null = null;
    let fallback = new THREE.Color(0xcccccc);
    if (mode === "normal") {
      tex = mat.normalMap || null;
      fallback = new THREE.Color(0.5, 0.5, 1.0);
    } else if (mode === "emissive") {
      tex = mat.emissiveMap || null;
      fallback = mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000);
    } else if (mode === "opacity") {
      tex = mat.alphaMap || null;
      const op = mat.opacity ?? 1;
      fallback = new THREE.Color(op, op, op);
    }

    const out = new THREE.MeshBasicMaterial({
      map: tex,
      color: tex ? 0xffffff : fallback,
      side: mat.side,
      toneMapped: false,
    });
    attachCutoutIfNeeded(out, mat);
    return out;
  }

  public summarizeMaterials(): MaterialSummary[] {
    if (!this.root) return [];
    const counts = new Map<string, number>();
    const matMap = new Map<string, THREE.MeshStandardMaterial>();

    for (const [mesh, origEntry] of this.originalByMesh.entries()) {
      const list = Array.isArray(origEntry) ? origEntry : [origEntry];
      const g = mesh.geometry;
      const totalTris = g?.index
        ? g.index.count / 3
        : (g?.attributes?.position?.count ?? 0) / 3;
      const groups = g?.groups?.length ? g.groups : null;

      list.forEach((m, idx) => {
        if (!m) return;
        matMap.set(m.uuid, m as THREE.MeshStandardMaterial);
        const tris = groups
          ? groups
              .filter((gr) => (gr.materialIndex ?? 0) === idx)
              .reduce((acc, gr) => acc + gr.count / 3, 0)
          : totalTris / list.length;
        counts.set(m.uuid, (counts.get(m.uuid) ?? 0) + tris);
      });
    }

    const out: MaterialSummary[] = [];
    for (const [uuid, mat] of matMap.entries()) {
      const meta: MaterialPackingMeta = ensureMaterialPackingMeta(mat);
      const warnings: string[] = [];
      if (mat.userData?.deadVertexColors) {
        warnings.push("Vertex colors zeradas ignoradas");
      }
      if (mat.transparent && (mat.opacity ?? 1) >= 1 && !mat.alphaMap && !mat.map && !mat.alphaTest) {
        warnings.push("Blend sem fonte Alpha");
      }

      const slots: MaterialSlotSummary[] = [
        {
          kind: "albedo",
          label: "Albedo",
          textureName: texDisplayName(mat.map) || (mat.map ? "BaseColor" : null),
          texturePath: meta.slotPaths.albedo || mat.map?.userData?.sourcePath || null,
          thumbUrl: makeThumbDataUrl(mat.map),
          hasTexture: !!mat.map,
        },
        {
          kind: "normal",
          label: `Normal · ${meta.normalConvention === "directx" ? "DX" : "GL"}`,
          textureName: texDisplayName(mat.normalMap) || (mat.normalMap ? "NormalMap" : null),
          texturePath: meta.slotPaths.normal || mat.normalMap?.userData?.sourcePath || null,
          thumbUrl: makeThumbDataUrl(mat.normalMap),
          hasTexture: !!mat.normalMap,
        },
      ];

      const packedTex = meta.packedTexture || (meta.preset !== "separate" ? mat.roughnessMap : null);
      const showPackedSlot = Boolean(packedTex) || meta.preset !== "separate";
      if (showPackedSlot) {
        slots.push({
          kind: "packed",
          label: packedTex
            ? `${PACKING_PRESETS[meta.preset].badge} · R/G/B`
            : PACKING_PRESETS[meta.preset].badge,
          textureName: packedTex ? texDisplayName(packedTex) || "PackedMap" : null,
          texturePath: packedTex ? meta.slotPaths.packed || packedTex.userData?.sourcePath || null : null,
          thumbUrl: makeThumbDataUrl(packedTex),
          hasTexture: Boolean(packedTex),
        });
      } else {
        slots.push(
          {
            kind: "roughness",
            label: "Roughness",
            textureName: texDisplayName(mat.roughnessMap) || (mat.roughnessMap ? "Roughness" : null),
            texturePath: meta.slotPaths.roughness || mat.roughnessMap?.userData?.sourcePath || null,
            thumbUrl: makeThumbDataUrl(mat.roughnessMap),
            hasTexture: !!mat.roughnessMap,
          },
          {
            kind: "metalness",
            label: "Metalness",
            textureName: texDisplayName(mat.metalnessMap) || (mat.metalnessMap ? "Metalness" : null),
            texturePath: meta.slotPaths.metalness || mat.metalnessMap?.userData?.sourcePath || null,
            thumbUrl: makeThumbDataUrl(mat.metalnessMap),
            hasTexture: !!mat.metalnessMap,
          },
          {
            kind: "ao",
            label: "Ambient Occlusion",
            textureName: texDisplayName(mat.aoMap) || (mat.aoMap ? "AO" : null),
            texturePath: meta.slotPaths.ao || mat.aoMap?.userData?.sourcePath || null,
            thumbUrl: makeThumbDataUrl(mat.aoMap),
            hasTexture: !!mat.aoMap,
          }
        );
      }

      if (mat.emissiveMap) {
        slots.push({
          kind: "emissive",
          label: "Emissive",
          textureName: texDisplayName(mat.emissiveMap) || "Emissive",
          texturePath: meta.slotPaths.emissive || mat.emissiveMap.userData?.sourcePath || null,
          thumbUrl: makeThumbDataUrl(mat.emissiveMap),
          hasTexture: true,
        });
      }

      if (mat.alphaMap) {
        slots.push({
          kind: "opacity",
          label: "Opacity",
          textureName: texDisplayName(mat.alphaMap) || "Alpha",
          texturePath: meta.slotPaths.opacity || mat.alphaMap.userData?.sourcePath || null,
          thumbUrl: makeThumbDataUrl(mat.alphaMap),
          hasTexture: true,
        });
      }

      out.push({
        uuid,
        name: mat.name || "Material Sem Nome",
        triangles: Math.round(counts.get(uuid) ?? 0),
        colorHex: mat.color ? `#${mat.color.getHexString()}` : "#cccccc",
        packingPreset: meta.preset as PackingPresetId,
        mapping: { ...meta.mapping },
        normalConvention: meta.normalConvention,
        autoDetectedPacking: meta.autoDetected,
        hidden: this.hiddenMaterials.has(uuid),
        warnings,
        slots,
      });
    }

    return out;
  }

  public getSlotTexture(
    materialUuid: string,
    slotKind: MaterialSlotSummary["kind"]
  ): THREE.Texture | null {
    const mat = this.getMaterialByUuid(materialUuid);
    if (!mat) return null;
    const meta = ensureMaterialPackingMeta(mat);
    switch (slotKind) {
      case "albedo":
        return mat.map || null;
      case "normal":
        return mat.normalMap || null;
      case "packed":
        return meta.packedTexture || mat.roughnessMap || mat.aoMap || null;
      case "roughness":
        return mat.roughnessMap || null;
      case "metalness":
        return mat.metalnessMap || null;
      case "ao":
        return mat.aoMap || null;
      case "emissive":
        return mat.emissiveMap || null;
      case "opacity":
        return mat.alphaMap || null;
    }
  }

  private clearStandinCache() {
    const keep = new Set<THREE.Texture>();
    if (sharedUvChecker) keep.add(sharedUvChecker);
    for (const m of this.allOriginalMaterials()) {
      for (const v of Object.values(m)) {
        if (v && typeof v === "object" && (v as THREE.Texture).isTexture) {
          keep.add(v as THREE.Texture);
        }
      }
    }
    releaseMaterials(this.standinCache.values(), keep);
    this.standinCache.clear();
  }

  public clearCache() {
    this.clearStandinCache();
    this.originalByMesh.clear();
    this.root = null;
  }
}
