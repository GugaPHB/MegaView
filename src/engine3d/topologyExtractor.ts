import * as THREE from "three";
import { unzlibSync } from "three/examples/jsm/libs/fflate.module.js";

export interface TopologyStats {
  nativePolys: number;
  quads: number;
  ngons: number;
  tris: number;
  visibleHalfEdges: number;
  totalHalfEdges: number;
}

interface ParsedTopologyEntry {
  name: string;
  masks: Uint8Array;
  stats: TopologyStats;
}

function isAdjacentInPolygon(a: number, b: number, n: number): boolean {
  return (a + 1) % n === b || (b + 1) % n === a;
}

/**
 * Computes the 3-bit edge visibility mask for triangle `[i0, i1, i2]` produced when
 * triangulating an N-gon with local vertex indices `0..polyLen-1`:
 * - bit 0 (1): edge v1-v2 (controlled by bary.x)
 * - bit 1 (2): edge v2-v0 (controlled by bary.y)
 * - bit 2 (4): edge v0-v1 (controlled by bary.z)
 */
function polygonTriMask(i0: number, i1: number, i2: number, polyLen: number): number {
  if (polyLen <= 3) return 7;
  return (
    (isAdjacentInPolygon(i1, i2, polyLen) ? 1 : 0) |
    (isAdjacentInPolygon(i2, i0, polyLen) ? 2 : 0) |
    (isAdjacentInPolygon(i0, i1, polyLen) ? 4 : 0)
  );
}

function countBits3(mask: number): number {
  return (mask & 1) + ((mask >> 1) & 1) + ((mask >> 2) & 1);
}

function getMeshTriCount(geom: THREE.BufferGeometry): number {
  if (geom.index) return Math.floor(geom.index.count / 3);
  const pos = geom.attributes?.position;
  return pos ? Math.floor(pos.count / 3) : 0;
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (!mesh.geometry?.attributes?.position) return;
    out.push(mesh);
  });
  return out;
}

function cleanAttrName(raw: string): string {
  const nulIdx = raw.indexOf("\u0000\u0001");
  const base = nulIdx >= 0 ? raw.slice(0, nulIdx) : raw;
  const colons = base.indexOf("::");
  return (colons >= 0 ? base.slice(colons + 2) : base).trim();
}

// ============================================================================
// Wavefront OBJ Topology Extraction
// ============================================================================

export function applyObjTopologyMasks(objText: string, root: THREE.Object3D): void {
  const normalized = objText.replace(/\r\n/g, "\n").replace(/\\\n/g, "");
  const lines = normalized.split("\n");

  interface ObjAcc {
    name: string;
    masks: number[];
    stats: TopologyStats;
  }

  const groups: ObjAcc[] = [];
  let current: ObjAcc = {
    name: "",
    masks: [],
    stats: { nativePolys: 0, quads: 0, ngons: 0, tris: 0, visibleHalfEdges: 0, totalHalfEdges: 0 },
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimStart();
    if (!line || line[0] === "#") continue;

    const first = line[0];
    if (first === "f" && /\s/.test(line[1] || "")) {
      const tokens = line.slice(1).trim().split(/\s+/);
      let polyLen = 0;
      for (let t = 0; t < tokens.length; t++) {
        if (tokens[t].length > 0) polyLen++;
      }
      if (polyLen < 3) continue;

      current.stats.nativePolys++;
      if (polyLen === 4) current.stats.quads++;
      else if (polyLen > 4) current.stats.ngons++;

      if (polyLen === 3) {
        current.masks.push(7);
        current.stats.tris++;
        current.stats.visibleHalfEdges += 3;
        current.stats.totalHalfEdges += 3;
      } else {
        // OBJLoader fan triangulation: j = 1 .. polyLen - 2 => (0, j, j + 1)
        for (let j = 1; j < polyLen - 1; j++) {
          const mask = polygonTriMask(0, j, j + 1, polyLen);
          current.masks.push(mask);
          current.stats.tris++;
          current.stats.visibleHalfEdges += countBits3(mask);
          current.stats.totalHalfEdges += 3;
        }
      }
    } else if (/^[og](?:\s|$)/.test(line)) {
      const name = line.slice(1).trim();
      if (current.masks.length > 0) {
        groups.push(current);
        current = {
          name,
          masks: [],
          stats: {
            nativePolys: 0,
            quads: 0,
            ngons: 0,
            tris: 0,
            visibleHalfEdges: 0,
            totalHalfEdges: 0,
          },
        };
      } else {
        current.name = name;
      }
    }
  }
  if (current.masks.length > 0) {
    groups.push(current);
  }
  if (groups.length === 0) return;

  const meshes = collectMeshes(root);
  if (meshes.length === 0) return;

  // Exact per-object match when o/g splits match OBJLoader 1:1
  if (
    meshes.length === groups.length &&
    meshes.every((m, idx) => getMeshTriCount(m.geometry) === groups[idx].masks.length)
  ) {
    for (let i = 0; i < meshes.length; i++) {
      const g = groups[i];
      meshes[i].geometry.userData.mvEdgeMask = new Uint8Array(g.masks);
      meshes[i].geometry.userData.mvTopologyStats = { ...g.stats };
    }
    return;
  }

  // Fallback: slice concatenated stream if total triangle count aligns
  const totalParsed = groups.reduce((acc, g) => acc + g.masks.length, 0);
  const totalMeshes = meshes.reduce((acc, m) => acc + getMeshTriCount(m.geometry), 0);
  if (totalParsed === totalMeshes) {
    const allMasks = new Uint8Array(totalParsed);
    let writeOff = 0;
    for (const g of groups) {
      allMasks.set(g.masks, writeOff);
      writeOff += g.masks.length;
    }
    let readOff = 0;
    for (const m of meshes) {
      const tc = getMeshTriCount(m.geometry);
      m.geometry.userData.mvEdgeMask = allMasks.slice(readOff, readOff + tc);
      readOff += tc;
    }
  }
}

// ============================================================================
// Autodesk FBX Topology Extraction (Binary 32/64-bit & ASCII)
// ============================================================================

function isBinaryFbx(buf: ArrayBuffer): boolean {
  if (buf.byteLength < 27) return false;
  const magic = "Kaydara FBX Binary  ";
  const bytes = new Uint8Array(buf, 0, magic.length);
  for (let i = 0; i < magic.length; i++) {
    if (bytes[i] !== magic.charCodeAt(i)) return false;
  }
  return true;
}

interface RawFbxGeo {
  name: string;
  vertices: Float64Array | Float32Array | number[] | null;
  polygonVertexIndex: Int32Array | number[] | null;
}

function decodeFbxTypedArray(
  type: string,
  rawSlice: Uint8Array,
  arrLen: number,
  encoding: number
): Float64Array | Float32Array | Int32Array | null {
  const bytes: Uint8Array = encoding === 1 ? (unzlibSync(rawSlice) as Uint8Array) : rawSlice;
  const elemSize = type === "d" ? 8 : 4;
  const expectedBytes = arrLen * elemSize;
  if (bytes.byteLength < expectedBytes) return null;

  // Ensure alignment even when rawSlice starts at unaligned file offset
  const aligned = new Uint8Array(expectedBytes);
  aligned.set(bytes.subarray(0, expectedBytes));

  if (type === "d") return new Float64Array(aligned.buffer);
  if (type === "f") return new Float32Array(aligned.buffer);
  if (type === "i") return new Int32Array(aligned.buffer);
  return null;
}

function extractBinaryFbxGeometries(buf: ArrayBuffer): RawFbxGeo[] {
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const decoder = new TextDecoder("utf-8");
  const version = view.getUint32(23, true);
  const is64 = version >= 7500;
  const sentinelSize = is64 ? 25 : 13;

  let offset = 27;
  const geometries: RawFbxGeo[] = [];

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

  const skipProp = () => {
    const type = String.fromCharCode(bytes[offset++]);
    switch (type) {
      case "Y":
        offset += 2;
        break;
      case "C":
        offset += 1;
        break;
      case "I":
      case "F":
        offset += 4;
        break;
      case "D":
      case "L":
        offset += 8;
        break;
      case "S":
      case "R": {
        const len = view.getUint32(offset, true);
        offset += 4 + len;
        break;
      }
      case "f":
      case "d":
      case "l":
      case "i":
      case "b":
      case "c": {
        const arrLen = view.getUint32(offset, true);
        const encoding = view.getUint32(offset + 4, true);
        const compLen = view.getUint32(offset + 8, true);
        offset += 12;
        if (encoding === 0) {
          const elemSize = type === "d" || type === "l" ? 8 : type === "b" || type === "c" ? 1 : 4;
          offset += arrLen * elemSize;
        } else {
          offset += compLen;
        }
        break;
      }
      default:
        throw new Error(`Unsupported FBX prop type: ${type}`);
    }
  };

  const readStringOrArrayProp = (wantArray: boolean): string | Float64Array | Float32Array | Int32Array | null => {
    const type = String.fromCharCode(bytes[offset++]);
    if (type === "S") {
      const len = view.getUint32(offset, true);
      offset += 4;
      const s = decoder.decode(bytes.subarray(offset, offset + len));
      offset += len;
      return s;
    }
    if (wantArray && (type === "d" || type === "f" || type === "i")) {
      const arrLen = view.getUint32(offset, true);
      const encoding = view.getUint32(offset + 4, true);
      const compLen = view.getUint32(offset + 8, true);
      offset += 12;
      const byteLen =
        encoding === 0 ? arrLen * (type === "d" ? 8 : 4) : compLen;
      const slice = bytes.subarray(offset, offset + byteLen);
      offset += byteLen;
      return decodeFbxTypedArray(type, slice, arrLen, encoding);
    }
    offset--; // rewind and reuse skipProp
    skipProp();
    return null;
  };

  interface NodeHead {
    endOffset: number;
    numProps: number;
    propListLen: number;
    name: string;
    propStart: number;
    childStart: number;
  }

  const readNodeHeader = (): NodeHead | null => {
    if (offset + sentinelSize > buf.byteLength) return null;
    const endOffset = readUint();
    const numProps = readUint();
    const propListLen = readUint();
    const nameLen = bytes[offset++];
    if (endOffset === 0) return null;
    const name = decoder.decode(bytes.subarray(offset, offset + nameLen));
    offset += nameLen;
    const propStart = offset;
    const childStart = propStart + propListLen;
    return { endOffset, numProps, propListLen, name, propStart, childStart };
  };

  const iterateChildren = (startPos: number, limitEnd: number, onChild: (n: NodeHead) => void) => {
    offset = startPos;
    while (offset + sentinelSize <= limitEnd) {
      const n = readNodeHeader();
      if (!n) break;
      onChild(n);
      offset = n.endOffset;
    }
  };

  while (offset + sentinelSize <= buf.byteLength) {
    const top = readNodeHeader();
    if (!top) break;

    if (top.name === "Objects") {
      iterateChildren(top.childStart, top.endOffset, (objNode) => {
        if (objNode.name !== "Geometry") return;

        // Read Geometry attrName (2nd property) and attrType (3rd property)
        offset = objNode.propStart;
        let attrName = "";
        let attrType = "";
        for (let p = 0; p < Math.min(3, objNode.numProps); p++) {
          if (p === 1 || p === 2) {
            const val = readStringOrArrayProp(false);
            if (typeof val === "string") {
              if (p === 1) attrName = cleanAttrName(val);
              else attrType = val;
            }
          } else {
            skipProp();
          }
        }
        if (attrType && attrType !== "Mesh") return;

        let vertices: Float64Array | Float32Array | null = null;
        let polygonVertexIndex: Int32Array | null = null;

        iterateChildren(objNode.childStart, objNode.endOffset, (sub) => {
          if (sub.name === "Vertices" && sub.numProps >= 1) {
            offset = sub.propStart;
            const v = readStringOrArrayProp(true);
            if (v instanceof Float64Array || v instanceof Float32Array) vertices = v;
          } else if (sub.name === "PolygonVertexIndex" && sub.numProps >= 1) {
            offset = sub.propStart;
            const idx = readStringOrArrayProp(true);
            if (idx instanceof Int32Array) polygonVertexIndex = idx;
          }
        });

        if (vertices && polygonVertexIndex) {
          geometries.push({ name: attrName, vertices, polygonVertexIndex });
        }
      });
    }

    offset = top.endOffset;
  }

  return geometries;
}

function findMatchingBraceEnd(text: string, openBraceIdx: number): number {
  let depth = 0;
  let inString = false;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === 34 /* " */) {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === 123 /* { */) depth++;
    else if (ch === 125 /* } */) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

function extractAsciiFbxNumberBlock(block: string, label: string): number[] | null {
  const re = new RegExp(`\\b${label}:\\s*\\*\\d+\\s*\\{`);
  const m = re.exec(block);
  if (!m) return null;
  const openIdx = block.indexOf("{", m.index);
  if (openIdx < 0) return null;
  const closeIdx = findMatchingBraceEnd(block, openIdx);
  const body = block.slice(openIdx + 1, closeIdx);
  const aMatch = /\ba:\s*([^\n}]+(?:\n[^\n}]+)*)/.exec(body);
  if (!aMatch) return null;
  const nums = aMatch[1].match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g);
  if (!nums) return null;
  return nums.map(Number);
}

function extractAsciiFbxGeometries(buf: ArrayBuffer): RawFbxGeo[] {
  const text = new TextDecoder("utf-8").decode(buf);
  const geometries: RawFbxGeo[] = [];
  const geoRe = /^\s*Geometry:\s*(-?\d+)\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"[^{]*\{/gm;
  let m: RegExpExecArray | null;

  while ((m = geoRe.exec(text)) !== null) {
    const attrName = cleanAttrName(m[2]);
    const attrType = m[3];
    if (attrType && attrType !== "Mesh") continue;

    const openIdx = text.indexOf("{", m.index + m[0].length - 1);
    if (openIdx < 0) continue;
    const closeIdx = findMatchingBraceEnd(text, openIdx);
    const geoBlock = text.slice(openIdx, closeIdx + 1);

    const vertices = extractAsciiFbxNumberBlock(geoBlock, "Vertices");
    const polygonVertexIndex = extractAsciiFbxNumberBlock(geoBlock, "PolygonVertexIndex");
    if (vertices && polygonVertexIndex) {
      geometries.push({ name: attrName, vertices, polygonVertexIndex });
    }
    geoRe.lastIndex = closeIdx + 1;
  }

  return geometries;
}

function buildFbxEntry(raw: RawFbxGeo): ParsedTopologyEntry | null {
  const verts = raw.vertices;
  const indices = raw.polygonVertexIndex;
  if (!verts || !indices || indices.length === 0) return null;

  const masks: number[] = [];
  const stats: TopologyStats = {
    nativePolys: 0,
    quads: 0,
    ngons: 0,
    tris: 0,
    visibleHalfEdges: 0,
    totalHalfEdges: 0,
  };

  let polyVertIndices: number[] = [];
  const polyPositions: THREE.Vector3[] = [];
  const normal = new THREE.Vector3();
  const up = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const bitangent = new THREE.Vector3();

  for (let i = 0; i < indices.length; i++) {
    let idx = indices[i];
    let endOfFace = false;
    if (idx < 0) {
      idx = idx ^ -1;
      endOfFace = true;
    }
    polyVertIndices.push(idx);
    if (!endOfFace) continue;

    const L = polyVertIndices.length;
    if (L >= 3) {
      stats.nativePolys++;
      if (L === 4) stats.quads++;
      else if (L > 4) stats.ngons++;

      if (L === 3) {
        masks.push(7);
        stats.tris++;
        stats.visibleHalfEdges += 3;
        stats.totalHalfEdges += 3;
      } else {
        // Replicate FBXLoader GeometryParser.genFace earcut projection exactly
        polyPositions.length = 0;
        for (let k = 0; k < L; k++) {
          const vi = polyVertIndices[k] * 3;
          polyPositions.push(new THREE.Vector3(verts[vi] ?? 0, verts[vi + 1] ?? 0, verts[vi + 2] ?? 0));
        }

        normal.set(0, 0, 0);
        for (let k = 0; k < L; k++) {
          const curr = polyPositions[k];
          const next = polyPositions[(k + 1) % L];
          normal.x += (curr.y - next.y) * (curr.z + next.z);
          normal.y += (curr.z - next.z) * (curr.x + next.x);
          normal.z += (curr.x - next.x) * (curr.y + next.y);
        }
        normal.normalize();

        if (Math.abs(normal.z) > 0.5) up.set(0, 1, 0);
        else up.set(0, 0, 1);
        tangent.crossVectors(up, normal).normalize();
        bitangent.crossVectors(normal, tangent).normalize();

        const contour = polyPositions.map((v) => new THREE.Vector2(v.dot(tangent), v.dot(bitangent)));
        const triangles = THREE.ShapeUtils.triangulateShape(contour, []);
        for (let t = 0; t < triangles.length; t++) {
          const [i0, i1, i2] = triangles[t];
          const mask = polygonTriMask(i0, i1, i2, L);
          masks.push(mask);
          stats.tris++;
          stats.visibleHalfEdges += countBits3(mask);
          stats.totalHalfEdges += 3;
        }
      }
    }

    polyVertIndices = [];
  }

  return {
    name: raw.name,
    masks: new Uint8Array(masks),
    stats,
  };
}

export function applyFbxTopologyMasks(buffer: ArrayBuffer, root: THREE.Object3D): void {
  try {
    const rawGeos = isBinaryFbx(buffer)
      ? extractBinaryFbxGeometries(buffer)
      : extractAsciiFbxGeometries(buffer);

    if (rawGeos.length === 0) return;

    const entries: ParsedTopologyEntry[] = [];
    for (const raw of rawGeos) {
      const entry = buildFbxEntry(raw);
      if (entry) entries.push(entry);
    }
    if (entries.length === 0) return;

    const meshes = collectMeshes(root);
    const used = new Set<number>();

    // Pass 1: match by clean geometry name + exact triangle count
    for (const mesh of meshes) {
      const geom = mesh.geometry;
      const triCount = getMeshTriCount(geom);
      const cleanName = cleanAttrName(geom.name || "");
      if (!cleanName) continue;

      const idx = entries.findIndex(
        (e, i) => !used.has(i) && e.name === cleanName && e.masks.length === triCount
      );
      if (idx >= 0) {
        used.add(idx);
        geom.userData.mvEdgeMask = entries[idx].masks;
        geom.userData.mvTopologyStats = { ...entries[idx].stats };
      }
    }

    // Pass 2: match remaining meshes in order by exact triangle count
    for (const mesh of meshes) {
      const geom = mesh.geometry;
      if (geom.userData.mvEdgeMask) continue;
      const triCount = getMeshTriCount(geom);
      const idx = entries.findIndex((e, i) => !used.has(i) && e.masks.length === triCount);
      if (idx >= 0) {
        used.add(idx);
        geom.userData.mvEdgeMask = entries[idx].masks;
        geom.userData.mvTopologyStats = { ...entries[idx].stats };
      }
    }
  } catch (err) {
    console.warn("[MegaView] FBX topology mask extraction skipped:", err);
  }
}
