import * as THREE from "three";

export function texturesOf(material: THREE.Material, into = new Set<THREE.Texture>()): Set<THREE.Texture> {
  for (const val of Object.values(material)) {
    if (val && typeof val === "object" && (val as THREE.Texture).isTexture) {
      into.add(val as THREE.Texture);
    }
  }
  return into;
}

export function releaseMaterials(
  materials: Iterable<THREE.Material | THREE.Material[] | null | undefined>,
  keep = new Set<THREE.Texture>()
): { materials: number; textures: number } {
  const seen = new Set<THREE.Material>();
  const maps = new Set<THREE.Texture>();

  for (const entry of materials) {
    const list = Array.isArray(entry) ? entry : [entry];
    for (const m of list) {
      if (!m || !m.isMaterial || seen.has(m)) continue;
      seen.add(m);
      texturesOf(m, maps);
      m.dispose();
    }
  }

  let textures = 0;
  for (const t of maps) {
    if (keep.has(t)) continue;
    t.dispose();
    textures++;
  }
  return { materials: seen.size, textures };
}

export function releaseSubtree(
  root: THREE.Object3D,
  keep = new Set<THREE.Texture>()
): { geometries: number; materials: number; textures: number } {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials: Array<THREE.Material | THREE.Material[]> = [];

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) geometries.add(mesh.geometry);
    if (mesh.material) materials.push(mesh.material);
  });

  for (const g of geometries) {
    g.dispose();
  }
  return { geometries: geometries.size, ...releaseMaterials(materials, keep) };
}
