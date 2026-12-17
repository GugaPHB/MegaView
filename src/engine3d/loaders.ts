import * as THREE from "three";
import { fetchDecodedImage, megaviewUrl, resolveSiblingPath } from "../lib/protocol";
import type { TextureCandidate } from "../types/megaview";
import { applyFbxPbrTextures } from "./fbxPbrExtractor";
import { detectPackingPresetFromName } from "../lib/packingPresets";
import { normalizeMaterials } from "./normalizer";
import { loadThreeTextureFromPath } from "./pbrPacking";
import { SpecularGlossinessExtension } from "./specgloss";
import { applyFbxTopologyMasks, applyObjTopologyMasks } from "./topologyExtractor";

let cachedGltfLoader: import("three/examples/jsm/loaders/GLTFLoader.js").GLTFLoader | null = null;

async function getGltfLoader(
  renderer: THREE.WebGLRenderer,
  manager: THREE.LoadingManager
) {
  if (cachedGltfLoader) {
    cachedGltfLoader.manager = manager;
    return cachedGltfLoader;
  }
  const [
    { GLTFLoader },
    { DRACOLoader },
    { KTX2Loader },
    { MeshoptDecoder },
  ] = await Promise.all([
    import("three/examples/jsm/loaders/GLTFLoader.js"),
    import("three/examples/jsm/loaders/DRACOLoader.js"),
    import("three/examples/jsm/loaders/KTX2Loader.js"),
    import("three/examples/jsm/libs/meshopt_decoder.module.js"),
  ]);

  const draco = new DRACOLoader().setDecoderPath("/codecs/draco/");
  const ktx2 = new KTX2Loader().setTranscoderPath("/codecs/basis/");
  ktx2.detectSupport(renderer);

  const loader = new GLTFLoader(manager)
    .setDRACOLoader(draco)
    .setKTX2Loader(ktx2)
    .setMeshoptDecoder(MeshoptDecoder);

  loader.register((parser) => new SpecularGlossinessExtension(parser as never) as never);
  cachedGltfLoader = loader;
  return loader;
}

function joinOsPath(folder: string, rel: string): string {
  const isWin =
    /^[a-z]:[\\/]/i.test(folder) || folder.startsWith("\\\\") || folder.includes("\\");
  const sep = isWin ? "\\" : "/";
  const cleanFolder = folder.replace(/[\\/]+$/, "");
  const cleanRel = rel.replace(/^[\\/]+/, "").replace(/[\\/]+/g, sep);
  return `${cleanFolder}${sep}${cleanRel}`;
}

function extractRawPathParam(url: string): string | null {
  try {
    const parsed = new URL(url);
    const p = parsed.searchParams.get("path");
    if (p) return decodeURIComponent(p);
  } catch {
    const m = /[?&]path=([^&]+)/i.exec(url);
    if (m) return decodeURIComponent(m[1]);
  }
  return null;
}

const managerWaiters = new WeakMap<THREE.LoadingManager, (timeoutMs?: number) => Promise<void>>();

export async function waitForManager(
  manager: THREE.LoadingManager,
  timeoutMs = 8000
): Promise<void> {
  const fn = managerWaiters.get(manager);
  if (fn) await fn(timeoutMs);
}

class RustDecodedTextureLoader extends THREE.Loader {
  private fallbackTga?: THREE.Loader;
  private fallbackDds?: THREE.Loader;
  private candidates: TextureCandidate[];
  private baseFolder: string;

  constructor(
    manager: THREE.LoadingManager,
    baseFolder: string,
    candidates: TextureCandidate[],
    fallbackTga?: THREE.Loader,
    fallbackDds?: THREE.Loader
  ) {
    super(manager);
    this.baseFolder = baseFolder;
    this.candidates = candidates;
    this.fallbackTga = fallbackTga;
    this.fallbackDds = fallbackDds;
  }

  public load(
    url: string,
    onLoad?: (tex: THREE.DataTexture) => void,
    onProgress?: (event: ProgressEvent) => void,
    onError?: (err: unknown) => void
  ): THREE.DataTexture {
    const resolvedUrl = this.manager.resolveURL(url);

    // Delegate in-memory blob/data URIs (e.g. embedded FBX binary TGA) to JS fallback loader
    if (/^(blob|data):/i.test(resolvedUrl)) {
      if (/\.dds/i.test(url) && this.fallbackDds) {
        return (this.fallbackDds as unknown as THREE.TextureLoader).load(
          resolvedUrl,
          onLoad as never,
          onProgress,
          onError as never
        ) as unknown as THREE.DataTexture;
      }
      if (this.fallbackTga) {
        return (this.fallbackTga as unknown as THREE.TextureLoader).load(
          resolvedUrl,
          onLoad as never,
          onProgress,
          onError as never
        ) as unknown as THREE.DataTexture;
      }
    }

    let filePath = extractRawPathParam(resolvedUrl);
    if (!filePath) {
      const clean = resolvedUrl.split(/[?#]/)[0].replace(/\\/g, "/");
      const name = clean.split("/").pop() || clean;
      const cand = this.candidates.find((c) => c.name.toLowerCase() === name.toLowerCase());
      filePath = cand ? cand.path : joinOsPath(this.baseFolder, clean);
    }

    const tex = new THREE.DataTexture(
      new Uint8Array([128, 128, 128, 255]),
      1,
      1,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    const fileName = filePath.split(/[\\/]/).pop() || filePath;
    tex.name = fileName;
    tex.flipY = true;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.userData.sourcePath = filePath;
    tex.userData.fileName = fileName;

    this.manager.itemStart(resolvedUrl);
    fetchDecodedImage(filePath)
      .then((decoded) => {
        let data: Uint8Array;
        if (decoded.pixelFormat === "rgba32f" && decoded.data instanceof Float32Array) {
          data = new Uint8Array(decoded.width * decoded.height * 4);
          for (let i = 0; i < data.length; i++) {
            data[i] = Math.round(Math.min(1, Math.max(0, decoded.data[i])) * 255);
          }
        } else {
          data = decoded.data as Uint8Array;
        }
        tex.image = { data, width: decoded.width, height: decoded.height } as never;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        onLoad?.(tex);
      })
      .catch((err) => {
        this.manager.itemError(resolvedUrl);
        onError?.(err);
      })
      .finally(() => {
        this.manager.itemEnd(resolvedUrl);
      });

    return tex;
  }
}

export async function createSiblingManager(
  baseFolder: string,
  candidates: TextureCandidate[],
  modelRawUrl: string
): Promise<THREE.LoadingManager> {
  const manager = new THREE.LoadingManager();

  let pendingCount = 0;
  let waiters: Array<() => void> = [];
  const origStart = manager.itemStart.bind(manager);
  const origEnd = manager.itemEnd.bind(manager);

  manager.itemStart = (u: string) => {
    pendingCount++;
    origStart(u);
  };
  manager.itemEnd = (u: string) => {
    origEnd(u);
    pendingCount = Math.max(0, pendingCount - 1);
    if (pendingCount === 0 && waiters.length) {
      const resolveAll = waiters;
      waiters = [];
      resolveAll.forEach((fn) => fn());
    }
  };

  managerWaiters.set(manager, async (timeoutMs = 8000) => {
    await Promise.resolve();
    if (pendingCount === 0) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      waiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  });

  const [{ TGALoader }, { DDSLoader }] = await Promise.all([
    import("three/examples/jsm/loaders/TGALoader.js"),
    import("three/examples/jsm/loaders/DDSLoader.js"),
  ]);
  const rustLoader = new RustDecodedTextureLoader(
    manager,
    baseFolder,
    candidates,
    new TGALoader(manager),
    new DDSLoader(manager)
  );
  manager.addHandler(/\.(tga|dds|psd|exr|hdr|tif|tiff)$/i, rustLoader);

  const byRel = new Map<string, string>();
  const byName = new Map<string, string>();
  for (const c of candidates) {
    byRel.set(c.relPath.toLowerCase().replace(/\\/g, "/"), c.path);
    if (!byName.has(c.name.toLowerCase())) {
      byName.set(c.name.toLowerCase(), c.path);
    }
  }

  manager.setURLModifier((requested: string) => {
    if (!requested || requested === modelRawUrl || /^(blob|data):/i.test(requested)) {
      return requested;
    }

    if (/(?:megaview\.localhost|megaview:\/\/localhost)\/(raw|decode)\?path=/i.test(requested)) {
      return requested;
    }

    let rel = requested;
    try {
      const parsed = new URL(requested);
      rel = decodeURIComponent(parsed.pathname.replace(/^\/+/, ""));
    } catch {
      rel = requested;
    }

    rel = rel.split(/[?#]/)[0].replace(/\\/g, "/");
    const fileName = rel.split("/").pop() || rel;

    // 1. Exact relative match among scanned texture candidates
    const relHit = byRel.get(rel.toLowerCase());
    if (relHit) return megaviewUrl("raw", relHit);

    // 2. Exact filename match in folder, subfolders, or ../Textures (ignores alien absolute paths)
    const nameHit = byName.get(fileName.toLowerCase());
    if (nameHit) return megaviewUrl("raw", nameHit);

    // 3. Relative sidecar (.bin, .mtl, nested relative file) resolved from model folder
    if (/^[a-z]:\//i.test(rel) || rel.startsWith("//")) {
      return megaviewUrl("raw", rel.replace(/\//g, "\\"));
    }
    return megaviewUrl("raw", joinOsPath(baseFolder, rel));
  });

  return manager;
}

interface ParsedMtlPbr {
  mapPr?: string;
  mapPm?: string;
  mapAo?: string;
  mapOrm?: string;
  pr?: number;
  pm?: number;
}

function parseObjMtlPbrDirectives(mtlText: string): Map<string, ParsedMtlPbr> {
  const result = new Map<string, ParsedMtlPbr>();
  let current: ParsedMtlPbr | null = null;

  for (const rawLine of mtlText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const spaceIdx = line.search(/\s/);
    if (spaceIdx < 0) continue;
    const key = line.slice(0, spaceIdx);
    const val = line.slice(spaceIdx).trim();

    if (key === "newmtl") {
      current = {};
      result.set(val, current);
      continue;
    }
    if (!current) continue;

    const kLower = key.toLowerCase();
    // Strip optional MTL map arguments (-s, -o, -bm) to extract trailing filename
    const texFile = val.replace(/(?:^|\s)-[a-z]+\s+[^\s]+/gi, "").trim();

    if (kLower === "map_orm" || kLower === "map_packed") {
      if (texFile) current.mapOrm = texFile;
    } else if (kLower === "map_pr" || kLower === "map_roughness") {
      if (texFile) current.mapPr = texFile;
    } else if (kLower === "map_pm" || kLower === "map_metallic" || kLower === "map_metalness") {
      if (texFile) current.mapPm = texFile;
    } else if (kLower === "map_ao" || kLower === "map_occlusion") {
      if (texFile) current.mapAo = texFile;
    } else if (kLower === "pr") {
      const n = Number(val);
      if (Number.isFinite(n)) current.pr = n;
    } else if (kLower === "pm") {
      const n = Number(val);
      if (Number.isFinite(n)) current.pm = n;
    }
  }

  return result;
}

async function applyParsedObjMtlPbr(
  obj: THREE.Object3D,
  mtlPbr: Map<string, ParsedMtlPbr>,
  objPath: string,
  candidates: TextureCandidate[]
) {
  if (!mtlPbr.size) return;

  const byName = new Map<string, string>();
  for (const c of candidates) byName.set(c.name.toLowerCase(), c.path);

  const resolveTex = async (ref: string): Promise<string | null> => {
    const clean = ref.replace(/\\/g, "/");
    const base = (clean.split("/").pop() || clean).toLowerCase();
    if (byName.has(base)) return byName.get(base)!;
    return resolveSiblingPath(objPath, ref);
  };

  const visited = new Set<THREE.Material>();
  const tasks: Array<() => Promise<void>> = [];

  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || visited.has(m)) continue;
      visited.add(m);
      const spec = mtlPbr.get(m.name);
      if (!spec) continue;

      tasks.push(async () => {
        const pbr: Record<string, unknown> = {};
        if (spec.pr !== undefined) pbr.roughness = spec.pr;
        if (spec.pm !== undefined) pbr.metalness = spec.pm;

        if (spec.mapOrm) {
          const p = await resolveTex(spec.mapOrm);
          if (p) {
            const tex = await loadThreeTextureFromPath(p, false, true);
            const preset = detectPackingPresetFromName(tex.name);
            pbr.packedTexture = tex;
            pbr.packedPreset = preset === "separate" ? "unreal_orm" : preset;
          }
        }
        if (spec.mapPr) {
          const p = await resolveTex(spec.mapPr);
          if (p) pbr.roughnessMap = await loadThreeTextureFromPath(p, false, true);
        }
        if (spec.mapPm) {
          const p = await resolveTex(spec.mapPm);
          if (p) pbr.metalnessMap = await loadThreeTextureFromPath(p, false, true);
        }
        if (spec.mapAo) {
          const p = await resolveTex(spec.mapAo);
          if (p) pbr.aoMap = await loadThreeTextureFromPath(p, false, true);
        }
        m.userData.mvMtlPbr = pbr;
      });
    }
  });

  await Promise.all(tasks.map((fn) => fn()));
}

export interface LoadedModelResult {
  object: THREE.Object3D;
  animations: THREE.AnimationClip[];
}

export async function loadModelFromFile(
  filePath: string,
  ext: string,
  baseFolder: string,
  candidates: TextureCandidate[],
  renderer: THREE.WebGLRenderer
): Promise<LoadedModelResult> {
  const url = megaviewUrl("raw", filePath);
  const manager = await createSiblingManager(baseFolder, candidates, url);
  const kind = ext.toLowerCase();

  switch (kind) {
    case "glb":
    case "gltf": {
      const loader = await getGltfLoader(renderer, manager);
      const gltf = await loader.loadAsync(url);
      await waitForManager(manager);
      return { object: gltf.scene, animations: gltf.animations || [] };
    }
    case "fbx": {
      const { FBXLoader } = await import("three/examples/jsm/loaders/FBXLoader.js");
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Falha ao ler arquivo FBX (HTTP ${res.status})`);
      const buffer = await res.arrayBuffer();
      const obj = new FBXLoader(manager).parse(buffer, "");
      applyFbxTopologyMasks(buffer, obj);
      await waitForManager(manager);
      normalizeMaterials(obj);
      await applyFbxPbrTextures(buffer, obj, candidates, baseFolder);
      return { object: obj, animations: obj.animations || [] };
    }
    case "obj": {
      const [{ OBJLoader }, { MTLLoader }] = await Promise.all([
        import("three/examples/jsm/loaders/OBJLoader.js"),
        import("three/examples/jsm/loaders/MTLLoader.js"),
      ]);
      const loader = new OBJLoader(manager);
      const mtlName = (filePath.split(/[\\/]/).pop() || "model.obj").replace(/\.obj$/i, ".mtl");
      let mtlPbr = new Map<string, ParsedMtlPbr>();
      try {
        const resolvedMtl = await resolveSiblingPath(filePath, mtlName);
        if (resolvedMtl) {
          const mtlUrl = megaviewUrl("raw", resolvedMtl);
          const res = await fetch(mtlUrl);
          if (res.ok) {
            const mtlText = await res.text();
            mtlPbr = parseObjMtlPbrDirectives(mtlText);
            const mtlLoader = new MTLLoader(manager);
            const creator = mtlLoader.parse(mtlText, "");
            creator.preload();
            loader.setMaterials(creator);
          }
        }
      } catch {
        // Optional .mtl absent or unreadable
      }
      const objRes = await fetch(url);
      if (!objRes.ok) throw new Error(`Falha ao ler arquivo OBJ (HTTP ${objRes.status})`);
      const objText = await objRes.text();
      const obj = loader.parse(objText);
      applyObjTopologyMasks(objText, obj);
      await waitForManager(manager);
      if (mtlPbr.size > 0) {
        await applyParsedObjMtlPbr(obj, mtlPbr, filePath, candidates);
      }
      return { object: obj, animations: [] };
    }
    case "stl": {
      const { STLLoader } = await import("three/examples/jsm/loaders/STLLoader.js");
      const geom = await new STLLoader(manager).loadAsync(url);
      geom.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({
        color: 0xc4c9d4,
        roughness: 0.55,
        metalness: 0.1,
      });
      return { object: new THREE.Mesh(geom, mat), animations: [] };
    }
    case "ply": {
      const { PLYLoader } = await import("three/examples/jsm/loaders/PLYLoader.js");
      const geom = await new PLYLoader(manager).loadAsync(url);
      geom.computeVertexNormals();
      const hasColor = !!geom.attributes.color;
      const mat = new THREE.MeshStandardMaterial({
        color: 0xd1d5db,
        roughness: 0.65,
        metalness: 0.05,
        vertexColors: hasColor,
      });
      return { object: new THREE.Mesh(geom, mat), animations: [] };
    }
    case "dae": {
      const { ColladaLoader } = await import("three/examples/jsm/loaders/ColladaLoader.js");
      const res = await new ColladaLoader(manager).loadAsync(url);
      if (!res?.scene) throw new Error("Arquivo Collada (.dae) vazio ou inválido.");
      await waitForManager(manager);
      return {
        object: res.scene,
        animations:
          (res.scene as unknown as { animations?: THREE.AnimationClip[] }).animations || [],
      };
    }
    case "3ds": {
      const { TDSLoader } = await import("three/examples/jsm/loaders/TDSLoader.js");
      const obj = await new TDSLoader(manager).loadAsync(url);
      await waitForManager(manager);
      return { object: obj, animations: [] };
    }
    case "usdz": {
      const { USDZLoader } = await import("three/examples/jsm/loaders/USDZLoader.js");
      const obj = await new USDZLoader(manager).loadAsync(url);
      await waitForManager(manager);
      return { object: obj, animations: [] };
    }
    default:
      throw new Error(`Formato 3D não suportado: .${kind}`);
  }
}
