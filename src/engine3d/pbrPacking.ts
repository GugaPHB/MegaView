import * as THREE from "three";
import {
  channelIndex,
  detectPackingPresetFromName,
  PACKING_PRESETS,
  tokenizeTextureStem,
} from "../lib/packingPresets";
import { fetchDecodedImage, megaviewUrl } from "../lib/protocol";
import type {
  ChannelMapping,
  MaterialSlotKind,
  NormalConvention,
  PackingPresetId,
  TextureCandidate,
} from "../types/megaview";
import { getMegaViewShaderState, installMegaViewShader, type SwizzleUniforms } from "./shaderHooks";

export interface MaterialPackingMeta {
  preset: PackingPresetId;
  mapping: ChannelMapping;
  normalConvention: NormalConvention;
  autoDetected: boolean;
  packedTexture: THREE.Texture | null;
  slotPaths: Partial<Record<MaterialSlotKind, string>>;
}

export type LooseRole = MaterialSlotKind;

const SRGB_ROLES = new Set<LooseRole>(["albedo", "emissive"]);
const RUST_DECODED_EXTS = /\.(tga|dds|psd|exr|hdr|tif|tiff|ktx2)$/i;

const ALBEDO_TOKS = new Set(["albedo", "basecolor", "diffuse", "diff", "bc", "col", "color"]);
const NORMAL_TOKS = new Set(["normal", "nrm", "nor"]);
const ROUGH_TOKS = new Set(["rough", "roughness", "rgh", "gloss", "glossiness", "smoothness"]);
const METAL_TOKS = new Set(["metal", "metallic", "metalness", "met", "mtl"]);
const AO_TOKS = new Set(["ao", "occ", "occlusion", "ambientocclusion"]);
const EMISSIVE_TOKS = new Set(["emissive", "emis", "emit", "glow"]);
const OPACITY_TOKS = new Set(["opacity", "alpha", "opac"]);

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() || p;
}

function sameTextureSource(a?: THREE.Texture | null, b?: THREE.Texture | null): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return Boolean(a.source && b.source && a.source === b.source);
}

export function detectLooseRole(fileName: string): LooseRole | null {
  const tokens = tokenizeTextureStem(fileName);
  if (tokens.length === 0) return null;

  const last = tokens[tokens.length - 1];
  const prev = tokens.length >= 2 ? tokens[tokens.length - 2] : "";

  // 1. Explicit non-packed single-role tails (prevents e.g. T_Char_Arm_BaseColor matching ARM)
  if (ALBEDO_TOKS.has(last) || (prev === "base" && last === "color")) return "albedo";
  if (NORMAL_TOKS.has(last) || (prev === "normal" && last === "map")) return "normal";
  if (EMISSIVE_TOKS.has(last)) return "emissive";
  if (OPACITY_TOKS.has(last) || ((prev === "alpha" || prev === "opacity") && last === "mask")) {
    return "opacity";
  }

  // 2. Multi-channel packed maps (ORM, ARM, RMA, MRAO, MetallicRoughness, MaskMap, etc.)
  if (detectPackingPresetFromName(fileName) !== "separate") {
    return "packed";
  }

  // 3. Explicit single-letter tails (e.g. _D, _N, _R, _M, _E, _A, _O)
  if (last === "d") return "albedo";
  if (last === "n") return "normal";
  if (last === "r") return "roughness";
  if (last === "m") return "metalness";
  if (last === "o") return "ao";
  if (last === "e") return "emissive";
  if (last === "a") return "opacity";

  // 4. Scan tokens back-to-front for standalone role keywords
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i];
    if (ROUGH_TOKS.has(t)) return "roughness";
    if (METAL_TOKS.has(t)) return "metalness";
    if (AO_TOKS.has(t)) return "ao";
    if (NORMAL_TOKS.has(t)) return "normal";
    if (EMISSIVE_TOKS.has(t)) return "emissive";
    if (OPACITY_TOKS.has(t)) return "opacity";
    if (ALBEDO_TOKS.has(t)) return "albedo";
  }

  return null;
}

export function detectNormalConvention(name: string): NormalConvention {
  if (/(^|[-_. ])(dx|directx|normaldx|nrm[-_.]?dx|n[-_.]?dx)([-_. ]|$)/i.test(name)) {
    return "directx";
  }
  return "opengl";
}

function stripAssetAnchor(raw: string): string {
  const tokens = tokenizeTextureStem(raw);
  const roleDrop = new Set([
    ...ALBEDO_TOKS,
    ...NORMAL_TOKS,
    ...ROUGH_TOKS,
    ...METAL_TOKS,
    ...AO_TOKS,
    ...EMISSIVE_TOKS,
    ...OPACITY_TOKS,
    "orm",
    "aorm",
    "ormh",
    "ormt",
    "orma",
    "arm",
    "rma",
    "rmao",
    "mrao",
    "mra",
    "mro",
    "mr",
    "maskmap",
    "mask",
    "map",
    "mods",
    "packed",
    "pbrmask",
    "comp",
    "occlusionroughnessmetallic",
    "occlusionroughnessmetalness",
    "metallicroughness",
    "metalrough",
    "d",
    "n",
    "r",
    "m",
    "o",
    "e",
    "a",
    "base",
    "color",
  ]);
  const clean = [...tokens];
  while (clean.length > 1 && roleDrop.has(clean[clean.length - 1])) {
    clean.pop();
  }
  if (clean.length > 1 && /^(t|tex|tx|m|mi|mat|sm|sk)$/.test(clean[0])) {
    clean.shift();
  }
  return clean.join("");
}

function scoreStemAgainstAnchor(fileAnchor: string, targetAnchor: string): number {
  if (!fileAnchor || !targetAnchor) return 0;
  if (fileAnchor === targetAnchor) return 1.0;
  if (fileAnchor.startsWith(targetAnchor) || targetAnchor.startsWith(fileAnchor)) return 0.75;
  if (fileAnchor.includes(targetAnchor) || targetAnchor.includes(fileAnchor)) return 0.45;
  return 0;
}

function candidateAffinity(
  candAnchor: string,
  relPath: string,
  anchors: { albedo: string; normal: string; mat: string; model: string }
): number {
  let score = 0;
  score += Math.round(scoreStemAgainstAnchor(candAnchor, anchors.albedo) * 25);
  score += Math.round(scoreStemAgainstAnchor(candAnchor, anchors.normal) * 20);
  score += Math.round(scoreStemAgainstAnchor(candAnchor, anchors.mat) * 12);
  score += Math.round(scoreStemAgainstAnchor(candAnchor, anchors.model) * 5);
  if (score > 0 && !relPath.startsWith("..")) {
    score += 2;
  }
  return score;
}

export async function loadThreeTextureFromPath(
  filePath: string,
  srgb: boolean,
  flipY = true
): Promise<THREE.Texture> {
  if (RUST_DECODED_EXTS.test(filePath)) {
    const decoded = await fetchDecodedImage(filePath);
    let data: Uint8Array;
    if (decoded.pixelFormat === "rgba32f" && decoded.data instanceof Float32Array) {
      data = new Uint8Array(decoded.width * decoded.height * 4);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.round(Math.min(1, Math.max(0, decoded.data[i])) * 255);
      }
    } else {
      data = decoded.data as Uint8Array;
    }
    const tex = new THREE.DataTexture(
      data,
      decoded.width,
      decoded.height,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    tex.name = decoded.sourceName;
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.flipY = flipY;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    tex.userData.sourcePath = filePath;
    tex.userData.fileName = decoded.sourceName;
    return tex;
  }

  const url = megaviewUrl("raw", filePath);
  const tex = await new THREE.TextureLoader().loadAsync(url);
  tex.name = baseName(filePath);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.flipY = flipY;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  tex.userData.sourcePath = filePath;
  tex.userData.fileName = tex.name;
  return tex;
}

function textureDisplayName(tex?: THREE.Texture | null): string {
  if (!tex) return "";
  return (tex.userData?.fileName as string | undefined) || tex.name || "";
}

export function ensureMaterialPackingMeta(mat: THREE.MeshStandardMaterial): MaterialPackingMeta {
  if (mat.userData.mvPacking) {
    return mat.userData.mvPacking as MaterialPackingMeta;
  }

  let preset: PackingPresetId = "separate";
  let autoDetected = false;
  let packedTexture: THREE.Texture | null = null;
  let invertGloss = false;

  const roughTex = mat.roughnessMap;
  const metalTex = mat.metalnessMap;
  const aoTex = mat.aoMap;

  if (roughTex) {
    const rName = textureDisplayName(roughTex);
    const byName = detectPackingPresetFromName(rName);
    if (byName !== "separate") {
      preset = byName;
      autoDetected = true;
      packedTexture = roughTex;
    } else if (sameTextureSource(roughTex, metalTex)) {
      preset = sameTextureSource(aoTex, roughTex) ? "unreal_orm" : "gltf_mr";
      autoDetected = true;
      packedTexture = roughTex;
    } else if (/(gloss|smooth)/i.test(rName)) {
      preset = "custom";
      autoDetected = true;
      invertGloss = true;
    }
  } else if (metalTex) {
    const byName = detectPackingPresetFromName(textureDisplayName(metalTex));
    if (byName !== "separate") {
      preset = byName;
      autoDetected = true;
      packedTexture = metalTex;
    }
  } else if (aoTex) {
    const byName = detectPackingPresetFromName(textureDisplayName(aoTex));
    if (byName !== "separate") {
      preset = byName;
      autoDetected = true;
      packedTexture = aoTex;
    }
  }

  // Classify deferred FBX specularMap if present and slots are still empty
  const specTex = mat.userData.fbxSpecularMap as THREE.Texture | undefined;
  if (specTex && !packedTexture && !mat.roughnessMap && !mat.metalnessMap) {
    const sName = textureDisplayName(specTex);
    const specPreset = detectPackingPresetFromName(sName);
    if (specPreset !== "separate") {
      preset = specPreset;
      autoDetected = true;
      packedTexture = specTex;
      delete mat.userData.fbxSpecularMap;
    } else {
      const sRole = detectLooseRole(sName);
      if (sRole === "roughness") {
        mat.roughnessMap = specTex;
        mat.roughness = 1;
        if (/(gloss|smooth)/i.test(sName)) {
          preset = "custom";
          invertGloss = true;
          autoDetected = true;
        }
        delete mat.userData.fbxSpecularMap;
      } else if (sRole === "metalness") {
        mat.metalnessMap = specTex;
        mat.metalness = 1;
        delete mat.userData.fbxSpecularMap;
      }
    }
  }

  if (mat.metalnessMap && mat.metalness === 0) mat.metalness = 1;
  if (mat.roughnessMap && mat.roughness === 0) mat.roughness = 1;

  const baseMapping: ChannelMapping =
    preset === "custom"
      ? { ao: "r", roughness: "g", metalness: "b", invertRoughness: invertGloss }
      : { ...PACKING_PRESETS[preset].mapping };

  const normalName = textureDisplayName(mat.normalMap);
  const normalConvention = detectNormalConvention(normalName);

  const meta: MaterialPackingMeta = {
    preset,
    mapping: baseMapping,
    normalConvention,
    autoDetected,
    packedTexture,
    slotPaths: {},
  };

  if (mat.map?.userData?.sourcePath) meta.slotPaths.albedo = mat.map.userData.sourcePath;
  if (mat.normalMap?.userData?.sourcePath) meta.slotPaths.normal = mat.normalMap.userData.sourcePath;
  if (packedTexture?.userData?.sourcePath) meta.slotPaths.packed = packedTexture.userData.sourcePath;
  if (mat.roughnessMap?.userData?.sourcePath) meta.slotPaths.roughness = mat.roughnessMap.userData.sourcePath;
  if (mat.metalnessMap?.userData?.sourcePath) meta.slotPaths.metalness = mat.metalnessMap.userData.sourcePath;
  if (mat.aoMap?.userData?.sourcePath) meta.slotPaths.ao = mat.aoMap.userData.sourcePath;
  if (mat.emissiveMap?.userData?.sourcePath) meta.slotPaths.emissive = mat.emissiveMap.userData.sourcePath;
  if (mat.alphaMap?.userData?.sourcePath) meta.slotPaths.opacity = mat.alphaMap.userData.sourcePath;

  mat.userData.mvPacking = meta;
  applyPackingSwizzleToMaterial(mat);
  applyNormalConventionToMaterial(mat, normalConvention);
  return meta;
}

export function applyNormalConventionToMaterial(
  mat: THREE.MeshStandardMaterial,
  convention: NormalConvention
) {
  const meta = mat.userData.mvPacking as MaterialPackingMeta | undefined;
  if (meta) meta.normalConvention = convention;
  if (!mat.normalScale) mat.normalScale = new THREE.Vector2(1, 1);
  const absY = Math.abs(mat.normalScale.y) || 1;
  mat.normalScale.y = convention === "directx" ? -absY : absY;
}

export function applyPackingSwizzleToMaterial(mat: THREE.MeshStandardMaterial) {
  const meta = ensureMaterialPackingMeta(mat);
  const shaderState = getMegaViewShaderState(mat);

  if (!shaderState.swizzle) {
    const uniforms: SwizzleUniforms = {
      uMvAoCh: { value: 0 },
      uMvRoughnessCh: { value: 1 },
      uMvRoughnessInv: { value: 0 },
      uMvMetalnessCh: { value: 2 },
    };
    shaderState.swizzle = uniforms;
    installMegaViewShader(mat);
    mat.needsUpdate = true;
  }

  const m = meta.mapping;
  const sharedRoMet = sameTextureSource(mat.roughnessMap, mat.metalnessMap);
  const isPackedOrCustom =
    meta.preset !== "separate" || meta.packedTexture !== null || sharedRoMet;

  if (isPackedOrCustom) {
    shaderState.swizzle.uMvAoCh.value = m.ao === "none" ? 0 : channelIndex(m.ao);
    shaderState.swizzle.uMvRoughnessCh.value =
      m.roughness === "none" ? 1 : channelIndex(m.roughness);
    shaderState.swizzle.uMvRoughnessInv.value = m.invertRoughness ? 1 : 0;
    shaderState.swizzle.uMvMetalnessCh.value =
      m.metalness === "none" ? 2 : channelIndex(m.metalness);

    if (meta.packedTexture) {
      meta.packedTexture.colorSpace = THREE.NoColorSpace;
      if (m.ao !== "none") {
        mat.aoMap = meta.packedTexture;
        mat.aoMapIntensity = 1;
      } else if (mat.aoMap === meta.packedTexture) {
        mat.aoMap = null;
      }

      if (m.roughness !== "none") {
        mat.roughnessMap = meta.packedTexture;
        mat.roughness = 1;
      } else if (mat.roughnessMap === meta.packedTexture) {
        mat.roughnessMap = null;
      }

      if (m.metalness !== "none") {
        mat.metalnessMap = meta.packedTexture;
        mat.metalness = 1;
      } else if (mat.metalnessMap === meta.packedTexture) {
        mat.metalnessMap = null;
      }
      mat.needsUpdate = true;
    }
  } else {
    // Separate per-slot grayscale maps may be R8 single-channel or RGB grayscale: read R (0)
    shaderState.swizzle.uMvAoCh.value = 0;
    shaderState.swizzle.uMvRoughnessCh.value = 0;
    shaderState.swizzle.uMvRoughnessInv.value = m.invertRoughness ? 1 : 0;
    shaderState.swizzle.uMvMetalnessCh.value = 0;
  }

  if (mat.metalnessMap && mat.metalness === 0) mat.metalness = 1;
  if (mat.roughnessMap && mat.roughness === 0) mat.roughness = 1;
}

export function setMaterialPackingPreset(
  mat: THREE.MeshStandardMaterial,
  preset: PackingPresetId,
  customMapping?: ChannelMapping
) {
  const meta = ensureMaterialPackingMeta(mat);
  const prevPacked = meta.packedTexture;
  meta.preset = preset;
  meta.autoDetected = false;
  meta.mapping = customMapping
    ? { ...customMapping }
    : { ...PACKING_PRESETS[preset].mapping };

  if (preset === "separate") {
    meta.packedTexture = null;
    if (prevPacked) {
      if (mat.aoMap === prevPacked) mat.aoMap = null;
      if (mat.roughnessMap === prevPacked) {
        mat.roughnessMap = null;
        mat.roughness = 0.6;
      }
      if (mat.metalnessMap === prevPacked) {
        mat.metalnessMap = null;
        mat.metalness = 0;
      }
      mat.needsUpdate = true;
    }
  } else if (!meta.packedTexture) {
    meta.packedTexture = mat.roughnessMap || mat.metalnessMap || mat.aoMap || null;
  }
  applyPackingSwizzleToMaterial(mat);
}

export async function assignTextureFileToMaterial(
  mat: THREE.MeshStandardMaterial,
  slotKind: MaterialSlotKind,
  filePath: string
): Promise<void> {
  const existing = mat.map || mat.normalMap || mat.roughnessMap || mat.aoMap;
  const flipY = existing ? existing.flipY : true;
  const srgb = slotKind === "albedo" || slotKind === "emissive";
  const tex = await loadThreeTextureFromPath(filePath, srgb, flipY);
  const meta = ensureMaterialPackingMeta(mat);

  switch (slotKind) {
    case "albedo":
      mat.map = tex;
      mat.color.setRGB(1, 1, 1);
      meta.slotPaths.albedo = filePath;
      break;
    case "normal":
      mat.normalMap = tex;
      meta.slotPaths.normal = filePath;
      applyNormalConventionToMaterial(mat, detectNormalConvention(tex.name));
      break;
    case "packed": {
      if (meta.preset === "separate") {
        const detected = detectPackingPresetFromName(tex.name);
        meta.preset = detected === "separate" ? "unreal_orm" : detected;
        meta.mapping = { ...PACKING_PRESETS[meta.preset].mapping };
        meta.autoDetected = detected !== "separate";
      } else {
        meta.autoDetected = false;
      }
      meta.packedTexture = tex;
      meta.slotPaths.packed = filePath;
      applyPackingSwizzleToMaterial(mat);
      break;
    }
    case "roughness":
      mat.roughnessMap = tex;
      mat.roughness = 1;
      if (meta.preset !== "custom") meta.preset = "separate";
      meta.packedTexture = null;
      meta.mapping.invertRoughness = /(gloss|smooth)/i.test(tex.name);
      meta.slotPaths.roughness = filePath;
      applyPackingSwizzleToMaterial(mat);
      break;
    case "metalness":
      mat.metalnessMap = tex;
      mat.metalness = 1;
      meta.packedTexture = null;
      meta.slotPaths.metalness = filePath;
      applyPackingSwizzleToMaterial(mat);
      break;
    case "ao":
      mat.aoMap = tex;
      mat.aoMapIntensity = 1;
      meta.slotPaths.ao = filePath;
      applyPackingSwizzleToMaterial(mat);
      break;
    case "emissive":
      mat.emissiveMap = tex;
      if (mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) {
        mat.emissive.setRGB(1, 1, 1);
      }
      meta.slotPaths.emissive = filePath;
      break;
    case "opacity":
      mat.alphaMap = tex;
      mat.transparent = true;
      meta.slotPaths.opacity = filePath;
      break;
  }

  mat.needsUpdate = true;
}

export function clearTextureSlotOnMaterial(
  mat: THREE.MeshStandardMaterial,
  slotKind: MaterialSlotKind
): void {
  const meta = ensureMaterialPackingMeta(mat);
  switch (slotKind) {
    case "albedo":
      mat.map = null;
      break;
    case "normal":
      mat.normalMap = null;
      break;
    case "packed": {
      const prev = meta.packedTexture;
      meta.packedTexture = null;
      if (prev) {
        if (mat.aoMap === prev) mat.aoMap = null;
        if (mat.roughnessMap === prev) {
          mat.roughnessMap = null;
          mat.roughness = 0.6;
        }
        if (mat.metalnessMap === prev) {
          mat.metalnessMap = null;
          mat.metalness = 0;
        }
      } else {
        mat.aoMap = null;
        mat.roughnessMap = null;
        mat.metalnessMap = null;
        mat.roughness = 0.6;
        mat.metalness = 0;
      }
      break;
    }
    case "roughness":
      mat.roughnessMap = null;
      mat.roughness = 0.6;
      break;
    case "metalness":
      mat.metalnessMap = null;
      mat.metalness = 0;
      break;
    case "ao":
      mat.aoMap = null;
      break;
    case "emissive":
      mat.emissiveMap = null;
      break;
    case "opacity":
      mat.alphaMap = null;
      mat.transparent = false;
      break;
  }
  delete meta.slotPaths[slotKind];
  applyPackingSwizzleToMaterial(mat);
  mat.needsUpdate = true;
}

/**
 * Scans loose textures in the model folder, subfolders, and parent Textures/ folders
 * and automatically binds missing PBR maps, including Unreal ORM, ARM, RMA, MRAO, and Unity Mask maps.
 */
export async function scanAndApplySiblingTextures(
  root: THREE.Object3D,
  candidates: TextureCandidate[],
  modelName: string
): Promise<number> {
  const pool = candidates
    .map((c) => ({
      ...c,
      role: detectLooseRole(c.name),
      anchor: stripAssetAnchor(c.name),
    }))
    .filter(
      (c): c is TextureCandidate & { role: LooseRole; anchor: string } => c.role !== null
    );

  const materials = new Set<THREE.MeshStandardMaterial>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of list) {
      if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        materials.add(m as THREE.MeshStandardMaterial);
      }
    }
  });

  if (!pool.length || !materials.size) {
    for (const m of materials) ensureMaterialPackingMeta(m);
    return 0;
  }

  const modelAnchor = stripAssetAnchor(modelName);
  const texCache = new Map<string, Promise<THREE.Texture>>();
  const loadCached = (filePath: string, srgb: boolean, flipY: boolean) => {
    const key = `${filePath}|${srgb}|${flipY}`;
    if (!texCache.has(key)) {
      texCache.set(key, loadThreeTextureFromPath(filePath, srgb, flipY));
    }
    return texCache.get(key)!;
  };

  let applied = 0;

  for (const mat of materials) {
    const existingTex = mat.map || mat.normalMap || mat.roughnessMap || mat.aoMap;
    const flipY = existingTex ? existingTex.flipY : true;
    const meta = ensureMaterialPackingMeta(mat);

    const anchors = {
      albedo: mat.map ? stripAssetAnchor(textureDisplayName(mat.map)) : "",
      normal: mat.normalMap ? stripAssetAnchor(textureDisplayName(mat.normalMap)) : "",
      mat: stripAssetAnchor(mat.name || ""),
      model: modelAnchor,
    };
    const isGenericMatName = /^(|material(\.\d+)?|default.*|lambert\d*|phong\d*|meshstandard.*)$/i.test(
      (mat.name || "").trim()
    );

    const pickBest = (role: LooseRole) => {
      const matchingRole = pool.filter((c) => c.role === role);
      if (!matchingRole.length) return null;
      const scored = matchingRole
        .map((c) => ({ c, score: candidateAffinity(c.anchor, c.relPath, anchors) }))
        .sort((a, b) => b.score - a.score);
      const top = scored[0];
      if (!top) return null;
      if (materials.size > 1 && top.score === 0) {
        if (isGenericMatName && matchingRole.length === 1) {
          return top.c;
        }
        return null;
      }
      return top.c;
    };

    // 1. Packed map (ORM / ARM / RMA / MRAO / MetallicRoughness / Unity Mask)
    if (!meta.packedTexture && (!mat.roughnessMap || !mat.metalnessMap)) {
      const bestPacked = pickBest("packed");
      if (bestPacked) {
        try {
          const tex = await loadCached(bestPacked.path, false, flipY);
          const detectedPreset = detectPackingPresetFromName(bestPacked.name);
          const preset = detectedPreset === "separate" ? "unreal_orm" : detectedPreset;
          meta.preset = preset;
          meta.autoDetected = true;
          meta.packedTexture = tex;
          meta.mapping = { ...PACKING_PRESETS[preset].mapping };
          meta.slotPaths.packed = bestPacked.path;
          applyPackingSwizzleToMaterial(mat);
          applied++;
        } catch {
          // Ignore unreadable loose texture
        }
      }
    }

    // 2. Standard individual slots if still empty
    const slotChecks: Array<{
      role: LooseRole;
      has: () => boolean;
      assign: (t: THREE.Texture, c: TextureCandidate) => void;
    }> = [
      {
        role: "albedo",
        has: () => !!mat.map,
        assign: (t, c) => {
          mat.map = t;
          mat.color.setRGB(1, 1, 1);
          meta.slotPaths.albedo = c.path;
        },
      },
      {
        role: "normal",
        has: () => !!mat.normalMap,
        assign: (t, c) => {
          mat.normalMap = t;
          const conv = detectNormalConvention(c.name);
          applyNormalConventionToMaterial(mat, conv);
          meta.slotPaths.normal = c.path;
        },
      },
      {
        role: "roughness",
        has: () => !!mat.roughnessMap,
        assign: (t, c) => {
          mat.roughnessMap = t;
          mat.roughness = 1;
          if (/(gloss|smooth)/i.test(c.name)) {
            meta.preset = "custom";
            meta.mapping.invertRoughness = true;
            meta.autoDetected = true;
          }
          meta.slotPaths.roughness = c.path;
          applyPackingSwizzleToMaterial(mat);
        },
      },
      {
        role: "metalness",
        has: () => !!mat.metalnessMap,
        assign: (t, c) => {
          mat.metalnessMap = t;
          mat.metalness = 1;
          meta.slotPaths.metalness = c.path;
          applyPackingSwizzleToMaterial(mat);
        },
      },
      {
        role: "ao",
        has: () => !!mat.aoMap,
        assign: (t, c) => {
          mat.aoMap = t;
          mat.aoMapIntensity = 1;
          meta.slotPaths.ao = c.path;
          applyPackingSwizzleToMaterial(mat);
        },
      },
      {
        role: "emissive",
        has: () => !!mat.emissiveMap,
        assign: (t, c) => {
          mat.emissiveMap = t;
          if (mat.emissive.r === 0 && mat.emissive.g === 0 && mat.emissive.b === 0) {
            mat.emissive.setRGB(1, 1, 1);
          }
          meta.slotPaths.emissive = c.path;
        },
      },
      {
        role: "opacity",
        has: () => !!mat.alphaMap,
        assign: (t, c) => {
          mat.alphaMap = t;
          mat.transparent = true;
          meta.slotPaths.opacity = c.path;
        },
      },
    ];

    for (const check of slotChecks) {
      if (check.has()) continue;
      const match = pickBest(check.role);
      if (!match) continue;
      try {
        const tex = await loadCached(match.path, SRGB_ROLES.has(check.role), flipY);
        check.assign(tex, match);
        mat.needsUpdate = true;
        applied++;
      } catch {
        // Ignore unreadable texture
      }
    }

    // 3. Fallback to deferred FBX specular/glossiness map only if no PBR roughness/ORM was found
    if (!mat.roughnessMap && !meta.packedTexture && mat.userData.fbxSpecularMap) {
      const specTex = mat.userData.fbxSpecularMap as THREE.Texture;
      mat.roughnessMap = specTex;
      mat.roughness = 1;
      meta.preset = "custom";
      meta.mapping.invertRoughness = true;
      applyPackingSwizzleToMaterial(mat);
      delete mat.userData.fbxSpecularMap;
    }
  }

  return applied;
}
