import * as THREE from "three";

const COPY_MAPS = [
  "map",
  "normalMap",
  "bumpMap",
  "aoMap",
  "emissiveMap",
  "alphaMap",
  "displacementMap",
  "lightMap",
] as const;

function shininessToRoughness(shininess?: number): number {
  const s = Math.max(0, Math.min(1000, shininess ?? 30));
  return Math.min(1, Math.max(0.04, Math.sqrt(2 / (s + 2))));
}

/**
 * Generates vertex normals on any mesh whose geometry omits them (common in FBX/OBJ exports),
 * avoiding normalize(0) NaN blackouts in PBR shaders.
 */
export function ensureVertexNormals(object: THREE.Object3D): number {
  let computed = 0;
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const g = mesh.geometry;
    if (g?.attributes?.position && !g.attributes.normal) {
      g.computeVertexNormals();
      computed++;
    }
  });
  return computed;
}

/**
 * Converts Phong/Lambert materials (produced by FBX/OBJ/DAE/3DS loaders) into PBR
 * MeshStandardMaterial so IBL studio lighting and PBR textures render accurately.
 */
export function normalizeMaterials(object: THREE.Object3D): number {
  let converted = 0;
  const cache = new Map<THREE.Material, THREE.Material>();

  const convert = (mat: THREE.Material): THREE.Material => {
    if (!mat) return mat;
    const isPhong = (mat as THREE.MeshPhongMaterial).isMeshPhongMaterial;
    const isLambert = (mat as THREE.MeshLambertMaterial).isMeshLambertMaterial;
    if (!isPhong && !isLambert) return mat;
    if (cache.has(mat)) return cache.get(mat)!;

    const src = mat as THREE.MeshPhongMaterial;
    const tint = src.color ? src.color.clone() : new THREE.Color(0xffffff);
    if (src.map && Math.abs(tint.r - tint.g) < 1e-4 && Math.abs(tint.g - tint.b) < 1e-4) {
      tint.setRGB(1, 1, 1);
    }

    const defaultRoughness = isPhong
      ? Math.min(0.85, Math.max(0.25, shininessToRoughness(src.shininess)))
      : 0.72;

    const std = new THREE.MeshStandardMaterial({
      name: src.name,
      color: tint,
      emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0x000000),
      emissiveIntensity: src.emissiveIntensity ?? 1,
      roughness: defaultRoughness,
      metalness: 0,
      transparent: src.transparent,
      opacity: src.opacity,
      alphaTest: src.alphaTest,
      side: src.side,
      vertexColors: src.vertexColors,
      flatShading: src.flatShading,
      depthWrite: src.depthWrite,
      wireframe: src.wireframe,
    });

    for (const key of COPY_MAPS) {
      if (src[key]) {
        (std as unknown as Record<string, unknown>)[key] = src[key];
      }
    }
    if (src.normalScale && std.normalScale) std.normalScale.copy(src.normalScale);
    if (src.bumpScale !== undefined) std.bumpScale = src.bumpScale;

    // Defer specularMap classification so sibling/FBX ORM discovery is not blocked
    if (src.specularMap) {
      std.userData.fbxSpecularMap = src.specularMap;
    }

    // Apply PBR directives parsed from OBJ .mtl (map_Pr, map_Pm, map_ao, map_orm, Pr, Pm)
    const mtlPbr = src.userData?.mvMtlPbr as
      | {
          roughness?: number;
          metalness?: number;
          roughnessMap?: THREE.Texture;
          metalnessMap?: THREE.Texture;
          aoMap?: THREE.Texture;
          packedTexture?: THREE.Texture;
          packedPreset?: string;
        }
      | undefined;
    if (mtlPbr) {
      if (mtlPbr.roughness !== undefined) std.roughness = mtlPbr.roughness;
      if (mtlPbr.metalness !== undefined) std.metalness = mtlPbr.metalness;
      if (mtlPbr.packedTexture) {
        std.roughnessMap = mtlPbr.packedTexture;
        std.metalnessMap = mtlPbr.packedTexture;
        std.aoMap = mtlPbr.packedTexture;
        std.roughness = 1;
        std.metalness = 1;
        std.aoMapIntensity = 1;
      }
      if (mtlPbr.roughnessMap) {
        std.roughnessMap = mtlPbr.roughnessMap;
        std.roughness = 1;
      }
      if (mtlPbr.metalnessMap) {
        std.metalnessMap = mtlPbr.metalnessMap;
        std.metalness = 1;
      }
      if (mtlPbr.aoMap) {
        std.aoMap = mtlPbr.aoMap;
        std.aoMapIntensity = 1;
      }
    }

    std.envMapIntensity = 1;
    std.needsUpdate = true;
    cache.set(mat, std);
    converted++;
    return std;
  };

  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (!mesh.material) return;
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(convert)
      : convert(mesh.material);
  });

  return converted;
}

export function fixColorSpaces(object: THREE.Object3D) {
  const linearSlots = [
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "displacementMap",
    "bumpMap",
    "alphaMap",
  ] as const;

  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m) continue;
      const std = m as THREE.MeshStandardMaterial;
      if (std.map) std.map.colorSpace = THREE.SRGBColorSpace;
      if (std.emissiveMap) std.emissiveMap.colorSpace = THREE.SRGBColorSpace;
      for (const slot of linearSlots) {
        const tex = std[slot];
        if (tex) tex.colorSpace = THREE.NoColorSpace;
      }
      std.needsUpdate = true;
    }
  });
}

export function ensureAoUv(object: THREE.Object3D) {
  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const g = mesh.geometry;
    if (!g?.attributes?.uv || g.attributes.uv1) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const needsUv1 = mats.some((m) => {
      const std = m as THREE.MeshStandardMaterial | null | undefined;
      return Boolean(std?.aoMap && std.aoMap.channel === 1);
    });
    if (needsUv1) {
      g.setAttribute("uv1", g.attributes.uv);
      g.userData.mvSyntheticUv1 = true;
    }
  });
}

export function ignoreDeadVertexColors(object: THREE.Object3D): number {
  let fixed = 0;
  const judged = new Map<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, boolean>();

  const isAllZero = (geometry: THREE.BufferGeometry): boolean => {
    const attr = geometry?.attributes?.color;
    if (!attr) return false;
    if (judged.has(attr)) return judged.get(attr)!;

    let dead = true;
    for (let i = 0; i < attr.count && dead; i++) {
      if (attr.getX(i) !== 0 || attr.getY(i) !== 0 || attr.getZ(i) !== 0) {
        dead = false;
      }
    }
    judged.set(attr, dead);
    return dead;
  };

  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    if (!isAllZero(mesh.geometry)) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || !m.vertexColors) continue;
      if (!(m as THREE.MeshStandardMaterial).map) continue;
      m.vertexColors = false;
      m.userData.deadVertexColors = true;
      m.needsUpdate = true;
      fixed++;
    }
  });

  return fixed;
}

export function resolveTransparency(object: THREE.Object3D) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const seen = new Set<string>();

  object.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      if (!m || seen.has(m.uuid)) continue;
      seen.add(m.uuid);
      const std = m as THREE.MeshStandardMaterial;
      if (!std.transparent || std.alphaTest > 0 || std.alphaMap || (std.opacity ?? 1) < 1) {
        continue;
      }
      const img = std.map?.image as CanvasImageSource & { width?: number };
      if (!img || !img.width || (std.map as THREE.CompressedTexture)?.isCompressedTexture) {
        continue;
      }
      try {
        const size = 96;
        canvas.width = size;
        canvas.height = size;
        ctx.clearRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        let min = 255;
        let between = 0;
        for (let i = 3; i < data.length; i += 4) {
          const a = data[i];
          if (a < min) min = a;
          if (a > 12 && a < 243) between++;
        }
        if (min >= 250) {
          std.transparent = false;
          std.depthWrite = true;
          std.needsUpdate = true;
        } else if (between / (size * size) < 0.02) {
          std.transparent = false;
          std.alphaTest = 0.5;
          std.depthWrite = true;
          std.needsUpdate = true;
        }
      } catch {
        // Ignore cross-origin / unreadable image sources
      }
    }
  });
}

/**
 * Centers the model around X/Z origin and rests its bounding box bottom on Y = 0,
 * scaling oversized/tiny models into a comfortable ~2.2-unit inspection sphere.
 */
export function fitModelToStage(object: THREE.Object3D): { radius: number; scale: number } {
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) {
      sm.frustumCulled = false;
      sm.skeleton?.update();
    }
  });

  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) {
    const bonePos = new THREE.Vector3();
    object.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        o.getWorldPosition(bonePos);
        box.expandByPoint(bonePos);
      }
    });
  }
  if (box.isEmpty()) return { radius: 1, scale: 1 };

  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
  const scale = 2.2 / maxDim;

  object.scale.multiplyScalar(scale);
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) sm.skeleton?.update();
  });

  const scaledBox = new THREE.Box3().setFromObject(object);
  if (scaledBox.isEmpty()) {
    const bonePos = new THREE.Vector3();
    object.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        o.getWorldPosition(bonePos);
        scaledBox.expandByPoint(bonePos);
      }
    });
  }
  const scaledCenter = scaledBox.getCenter(new THREE.Vector3());
  object.position.x -= scaledCenter.x;
  object.position.z -= scaledCenter.z;
  object.position.y -= scaledBox.min.y;
  object.updateMatrixWorld(true);
  object.traverse((o) => {
    const sm = o as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh) sm.skeleton?.update();
  });

  const finalBox = new THREE.Box3().setFromObject(object);
  if (finalBox.isEmpty()) {
    const bonePos = new THREE.Vector3();
    object.traverse((o) => {
      if ((o as THREE.Bone).isBone) {
        o.getWorldPosition(bonePos);
        finalBox.expandByPoint(bonePos);
      }
    });
  }
  const sphere = finalBox.getBoundingSphere(new THREE.Sphere());
  return { radius: Math.max(0.5, sphere.radius), scale };
}
