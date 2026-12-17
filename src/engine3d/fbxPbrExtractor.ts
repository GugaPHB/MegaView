import * as THREE from "three";
import { detectPackingPresetFromName, PACKING_PRESETS } from "../lib/packingPresets";
import type { TextureCandidate } from "../types/megaview";
import {
  applyNormalConventionToMaterial,
  applyPackingSwizzleToMaterial,
  detectLooseRole,
  detectNormalConvention,
  ensureMaterialPackingMeta,
  loadThreeTextureFromPath,
} from "./pbrPacking";

interface FbxTextureInfo {
  id: string;
  attrName: string;
  fileName: string;
  relativeFilename: string;
  videoId?: string;
}

interface FbxVideoInfo {
  id: string;
  fileName: string;
  relativeFilename: string;
  contentBytes?: Uint8Array;
  contentBase64?: string;
}

interface FbxConnection {
  kind: "OO" | "OP";
  childId: string;
  parentId: string;
  property: string;
}

interface FbxMetadata {
  materials: Map<string, string>; // id -> clean name
  textures: Map<string, FbxTextureInfo>;
  videos: Map<string, FbxVideoInfo>;
  connections: FbxConnection[];
}

type FbxProp = string | number | bigint | boolean | Uint8Array | null;

function cleanAttrName(raw: string): string {
  // Binary FBX encodes "Name\u0000\u0001Class" (suffix) and ASCII encodes "Class::Name"
  const nulIdx = raw.indexOf("\u0000\u0001");
  const base = nulIdx >= 0 ? raw.slice(0, nulIdx) : raw;
  const colons = base.indexOf("::");
  return (colons >= 0 ? base.slice(colons + 2) : base).trim();
}

function baseName(p: string): string {
  return p.split(/[\\/]/).pop() || p;
}

function isBinaryFbx(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 27) return false;
  const magic = "Kaydara FBX Binary  ";
  const bytes = new Uint8Array(buf, 0, magic.length);
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}

function parseBinaryFbxMetadata(buf: ArrayBuffer): FbxMetadata {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const decoder = new TextDecoder("utf-8");
  const version = view.getUint32(23, true);
  const is64 = version >= 7500;
  const sentinelSize = is64 ? 25 : 13;

  const meta: FbxMetadata = {
    materials: new Map(),
    textures: new Map(),
    videos: new Map(),
    connections: [],
  };

  let offset = 27;

  const readUint = (): number => {
    if (is64) {
      const val = Number(view.getBigUint64(offset, true));
      offset += 8;
      return val;
    }
    const val = view.getUint32(offset, true);
    offset += 4;
    return val;
  };

  const readProp = (): FbxProp => {
    const type = String.fromCharCode(bytes[offset++]);
    switch (type) {
      case "Y": {
        const v = view.getInt16(offset, true);
        offset += 2;
        return v;
      }
      case "C": {
        const v = bytes[offset++] !== 0;
        return v;
      }
      case "I": {
        const v = view.getInt32(offset, true);
        offset += 4;
        return v;
      }
      case "F": {
        const v = view.getFloat32(offset, true);
        offset += 4;
        return v;
      }
      case "D": {
        const v = view.getFloat64(offset, true);
        offset += 8;
        return v;
      }
      case "L": {
        const v = view.getBigInt64(offset, true);
        offset += 8;
        return v;
      }
      case "S": {
        const len = view.getUint32(offset, true);
        offset += 4;
        const s = decoder.decode(bytes.subarray(offset, offset + len));
        offset += len;
        return s;
      }
      case "R": {
        const len = view.getUint32(offset, true);
        offset += 4;
        const raw = bytes.slice(offset, offset + len);
        offset += len;
        return raw;
      }
      case "f":
      case "d":
      case "l":
      case "i":
      case "b": {
        const arrLen = view.getUint32(offset, true);
        const encoding = view.getUint32(offset + 4, true);
        const compLen = view.getUint32(offset + 8, true);
        offset += 12;
        if (encoding === 0) {
          const elemSize = type === "d" || type === "l" ? 8 : type === "b" ? 1 : 4;
          offset += arrLen * elemSize;
        } else {
          offset += compLen;
        }
        return null;
      }
      default:
        throw new Error(`Unsupported binary FBX property type '${type}'`);
    }
  };

  interface NodeHeader {
    endOffset: number;
    propListLen: number;
    name: string;
    props: FbxProp[];
    childStart: number;
  }

  const readNodeHeader = (): NodeHeader | null => {
    if (offset + sentinelSize > buf.byteLength) return null;
    const endOffset = readUint();
    const numProps = readUint();
    const propListLen = readUint();
    const nameLen = bytes[offset++];
    if (endOffset === 0) return null;
    const name = decoder.decode(bytes.subarray(offset, offset + nameLen));
    offset += nameLen;

    const props: FbxProp[] = [];
    const propEnd = offset + propListLen;
    for (let i = 0; i < numProps && offset < propEnd; i++) {
      props.push(readProp());
    }
    offset = propEnd;
    return { endOffset, propListLen, name, props, childStart: offset };
  };

  const propIdStr = (p: FbxProp | undefined): string => {
    if (typeof p === "bigint") return p.toString();
    if (typeof p === "number") return String(Math.trunc(p));
    if (typeof p === "string") return p;
    return "";
  };

  const parseSubNodes = (limitEnd: number, onNode: (node: NodeHeader) => void) => {
    while (offset + sentinelSize <= limitEnd) {
      const n = readNodeHeader();
      if (!n) break;
      onNode(n);
      offset = n.endOffset;
    }
  };

  while (offset + sentinelSize <= buf.byteLength) {
    const top = readNodeHeader();
    if (!top) break;

    if (top.name === "Objects") {
      parseSubNodes(top.endOffset, (objNode) => {
        if (objNode.name === "Material") {
          const id = propIdStr(objNode.props[0]);
          const attrName = typeof objNode.props[1] === "string" ? cleanAttrName(objNode.props[1]) : "";
          if (id) meta.materials.set(id, attrName);
        } else if (objNode.name === "Texture") {
          const id = propIdStr(objNode.props[0]);
          const attrName = typeof objNode.props[1] === "string" ? cleanAttrName(objNode.props[1]) : "";
          let fileName = "";
          let relativeFilename = "";
          parseSubNodes(objNode.endOffset, (sub) => {
            const sn = sub.name.toLowerCase();
            if (sn === "filename" && typeof sub.props[0] === "string") {
              fileName = sub.props[0];
            } else if (sn === "relativefilename" && typeof sub.props[0] === "string") {
              relativeFilename = sub.props[0];
            }
          });
          if (id) {
            meta.textures.set(id, { id, attrName, fileName, relativeFilename });
          }
        } else if (objNode.name === "Video") {
          const id = propIdStr(objNode.props[0]);
          let fileName = "";
          let relativeFilename = "";
          let contentBytes: Uint8Array | undefined;
          parseSubNodes(objNode.endOffset, (sub) => {
            const sn = sub.name.toLowerCase();
            if (sn === "filename" && typeof sub.props[0] === "string") {
              fileName = sub.props[0];
            } else if (sn === "relativefilename" && typeof sub.props[0] === "string") {
              relativeFilename = sub.props[0];
            } else if (sn === "content" && sub.props[0] instanceof Uint8Array) {
              contentBytes = sub.props[0];
            }
          });
          if (id) {
            meta.videos.set(id, { id, fileName, relativeFilename, contentBytes });
          }
        }
      });
    } else if (top.name === "Connections") {
      parseSubNodes(top.endOffset, (conn) => {
        if (conn.name !== "C") return;
        const kind = conn.props[0] === "OP" ? "OP" : conn.props[0] === "OO" ? "OO" : null;
        if (!kind) return;
        const childId = propIdStr(conn.props[1]);
        const parentId = propIdStr(conn.props[2]);
        const property = typeof conn.props[3] === "string" ? conn.props[3] : "";
        if (childId && parentId) {
          meta.connections.push({ kind, childId, parentId, property });
        }
      });
    }

    offset = top.endOffset;
  }

  return meta;
}

function parseAsciiFbxMetadata(buf: ArrayBuffer): FbxMetadata {
  const text = new TextDecoder("utf-8").decode(buf);
  const meta: FbxMetadata = {
    materials: new Map(),
    textures: new Map(),
    videos: new Map(),
    connections: [],
  };

  // Extract Material blocks inside Objects
  const matRe = /^\s*Material:\s*(-?\d+)\s*,\s*"([^"]*)"/gm;
  let m: RegExpExecArray | null;
  while ((m = matRe.exec(text)) !== null) {
    meta.materials.set(m[1], cleanAttrName(m[2]));
  }

  // Extract Texture blocks
  const texRe = /^\s*Texture:\s*(-?\d+)\s*,\s*"([^"]*)"[^{]*\{/gm;
  while ((m = texRe.exec(text)) !== null) {
    const id = m[1];
    const attrName = cleanAttrName(m[2]);
    const blockStart = m.index + m[0].length;
    const snippet = text.slice(blockStart, blockStart + 4096);
    const fnMatch = /\bFileName:\s*"([^"]*)"/i.exec(snippet);
    const relMatch = /\bRelativeFilename:\s*"([^"]*)"/i.exec(snippet);
    meta.textures.set(id, {
      id,
      attrName,
      fileName: fnMatch ? fnMatch[1] : "",
      relativeFilename: relMatch ? relMatch[1] : "",
    });
  }

  // Extract Video blocks
  const vidRe = /^\s*Video:\s*(-?\d+)\s*,\s*"([^"]*)"[^{]*\{/gm;
  while ((m = vidRe.exec(text)) !== null) {
    const id = m[1];
    const blockStart = m.index + m[0].length;
    const snippet = text.slice(blockStart, blockStart + 8192);
    const fnMatch = /\bFileName:\s*"([^"]*)"/i.exec(snippet);
    const relMatch = /\bRelativeFilename:\s*"([^"]*)"/i.exec(snippet);
    const cMatch = /\bContent:\s*"([^"]*)"/.exec(snippet);
    meta.videos.set(id, {
      id,
      fileName: fnMatch ? fnMatch[1] : "",
      relativeFilename: relMatch ? relMatch[1] : "",
      contentBase64: cMatch?.[1] || undefined,
    });
  }

  // Extract Connections (OO and OP)
  const connRe = /^\s*C:\s*"(O[OP])"\s*,\s*(-?\d+)\s*,\s*(-?\d+)(?:\s*,\s*"([^"]*)")?/gm;
  while ((m = connRe.exec(text)) !== null) {
    meta.connections.push({
      kind: m[1] === "OP" ? "OP" : "OO",
      childId: m[2],
      parentId: m[3],
      property: m[4] || "",
    });
  }

  return meta;
}

function mimeFromFileName(name: string): string {
  const ext = (name.split(".").pop() || "").toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "bmp") return "image/bmp";
  if (ext === "tga") return "image/tga";
  return "image/png";
}

async function loadEmbeddedVideoTexture(
  video: FbxVideoInfo,
  displayName: string,
  srgb: boolean
): Promise<THREE.Texture | null> {
  let bytes = video.contentBytes;
  if (!bytes && video.contentBase64) {
    const binStr = atob(video.contentBase64);
    bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  }
  if (!bytes || bytes.byteLength === 0) return null;

  const clean = new Uint8Array(bytes.byteLength);
  clean.set(bytes);
  const blob = new Blob([clean], { type: mimeFromFileName(displayName) });
  const blobUrl = URL.createObjectURL(blob);

  try {
    let tex: THREE.Texture;
    if (/\.tga$/i.test(displayName)) {
      const { TGALoader } = await import("three/examples/jsm/loaders/TGALoader.js");
      tex = await new TGALoader().loadAsync(blobUrl);
    } else {
      tex = await new THREE.TextureLoader().loadAsync(blobUrl);
    }
    tex.name = baseName(displayName);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.needsUpdate = true;
    tex.userData.fileName = tex.name;
    return tex;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export async function applyFbxPbrTextures(
  buffer: ArrayBuffer,
  root: THREE.Object3D,
  candidates: TextureCandidate[],
  _baseFolder: string
): Promise<number> {
  try {
    const meta = isBinaryFbx(buffer)
      ? parseBinaryFbxMetadata(buffer)
      : parseAsciiFbxMetadata(buffer);

    if (meta.textures.size === 0 && meta.videos.size === 0) {
      return 0;
    }

    // Link Texture -> Video OO connections
    for (const conn of meta.connections) {
      if (conn.kind === "OO" && meta.videos.has(conn.childId) && meta.textures.has(conn.parentId)) {
        meta.textures.get(conn.parentId)!.videoId = conn.childId;
      }
    }

    // Collect normalized StandardMaterials on the scene
    const materialsByName = new Map<string, THREE.MeshStandardMaterial[]>();
    const allMats: THREE.MeshStandardMaterial[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of list) {
        if (m && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
          const std = m as THREE.MeshStandardMaterial;
          if (!allMats.includes(std)) {
            allMats.push(std);
            const k = (std.name || "").trim().toLowerCase();
            if (!materialsByName.has(k)) materialsByName.set(k, []);
            materialsByName.get(k)!.push(std);
          }
        }
      }
    });

    if (allMats.length === 0) return 0;

    // Candidate resolver ignoring alien machine prefixes
    const byRel = new Map<string, TextureCandidate>();
    const byName = new Map<string, TextureCandidate>();
    for (const c of candidates) {
      byRel.set(c.relPath.toLowerCase().replace(/\\/g, "/"), c);
      if (!byName.has(c.name.toLowerCase())) {
        byName.set(c.name.toLowerCase(), c);
      }
    }

    const resolveTexName = (info: FbxTextureInfo): string => {
      const vid = info.videoId ? meta.videos.get(info.videoId) : undefined;
      return (
        info.relativeFilename ||
        info.fileName ||
        vid?.relativeFilename ||
        vid?.fileName ||
        info.attrName ||
        ""
      );
    };

    const resolveCandidate = (rawPath: string): TextureCandidate | null => {
      const norm = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
      const relHit = byRel.get(norm.toLowerCase());
      if (relHit) return relHit;
      const nameHit = byName.get(baseName(norm).toLowerCase());
      return nameHit || null;
    };

    const loadedTexCache = new Map<string, THREE.Texture | null>();
    const loadFbxTex = async (info: FbxTextureInfo, srgb: boolean): Promise<THREE.Texture | null> => {
      const rawName = resolveTexName(info);
      const cacheKey = `${info.id}|${rawName}|${srgb}`;
      if (loadedTexCache.has(cacheKey)) return loadedTexCache.get(cacheKey)!;

      let tex: THREE.Texture | null = null;
      const vid = info.videoId ? meta.videos.get(info.videoId) : undefined;
      if (vid && (vid.contentBytes?.byteLength || vid.contentBase64)) {
        try {
          tex = await loadEmbeddedVideoTexture(vid, baseName(rawName || vid.fileName || "embedded.png"), srgb);
        } catch {
          tex = null;
        }
      }
      if (!tex && rawName) {
        const cand = resolveCandidate(rawName);
        if (cand) {
          try {
            tex = await loadThreeTextureFromPath(cand.path, srgb, true);
          } catch {
            tex = null;
          }
        }
      }
      if (tex && rawName) {
        tex.userData.fileName = baseName(rawName);
        if (!tex.name || /^map\s*#/i.test(tex.name)) {
          tex.name = baseName(rawName);
        }
      }
      loadedTexCache.set(cacheKey, tex);
      return tex;
    };

    const annotateExistingSlot = (tex: THREE.Texture | null | undefined, realName: string) => {
      if (!tex || !realName) return;
      const b = baseName(realName);
      if (!b) return;
      tex.userData.fileName = b;
      if (!tex.name || /^map\s*#/i.test(tex.name)) {
        tex.name = b;
      }
    };

    let recovered = 0;

    // Group OP connections by parent material ID
    for (const [matId, matName] of meta.materials.entries()) {
      const targets =
        materialsByName.get(matName.trim().toLowerCase()) ||
        (allMats.length === 1 ? allMats : []);
      if (!targets.length) continue;

      const matConns = meta.connections.filter(
        (c) => c.parentId === matId && meta.textures.has(c.childId)
      );

      for (const mat of targets) {
        const pMeta = ensureMaterialPackingMeta(mat);

        for (const c of matConns) {
          const tInfo = meta.textures.get(c.childId)!;
          const rawName = resolveTexName(tInfo);
          const bName = baseName(rawName);
          const prop = c.property.toLowerCase();

          // Annotate textures already loaded by FBXLoader with real FileName
          if (prop.includes("diffuse") || prop.includes("color_map") || prop === "basecolor") {
            annotateExistingSlot(mat.map, rawName);
            continue;
          }
          if (prop.includes("normal")) {
            annotateExistingSlot(mat.normalMap, rawName);
            if (mat.normalMap) {
              applyNormalConventionToMaterial(mat, detectNormalConvention(bName));
            }
            continue;
          }

          // Check PBR properties skipped/misrouted by Three.js FBXLoader
          const isRoughProp =
            prop.includes("roughness") ||
            prop.includes("shininessexponent") ||
            prop === "specularcolor";
          const isMetalProp =
            prop.includes("metallic") ||
            prop.includes("metalness") ||
            prop.includes("specularfactor") ||
            prop.includes("reflectionfactor");
          const isAoProp =
            prop.includes("ao_map") ||
            prop.includes("occlusion") ||
            prop.includes("ambientcolor");

          if (!isRoughProp && !isMetalProp && !isAoProp) continue;

          const detectedPreset = detectPackingPresetFromName(bName);
          const detectedRole = detectLooseRole(bName);

          // If SpecularColor is just a traditional specular tint (not PBR/packed/rough/metal), leave deferred fallback
          if (prop === "specularcolor") {
            annotateExistingSlot(mat.userData.fbxSpecularMap as THREE.Texture | undefined, rawName);
            if (
              detectedPreset === "separate" &&
              detectedRole !== "roughness" &&
              detectedRole !== "metalness" &&
              detectedRole !== "packed"
            ) {
              continue;
            }
          }

          if (detectedPreset !== "separate" || detectedRole === "packed") {
            const tex = await loadFbxTex(tInfo, false);
            if (tex) {
              const preset = detectedPreset === "separate" ? "unreal_orm" : detectedPreset;
              pMeta.preset = preset;
              pMeta.autoDetected = true;
              pMeta.packedTexture = tex;
              pMeta.mapping = { ...PACKING_PRESETS[preset].mapping };
              if (tex.userData.sourcePath) pMeta.slotPaths.packed = tex.userData.sourcePath;
              delete mat.userData.fbxSpecularMap;
              applyPackingSwizzleToMaterial(mat);
              recovered++;
            }
            continue;
          }

          if (detectedRole === "metalness" || (isMetalProp && detectedRole !== "roughness")) {
            if (!mat.metalnessMap) {
              const tex = await loadFbxTex(tInfo, false);
              if (tex) {
                mat.metalnessMap = tex;
                mat.metalness = 1;
                if (tex.userData.sourcePath) pMeta.slotPaths.metalness = tex.userData.sourcePath;
                applyPackingSwizzleToMaterial(mat);
                recovered++;
              }
            }
          } else if (detectedRole === "ao" || (isAoProp && detectedRole !== "roughness")) {
            if (!mat.aoMap) {
              const tex = await loadFbxTex(tInfo, false);
              if (tex) {
                mat.aoMap = tex;
                mat.aoMapIntensity = 1;
                if (tex.userData.sourcePath) pMeta.slotPaths.ao = tex.userData.sourcePath;
                applyPackingSwizzleToMaterial(mat);
                recovered++;
              }
            }
          } else if (isRoughProp || detectedRole === "roughness") {
            if (!mat.roughnessMap) {
              const tex = await loadFbxTex(tInfo, false);
              if (tex) {
                mat.roughnessMap = tex;
                mat.roughness = 1;
                if (/(gloss|shininess|smooth)/i.test(bName) || prop.includes("shininessexponent")) {
                  pMeta.preset = "custom";
                  pMeta.mapping.invertRoughness = true;
                  pMeta.autoDetected = true;
                }
                if (tex.userData.sourcePath) pMeta.slotPaths.roughness = tex.userData.sourcePath;
                applyPackingSwizzleToMaterial(mat);
                recovered++;
              }
            }
          }
        }
      }
    }

    // Also scan any unattached Objects.Texture / Objects.Video nodes (common in Substance/Blender exports)
    const connectedTexIds = new Set(
      meta.connections.filter((c) => meta.textures.has(c.childId)).map((c) => c.childId)
    );
    const connectedVidIds = new Set(
      Array.from(meta.textures.values())
        .map((t) => t.videoId)
        .filter((v): v is string => Boolean(v))
    );

    const extraEntries: Array<{ info: FbxTextureInfo; name: string }> = [];
    for (const [id, info] of meta.textures.entries()) {
      if (!connectedTexIds.has(id)) {
        const name = resolveTexName(info);
        if (name) extraEntries.push({ info, name });
      }
    }
    for (const [id, vid] of meta.videos.entries()) {
      if (!connectedVidIds.has(id)) {
        const name = vid.relativeFilename || vid.fileName;
        if (name) {
          extraEntries.push({
            info: {
              id: `vid_${id}`,
              attrName: baseName(name),
              fileName: vid.fileName,
              relativeFilename: vid.relativeFilename,
              videoId: id,
            },
            name,
          });
        }
      }
    }

    for (const extra of extraEntries) {
      const bName = baseName(extra.name);
      const preset = detectPackingPresetFromName(bName);
      const role = detectLooseRole(bName);
      if (
        preset === "separate" &&
        role !== "packed" &&
        role !== "roughness" &&
        role !== "metalness" &&
        role !== "ao"
      ) {
        continue;
      }

      const bLower = bName.toLowerCase();
      const targetMats =
        allMats.length === 1
          ? allMats
          : allMats.filter((m) => {
              const mn = (m.name || "").trim().toLowerCase();
              return mn.length > 0 && bLower.includes(mn);
            });

      for (const mat of targetMats) {
        const pMeta = ensureMaterialPackingMeta(mat);
        if (preset !== "separate" || role === "packed") {
          if (pMeta.packedTexture || (mat.roughnessMap && mat.metalnessMap)) continue;
          const tex = await loadFbxTex(extra.info, false);
          if (tex) {
            const p = preset === "separate" ? "unreal_orm" : preset;
            pMeta.preset = p;
            pMeta.autoDetected = true;
            pMeta.packedTexture = tex;
            pMeta.mapping = { ...PACKING_PRESETS[p].mapping };
            if (tex.userData.sourcePath) pMeta.slotPaths.packed = tex.userData.sourcePath;
            delete mat.userData.fbxSpecularMap;
            applyPackingSwizzleToMaterial(mat);
            recovered++;
          }
        } else if (role === "roughness" && !mat.roughnessMap) {
          const tex = await loadFbxTex(extra.info, false);
          if (tex) {
            mat.roughnessMap = tex;
            mat.roughness = 1;
            if (/(gloss|shininess|smooth)/i.test(bName)) {
              pMeta.preset = "custom";
              pMeta.mapping.invertRoughness = true;
              pMeta.autoDetected = true;
            }
            if (tex.userData.sourcePath) pMeta.slotPaths.roughness = tex.userData.sourcePath;
            applyPackingSwizzleToMaterial(mat);
            recovered++;
          }
        } else if (role === "metalness" && !mat.metalnessMap) {
          const tex = await loadFbxTex(extra.info, false);
          if (tex) {
            mat.metalnessMap = tex;
            mat.metalness = 1;
            if (tex.userData.sourcePath) pMeta.slotPaths.metalness = tex.userData.sourcePath;
            applyPackingSwizzleToMaterial(mat);
            recovered++;
          }
        } else if (role === "ao" && !mat.aoMap) {
          const tex = await loadFbxTex(extra.info, false);
          if (tex) {
            mat.aoMap = tex;
            mat.aoMapIntensity = 1;
            if (tex.userData.sourcePath) pMeta.slotPaths.ao = tex.userData.sourcePath;
            applyPackingSwizzleToMaterial(mat);
            recovered++;
          }
        }
      }
    }

    return recovered;
  } catch {
    return 0;
  }
}
