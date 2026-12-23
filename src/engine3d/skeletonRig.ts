import * as THREE from "three";
import type { RigSummary } from "../types/megaview";

interface BoneLink {
  parent: THREE.Bone;
  child: THREE.Bone;
}

const PARENT_COLOR = new THREE.Color("#38BDF8");
const CHILD_COLOR = new THREE.Color("#FBBF24");

/**
 * Renders an X-Ray skeleton overlay (bone links + joint octahedra) synced with
 * live Bone world matrices without per-frame heap allocations.
 */
export class SkeletonVisualizer {
  public readonly group = new THREE.Group();
  private readonly root: THREE.Object3D;
  private readonly bones: THREE.Bone[] = [];
  private readonly links: BoneLink[] = [];
  private readonly skinnedMeshCount: number;
  private readonly jointScale: number;

  private lineGeom: THREE.BufferGeometry | null = null;
  private lineMat: THREE.LineBasicMaterial | null = null;
  private linePositions: Float32Array | null = null;
  private jointsMesh: THREE.InstancedMesh | null = null;
  private jointGeom: THREE.OctahedronGeometry | null = null;
  private jointMat: THREE.MeshBasicMaterial | null = null;

  private readonly tmpPosA = new THREE.Vector3();
  private readonly tmpPosB = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpMat = new THREE.Matrix4();

  constructor(root: THREE.Object3D, modelRadius: number) {
    this.root = root;
    this.group.name = "MegaViewSkeletonOverlay";
    this.group.visible = false;
    this.jointScale = Math.max(0.014, modelRadius * 0.018);
    this.tmpScale.set(this.jointScale, this.jointScale, this.jointScale);

    const boneSet = new Set<THREE.Bone>();
    let skinnedCount = 0;

    root.traverse((obj) => {
      if ((obj as THREE.Bone).isBone) {
        boneSet.add(obj as THREE.Bone);
      }
      const sm = obj as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) {
        skinnedCount++;
        for (const b of sm.skeleton.bones) {
          if (b) boneSet.add(b);
        }
      }
    });

    this.skinnedMeshCount = skinnedCount;
    this.bones = Array.from(boneSet);

    for (const bone of this.bones) {
      if (bone.parent && boneSet.has(bone.parent as THREE.Bone)) {
        this.links.push({
          parent: bone.parent as THREE.Bone,
          child: bone,
        });
      }
    }

    if (this.links.length > 0) {
      this.linePositions = new Float32Array(this.links.length * 6);
      const colors = new Float32Array(this.links.length * 6);
      for (let i = 0; i < this.links.length; i++) {
        colors[i * 6 + 0] = PARENT_COLOR.r;
        colors[i * 6 + 1] = PARENT_COLOR.g;
        colors[i * 6 + 2] = PARENT_COLOR.b;
        colors[i * 6 + 3] = CHILD_COLOR.r;
        colors[i * 6 + 4] = CHILD_COLOR.g;
        colors[i * 6 + 5] = CHILD_COLOR.b;
      }

      this.lineGeom = new THREE.BufferGeometry();
      this.lineGeom.setAttribute("position", new THREE.BufferAttribute(this.linePositions, 3));
      this.lineGeom.setAttribute("color", new THREE.BufferAttribute(colors, 3));
      this.lineMat = new THREE.LineBasicMaterial({
        vertexColors: true,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.95,
      });

      const lines = new THREE.LineSegments(this.lineGeom, this.lineMat);
      lines.renderOrder = 10;
      lines.frustumCulled = false;
      this.group.add(lines);
    }

    if (this.bones.length > 0) {
      this.jointGeom = new THREE.OctahedronGeometry(1, 0);
      this.jointMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0.95,
      });
      this.jointsMesh = new THREE.InstancedMesh(this.jointGeom, this.jointMat, this.bones.length);
      this.jointsMesh.renderOrder = 11;
      this.jointsMesh.frustumCulled = false;
      this.jointsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(this.jointsMesh);
      this.update();
    }
  }

  public getSummary(): RigSummary {
    return {
      hasSkeleton: this.bones.length > 0,
      boneCount: this.bones.length,
      skinnedMeshCount: this.skinnedMeshCount,
      boneNames: this.bones.map((b, i) => b.name || `Bone_${i}`),
    };
  }

  public update(): void {
    if (this.bones.length === 0) return;
    this.root.updateMatrixWorld(true);

    if (this.linePositions && this.lineGeom) {
      for (let i = 0; i < this.links.length; i++) {
        const link = this.links[i];
        link.parent.getWorldPosition(this.tmpPosA);
        link.child.getWorldPosition(this.tmpPosB);
        const o = i * 6;
        this.linePositions[o + 0] = this.tmpPosA.x;
        this.linePositions[o + 1] = this.tmpPosA.y;
        this.linePositions[o + 2] = this.tmpPosA.z;
        this.linePositions[o + 3] = this.tmpPosB.x;
        this.linePositions[o + 4] = this.tmpPosB.y;
        this.linePositions[o + 5] = this.tmpPosB.z;
      }
      (this.lineGeom.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    if (this.jointsMesh) {
      for (let i = 0; i < this.bones.length; i++) {
        this.bones[i].getWorldPosition(this.tmpPosA);
        this.bones[i].getWorldQuaternion(this.tmpQuat);
        this.tmpMat.compose(this.tmpPosA, this.tmpQuat, this.tmpScale);
        this.jointsMesh.setMatrixAt(i, this.tmpMat);
      }
      this.jointsMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    this.lineGeom?.dispose();
    this.lineMat?.dispose();
    this.jointGeom?.dispose();
    this.jointMat?.dispose();
    this.group.clear();
  }
}
