import * as THREE from "three";
import {
  getMegaViewShaderState,
  installMegaViewShader,
  type WireUniforms,
} from "./shaderHooks";

export function createWireUniforms(
  enabled = false,
  wireOnly = false,
  thickness = 1.2,
  colorHex = "#38BDF8"
): WireUniforms {
  return {
    uWire: { value: enabled ? 1 : 0 },
    uWireOnly: { value: wireOnly ? 1 : 0 },
    uWireThickness: { value: thickness },
    uWireColor: { value: new THREE.Color(colorHex) },
  };
}

/**
 * Expands indexed geometries to non-indexed so every triangle vertex can carry
 * distinct barycentric coordinates `aBary` for single-pass fwidth() wireframe lines.
 * Preserves triangle index ordering so raycast `faceIndex` stays consistent with UV islands.
 */
export function prepareBarycentricGeometry(root: THREE.Object3D): void {
  const converted = new Map<THREE.BufferGeometry, THREE.BufferGeometry>();
  const oldGeometries = new Set<THREE.BufferGeometry>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) return;
    let geom = mesh.geometry;
    if (!geom?.attributes?.position) return;
    if (geom.attributes.aBary) return;

    if (geom.index) {
      let expanded = converted.get(geom);
      if (!expanded) {
        const prevUserData = { ...geom.userData };
        expanded = geom.toNonIndexed();
        expanded.userData = prevUserData;
        converted.set(geom, expanded);
        oldGeometries.add(geom);
      }
      mesh.geometry = expanded;
      geom = expanded;
      if (geom.attributes.aBary) return;
    }

    const posCount = geom.attributes.position.count;
    const triCount = Math.floor(posCount / 3);
    const edgeMask = geom.userData?.mvEdgeMask as Uint8Array | undefined;
    const bary = new Float32Array(posCount * 3);

    for (let t = 0; t < triCount; t++) {
      const i = t * 3;
      const mask = edgeMask && t < edgeMask.length ? edgeMask[t] : 7;
      // bit 0 (1) => edge v1-v2 (bary.x), bit 1 (2) => edge v2-v0 (bary.y), bit 2 (4) => edge v0-v1 (bary.z)
      // Hidden diagonal edge => hold its bary component constant at 1.0 across all 3 vertices.
      const hideX = (mask & 1) === 0 ? 1 : 0;
      const hideY = (mask & 2) === 0 ? 1 : 0;
      const hideZ = (mask & 4) === 0 ? 1 : 0;

      // v0
      bary[i * 3 + 0] = 1;
      bary[i * 3 + 1] = hideY;
      bary[i * 3 + 2] = hideZ;
      // v1
      bary[(i + 1) * 3 + 0] = hideX;
      bary[(i + 1) * 3 + 1] = 1;
      bary[(i + 1) * 3 + 2] = hideZ;
      // v2
      bary[(i + 2) * 3 + 0] = hideX;
      bary[(i + 2) * 3 + 1] = hideY;
      bary[(i + 2) * 3 + 2] = 1;
    }
    geom.setAttribute("aBary", new THREE.BufferAttribute(bary, 3));
  });

  for (const old of oldGeometries) {
    old.dispose();
  }
}

export function attachWireToMaterial(material: THREE.Material, uniforms: WireUniforms) {
  if ((material as THREE.ShaderMaterial).isShaderMaterial) {
    // X-Ray ShaderMaterial handles wire uniforms directly in its own uniforms object
    return;
  }
  const state = getMegaViewShaderState(material);
  if (!state.wire) {
    state.wire = uniforms;
    installMegaViewShader(material);
    material.needsUpdate = true;
  }
}
