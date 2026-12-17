import * as THREE from "three";

export interface UvMeshData {
  meshUuid: string;
  meshName: string;
  triCount: number;
  uvs: Float32Array; // triCount * 6: [u0, v0, u1, v1, u2, v2, ...]
  edgeVerts: Float32Array; // Packed visible boundary edges (up to triCount * 12 floats)
  edgeMask: Uint8Array | null;
  triMaterialIndex: Uint16Array;
  materialUuids: (string | null)[];
  islandCount: number;
  triToIsland: Int32Array;
  islands: Map<number, Int32Array>; // islandId -> triIndices
}

/**
 * Builds packed UV line-segment vertices (`uA, vA, uB, vB, ...`) for a subset of triangles,
 * skipping internal diagonal half-edges suppressed by `mesh.edgeMask`.
 */
export function buildUvEdgesForTriangles(
  mesh: Pick<UvMeshData, "uvs" | "edgeMask">,
  triIndices: ArrayLike<number>
): Float32Array {
  const { uvs, edgeMask } = mesh;
  const out = new Float32Array(triIndices.length * 12);
  let w = 0;

  for (let i = 0; i < triIndices.length; i++) {
    const t = triIndices[i];
    const mask = edgeMask && t < edgeMask.length ? edgeMask[t] : 7;
    const o = t * 6;
    const u0 = uvs[o];
    const v0 = uvs[o + 1];
    const u1 = uvs[o + 2];
    const v1 = uvs[o + 3];
    const u2 = uvs[o + 4];
    const v2 = uvs[o + 5];

    if (mask & 4) {
      out[w++] = u0;
      out[w++] = v0;
      out[w++] = u1;
      out[w++] = v1;
    }
    if (mask & 1) {
      out[w++] = u1;
      out[w++] = v1;
      out[w++] = u2;
      out[w++] = v2;
    }
    if (mask & 2) {
      out[w++] = u2;
      out[w++] = v2;
      out[w++] = u0;
      out[w++] = v0;
    }
  }
  return out.subarray(0, w);
}

function uvVertKey(u: number, v: number): string {
  return `${Math.round(u * 10000)},${Math.round(v * 10000)}`;
}

/**
 * Deduplicates triangles whose 3 quantized UV vertices match (e.g. stacked/mirrored UV faces),
 * keeping single-layer translucent island fill clean and exposing the true silhouette perimeter.
 */
export function dedupIslandTrianglesByUv(
  mesh: Pick<UvMeshData, "uvs">,
  triIndices: ArrayLike<number>
): Int32Array {
  const { uvs } = mesh;
  const seen = new Set<string>();
  const kept: number[] = [];

  for (let i = 0; i < triIndices.length; i++) {
    const t = triIndices[i];
    const o = t * 6;
    const ks = [
      uvVertKey(uvs[o], uvs[o + 1]),
      uvVertKey(uvs[o + 2], uvs[o + 3]),
      uvVertKey(uvs[o + 4], uvs[o + 5]),
    ].sort();
    const triKey = `${ks[0]};${ks[1]};${ks[2]}`;
    if (seen.has(triKey)) continue;
    seen.add(triKey);
    kept.push(t);
  }
  return new Int32Array(kept);
}

/**
 * Extracts only the outer boundary edges (edges referenced once among unique UV triangles)
 * so selected UV islands display a crisp outer silhouette border where the UV ends.
 */
export function buildUvIslandBoundaryEdges(
  mesh: Pick<UvMeshData, "uvs">,
  triIndices: ArrayLike<number>
): Float32Array {
  const uniqueTris = dedupIslandTrianglesByUv(mesh, triIndices);
  const { uvs } = mesh;
  const counts = new Map<string, number>();
  const segs = new Map<string, [number, number, number, number]>();

  const addEdge = (uA: number, vA: number, uB: number, vB: number) => {
    const kA = uvVertKey(uA, vA);
    const kB = uvVertKey(uB, vB);
    if (kA === kB) return;
    const edgeKey = kA < kB ? `${kA}|${kB}` : `${kB}|${kA}`;
    counts.set(edgeKey, (counts.get(edgeKey) ?? 0) + 1);
    if (!segs.has(edgeKey)) {
      segs.set(edgeKey, [uA, vA, uB, vB]);
    }
  };

  for (let i = 0; i < uniqueTris.length; i++) {
    const o = uniqueTris[i] * 6;
    const u0 = uvs[o];
    const v0 = uvs[o + 1];
    const u1 = uvs[o + 2];
    const v1 = uvs[o + 3];
    const u2 = uvs[o + 4];
    const v2 = uvs[o + 5];
    addEdge(u0, v0, u1, v1);
    addEdge(u1, v1, u2, v2);
    addEdge(u2, v2, u0, v0);
  }

  let targetCount = 1;
  let hasSingle = false;
  let minCount = Infinity;
  for (const c of counts.values()) {
    if (c === 1) {
      hasSingle = true;
      break;
    }
    if (c < minCount) minCount = c;
  }
  if (!hasSingle && Number.isFinite(minCount)) {
    targetCount = minCount;
  }

  const out = new Float32Array(uniqueTris.length * 12);
  let w = 0;
  for (const [key, count] of counts.entries()) {
    if (count !== targetCount) continue;
    const s = segs.get(key)!;
    out[w++] = s[0];
    out[w++] = s[1];
    out[w++] = s[2];
    out[w++] = s[3];
  }
  return out.subarray(0, w);
}

export interface UvSceneData {
  meshes: UvMeshData[];
  hasUv0: boolean;
  hasUv1: boolean;
  totalIslands: number;
  coveragePct: number;
  hasUdim: boolean;
}

const UV_KEY_OFFSET = 1_000_000;
const UV_KEY_STRIDE = 2_097_152; // 2^21, handles UVs within [-100, +100] as exact safe JS integer

function quantKey(u: number, v: number): number {
  const qu = Math.round(u * 10000) + UV_KEY_OFFSET;
  const qv = Math.round(v * 10000) + UV_KEY_OFFSET;
  return qu * UV_KEY_STRIDE + qv;
}

export function extractUvSceneData(
  root: THREE.Object3D,
  uvChannel: 0 | 1 = 0
): UvSceneData {
  const attrName = uvChannel === 1 ? "uv1" : "uv";
  const meshes: UvMeshData[] = [];
  let hasUv0 = false;
  let hasUv1 = false;
  let hasUdim = false;
  let totalIslands = 0;

  // Rasterize [0,1] onto 128x128 bitmap for UV coverage estimation
  const gridDim = 128;
  const covered = new Uint8Array(gridDim * gridDim);

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const geom = mesh.geometry;
    if (!geom) return;

    if (geom.attributes.uv) hasUv0 = true;
    const realUv1 = Boolean(geom.attributes.uv1 && !geom.userData?.mvSyntheticUv1);
    if (realUv1) hasUv1 = true;

    if (uvChannel === 1 && !realUv1) return;

    const uvAttr = geom.attributes[attrName] as THREE.BufferAttribute | undefined;
    if (!uvAttr) return;

    const index = geom.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(uvAttr.count / 3);
    if (triCount <= 0) return;

    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const materialUuids: (string | null)[] = mats.map((m) => m?.uuid ?? null);
    const triMaterialIndex = new Uint16Array(triCount);
    const groups = geom.groups?.length ? geom.groups : null;
    if (groups) {
      for (const gr of groups) {
        const tStart = Math.max(0, Math.floor(gr.start / 3));
        const tEnd = Math.min(triCount, Math.ceil((gr.start + gr.count) / 3));
        const mIdx = gr.materialIndex ?? 0;
        if (tEnd > tStart) {
          triMaterialIndex.fill(mIdx, tStart, tEnd);
        }
      }
    }

    // Union-find across triangles sharing identical quantized UV coordinates
    const parent = new Int32Array(triCount);
    for (let i = 0; i < triCount; i++) parent[i] = i;

    const find = (x: number): number => {
      let r = x;
      while (parent[r] !== r) r = parent[r];
      while (parent[x] !== r) {
        const nxt = parent[x];
        parent[x] = r;
        x = nxt;
      }
      return r;
    };
    const unite = (a: number, b: number) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };

    const vertexOwner = new Map<number, number>();
    const rawMask = (geom.userData?.mvEdgeMask as Uint8Array | undefined) ?? null;
    const edgeMask = rawMask && rawMask.length === triCount ? rawMask : null;
    const uvs = new Float32Array(triCount * 6);
    const edgeBuf = new Float32Array(triCount * 12);
    let edgeWrite = 0;

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      const u0 = uvAttr.getX(i0);
      const v0 = uvAttr.getY(i0);
      const u1 = uvAttr.getX(i1);
      const v1 = uvAttr.getY(i1);
      const u2 = uvAttr.getX(i2);
      const v2 = uvAttr.getY(i2);

      const uOff = t * 6;
      uvs[uOff + 0] = u0;
      uvs[uOff + 1] = v0;
      uvs[uOff + 2] = u1;
      uvs[uOff + 3] = v1;
      uvs[uOff + 4] = u2;
      uvs[uOff + 5] = v2;

      const mask = edgeMask ? edgeMask[t] : 7;
      if (mask & 4) {
        edgeBuf[edgeWrite++] = u0;
        edgeBuf[edgeWrite++] = v0;
        edgeBuf[edgeWrite++] = u1;
        edgeBuf[edgeWrite++] = v1;
      }
      if (mask & 1) {
        edgeBuf[edgeWrite++] = u1;
        edgeBuf[edgeWrite++] = v1;
        edgeBuf[edgeWrite++] = u2;
        edgeBuf[edgeWrite++] = v2;
      }
      if (mask & 2) {
        edgeBuf[edgeWrite++] = u2;
        edgeBuf[edgeWrite++] = v2;
        edgeBuf[edgeWrite++] = u0;
        edgeBuf[edgeWrite++] = v0;
      }

      if (
        !hasUdim &&
        (u0 < -0.01 ||
          u0 > 1.01 ||
          v0 < -0.01 ||
          v0 > 1.01 ||
          u1 < -0.01 ||
          u1 > 1.01 ||
          v1 < -0.01 ||
          v1 > 1.01 ||
          u2 < -0.01 ||
          u2 > 1.01 ||
          v2 < -0.01 ||
          v2 > 1.01)
      ) {
        hasUdim = true;
      }

      const k0 = quantKey(u0, v0);
      const o0 = vertexOwner.get(k0);
      if (o0 !== undefined) unite(t, o0);
      else vertexOwner.set(k0, t);

      const k1 = quantKey(u1, v1);
      const o1 = vertexOwner.get(k1);
      if (o1 !== undefined) unite(t, o1);
      else vertexOwner.set(k1, t);

      const k2 = quantKey(u2, v2);
      const o2 = vertexOwner.get(k2);
      if (o2 !== undefined) unite(t, o2);
      else vertexOwner.set(k2, t);

      // Coverage rasterization (bounding box + barycentric sample)
      const minX = Math.max(0, Math.floor(Math.min(u0, u1, u2) * gridDim));
      const maxX = Math.min(gridDim - 1, Math.ceil(Math.max(u0, u1, u2) * gridDim));
      const minY = Math.max(0, Math.floor(Math.min(v0, v1, v2) * gridDim));
      const maxY = Math.min(gridDim - 1, Math.ceil(Math.max(v0, v1, v2) * gridDim));
      const denom = (v1 - v2) * (u0 - u2) + (u2 - u1) * (v0 - v2);
      if (Math.abs(denom) > 1e-8) {
        for (let py = minY; py <= maxY; py++) {
          const pv = (py + 0.5) / gridDim;
          for (let px = minX; px <= maxX; px++) {
            const pu = (px + 0.5) / gridDim;
            const a = ((v1 - v2) * (pu - u2) + (u2 - u1) * (pv - v2)) / denom;
            const b = ((v2 - v0) * (pu - u2) + (u0 - u2) * (pv - v2)) / denom;
            const c = 1 - a - b;
            if (a >= -0.01 && b >= -0.01 && c >= -0.01) {
              covered[py * gridDim + px] = 1;
            }
          }
        }
      }
    }

    const rootToId = new Map<number, number>();
    const triToIsland = new Int32Array(triCount);
    const islandCounts: number[] = [];
    let localIslands = 0;

    for (let t = 0; t < triCount; t++) {
      const r = find(t);
      let id = rootToId.get(r);
      if (id === undefined) {
        id = localIslands++;
        rootToId.set(r, id);
        islandCounts.push(0);
      }
      triToIsland[t] = id;
      islandCounts[id]++;
    }

    const islands = new Map<number, Int32Array>();
    const cursors = new Int32Array(localIslands);
    for (let id = 0; id < localIslands; id++) {
      islands.set(id, new Int32Array(islandCounts[id]));
    }
    for (let t = 0; t < triCount; t++) {
      const id = triToIsland[t];
      islands.get(id)![cursors[id]++] = t;
    }

    const edgeVerts = edgeBuf.slice(0, edgeWrite);

    totalIslands += localIslands;
    meshes.push({
      meshUuid: mesh.uuid,
      meshName: mesh.name || "Mesh",
      triCount,
      uvs,
      edgeVerts,
      edgeMask,
      triMaterialIndex,
      materialUuids,
      islandCount: localIslands,
      triToIsland,
      islands,
    });
  });

  let coveredCount = 0;
  for (let i = 0; i < covered.length; i++) coveredCount += covered[i];
  const coveragePct = Math.round((coveredCount / covered.length) * 1000) / 10;

  return {
    meshes,
    hasUv0,
    hasUv1,
    totalIslands,
    coveragePct,
    hasUdim,
  };
}
