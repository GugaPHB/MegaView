import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { channelIndex, PACKING_PRESETS } from "../lib/packingPresets";
import type {
  AnimationClipSummary,
  DecodedTextureData,
  FileContext,
  LightingPresetId,
  MaterialSlotKind,
  MaterialSlotSummary,
  MaterialSummary,
  MeshStats,
  NormalConvention,
  PackingPresetId,
  RigSummary,
  ShadingMode,
  SkeletonViewMode,
} from "../types/megaview";
import { LightingRig } from "./lighting";
import { StillRefiner } from "./refiner";
import type { XrayUniforms } from "./shaderHooks";
import { applyViewerToneMapping } from "./toneMapping";
import { loadModelFromFile } from "./loaders";
import {
  ensureAoUv,
  ensureVertexNormals,
  fitModelToStage,
  fixColorSpaces,
  ignoreDeadVertexColors,
  normalizeMaterials,
  resolveTransparency,
} from "./normalizer";
import {
  applyNormalConventionToMaterial,
  assignTextureFileToMaterial,
  clearTextureSlotOnMaterial,
  scanAndApplySiblingTextures,
  setMaterialPackingPreset,
} from "./pbrPacking";
import { releaseSubtree } from "./release";
import { extractTextureAsDecoded2D, ShadingController } from "./shadingModes";
import { SkeletonVisualizer } from "./skeletonRig";
import { extractUvSceneData, type UvSceneData } from "./uvExtractor";
import { createWireUniforms } from "./wireframe";

export interface ChannelStripThumb {
  mode: ShadingMode;
  label: string;
  dataUrl: string;
}

export interface UvBackgroundMapOption {
  id: string;
  label: string;
  shortLabel: string;
  texture: THREE.Texture;
  channel: -1 | 0 | 1 | 2 | 3; // -1 = RGB full color; 0..3 = single channel in grayscale
  invert?: boolean;
  thumbUrl?: string | null;
}

export class Viewer3D {
  private canvas: HTMLCanvasElement;
  public renderer: THREE.WebGLRenderer;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public controls: OrbitControls;
  private lighting: LightingRig;
  private refiner: StillRefiner;
  private gridHelper: THREE.GridHelper;
  private modelGroup = new THREE.Group();
  private highlightGroup = new THREE.Group();
  private modelRadius = 1.4;

  private wireUniforms = createWireUniforms(false, false, 1.2, "#38BDF8");
  private xrayUniforms: XrayUniforms = {
    uXrayOpacity: { value: 0.35 },
    uFresnelEdge: { value: 0.65 },
  };
  public shading: ShadingController;

  private uvData0: UvSceneData | null = null;
  private uvData1: UvSceneData | null = null;
  private lastSize = { w: 0, h: 0, dpr: 0 };
  private needsRender = true;
  private disposed = false;
  private rafId = 0;

  private mixer: THREE.AnimationMixer | null = null;
  private clips: THREE.AnimationClip[] = [];
  private activeAction: THREE.AnimationAction | null = null;
  private activeClipIndex = -1;
  private animPlaying = false;
  private animLoop = true;
  private animSpeed = 1.0;
  private lastRafTime = 0;
  private lastUiEmitTime = 0;
  private skeletonRig: SkeletonVisualizer | null = null;
  private skeletonMode: SkeletonViewMode = "hidden";
  private showShadows = true;

  private onCameraUpdate?: (q: THREE.Quaternion) => void;
  private onIslandPick?: (sel: { meshUuid: string; islandId: number } | null) => void;
  private onAnimationTick?: (time: number, playing: boolean) => void;

  constructor(
    canvas: HTMLCanvasElement,
    callbacks?: {
      onCameraUpdate?: (q: THREE.Quaternion) => void;
      onIslandPick?: (sel: { meshUuid: string; islandId: number } | null) => void;
      onAnimationTick?: (time: number, playing: boolean) => void;
    }
  ) {
    this.canvas = canvas;
    this.onCameraUpdate = callbacks?.onCameraUpdate;
    this.onIslandPick = callbacks?.onIslandPick;
    this.onAnimationTick = callbacks?.onAnimationTick;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: "high-performance",
      alpha: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    applyViewerToneMapping(this.renderer);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;

    // Vale para toda textura criada daqui em diante: nitidez em superfícies vistas de lado.
    THREE.Texture.DEFAULT_ANISOTROPY = this.renderer.capabilities.getMaxAnisotropy();

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x121418);

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.02, 200);
    this.camera.position.set(2.4, 1.5, 2.8);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0.7, 0);
    this.controls.addEventListener("change", () => {
      this.onCameraUpdate?.(this.camera.quaternion);
      this.invalidate();
    });

    // Preset e intensidades vêm do estado do app, por setLighting().
    this.lighting = new LightingRig(this.renderer, this.scene);
    this.refiner = new StillRefiner(
      this.renderer,
      this.camera,
      this.lighting,
      () => this.shading.render(this.renderer, this.scene, this.camera),
      () => this.shading.isTranslucent
    );

    this.gridHelper = new THREE.GridHelper(10, 20, 0x2a3140, 0x1d212b);
    this.gridHelper.position.y = 0;
    this.scene.add(this.gridHelper);

    this.scene.add(this.modelGroup);
    this.scene.add(this.highlightGroup);
    this.shading = new ShadingController(this.wireUniforms, this.xrayUniforms);

    this.resize();
    this.startLoop();
  }

  private startLoop() {
    this.lastRafTime = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(tick);
      const dt = Math.min(0.1, Math.max(0, (now - this.lastRafTime) / 1000));
      this.lastRafTime = now;

      if (this.mixer && this.animPlaying && this.activeAction) {
        this.mixer.update(dt * this.animSpeed);
        this.modelGroup.updateMatrixWorld(true);
        if (this.skeletonRig?.group.visible) {
          this.skeletonRig.update();
        }
        if (this.showShadows) {
          this.renderer.shadowMap.needsUpdate = true;
        }
        this.needsRender = true;

        if (now - this.lastUiEmitTime >= 40) {
          this.lastUiEmitTime = now;
          this.onAnimationTick?.(this.activeAction.time, this.animPlaying);
        }
      }

      const moved = this.controls.update();
      if (moved || this.needsRender) {
        this.needsRender = false;
        if (this.canvas.clientWidth >= 2 && this.canvas.clientHeight >= 2) {
          this.shading.render(this.renderer, this.scene, this.camera);
          this.refiner.reset(now);
        }
      } else if (!this.animPlaying) {
        this.refiner.step(now);
      }
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public invalidate() {
    this.needsRender = true;
  }

  public markShadowDirty() {
    this.renderer.shadowMap.needsUpdate = true;
  }

  public resize() {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (w === this.lastSize.w && h === this.lastSize.h && dpr === this.lastSize.dpr) {
      return;
    }
    this.lastSize = { w, h, dpr };
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  public async loadModel(ctx: FileContext): Promise<{
    materials: MaterialSummary[];
    stats: MeshStats;
    uv0: UvSceneData;
    uv1: UvSceneData;
    mapOptions: UvBackgroundMapOption[];
    animations: AnimationClipSummary[];
    rigInfo: RigSummary;
    defaultSkeletonMode: SkeletonViewMode;
  }> {
    this.clearCurrentModel();

    const { object, animations } = await loadModelFromFile(
      ctx.path,
      ctx.ext,
      ctx.folder,
      ctx.textureCandidates,
      this.renderer
    );

    ensureVertexNormals(object);
    normalizeMaterials(object);
    await scanAndApplySiblingTextures(object, ctx.textureCandidates, ctx.name);
    fixColorSpaces(object);
    ensureAoUv(object);
    ignoreDeadVertexColors(object);
    resolveTransparency(object);

    object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });

    const fit = fitModelToStage(object);
    this.modelRadius = fit.radius;
    this.modelGroup.add(object);
    // Animações podem sair da caixa da pose inicial: folga maior para a sombra não ser cortada.
    const modelBox = new THREE.Box3().setFromObject(object);
    this.lighting.fitShadows(
      modelBox.isEmpty() ? new THREE.Vector3() : modelBox.getCenter(new THREE.Vector3()),
      fit.radius * (animations.length ? 1.6 : 1.05)
    );
    this.shading.bindRoot(this.modelGroup);
    this.frameCamera();

    const uv0 = extractUvSceneData(this.modelGroup, 0);
    const uv1 = extractUvSceneData(this.modelGroup, 1);
    this.uvData0 = uv0;
    this.uvData1 = uv1;

    const materials = this.shading.summarizeMaterials();
    const stats = this.computeStats(uv0, uv1, materials.length);
    const mapOptions = this.getUvMapOptions(null, materials);

    this.skeletonRig = new SkeletonVisualizer(this.modelGroup, this.modelRadius);
    this.scene.add(this.skeletonRig.group);
    const rigInfo = this.skeletonRig.getSummary();
    const defaultSkeletonMode: SkeletonViewMode =
      rigInfo.hasSkeleton && stats.meshes === 0 ? "overlay" : "hidden";
    this.setSkeletonMode(defaultSkeletonMode);

    this.clips = animations.map((clip, i) => {
      if (!clip.name || !clip.name.trim()) {
        clip.name = `Animation ${i + 1}`;
      }
      return clip;
    });
    const clipSummaries: AnimationClipSummary[] = this.clips.map((clip, index) => ({
      index,
      name: clip.name || `Animation ${index + 1}`,
      duration: Math.max(0, clip.duration),
      trackCount: clip.tracks.length,
    }));

    if (this.clips.length > 0) {
      this.mixer = new THREE.AnimationMixer(object);
      this.mixer.addEventListener("finished", () => {
        if (!this.animLoop) {
          this.animPlaying = false;
          const t = this.activeAction?.time ?? 0;
          this.onAnimationTick?.(t, false);
          this.invalidate();
        }
      });
      this.selectAnimation(0, false);
    }

    this.markShadowDirty();
    this.invalidate();
    return {
      materials,
      stats,
      uv0,
      uv1,
      mapOptions,
      animations: clipSummaries,
      rigInfo,
      defaultSkeletonMode,
    };
  }

  public getUvMapOptions(
    selectedMaterialUuid: string | null,
    precomputedMaterials?: MaterialSummary[]
  ): UvBackgroundMapOption[] {
    const mats = precomputedMaterials ?? this.shading.summarizeMaterials();
    if (!mats.length) return [];

    const ordered = selectedMaterialUuid
      ? mats.filter((m) => m.uuid === selectedMaterialUuid)
      : [...mats].sort((a, b) => b.triangles - a.triangles);
    if (!ordered.length) return [];

    const options: UvBackgroundMapOption[] = [];
    const seenIds = new Set<string>();
    const pushUnique = (opt: UvBackgroundMapOption) => {
      if (seenIds.has(opt.id)) return;
      seenIds.add(opt.id);
      options.push(opt);
    };

    const findSlot = (
      kind: MaterialSlotKind
    ): { mat: MaterialSummary; slot: MaterialSlotSummary; tex: THREE.Texture } | null => {
      for (const m of ordered) {
        const slot = m.slots.find((s) => s.kind === kind && s.hasTexture);
        if (!slot) continue;
        const tex = this.shading.getSlotTexture(m.uuid, kind);
        if (tex) return { mat: m, slot, tex };
      }
      return null;
    };

    const albedoHit = findSlot("albedo");
    if (albedoHit) {
      pushUnique({
        id: "albedo",
        label: albedoHit.slot.textureName ? `Albedo · ${albedoHit.slot.textureName}` : "Albedo",
        shortLabel: "Albedo",
        texture: albedoHit.tex,
        channel: -1,
        thumbUrl: albedoHit.slot.thumbUrl,
      });
    }

    const normalHit = findSlot("normal");
    if (normalHit) {
      pushUnique({
        id: "normal",
        label: normalHit.slot.textureName ? `Normal · ${normalHit.slot.textureName}` : "Normal",
        shortLabel: "Normal",
        texture: normalHit.tex,
        channel: -1,
        thumbUrl: normalHit.slot.thumbUrl,
      });
    }

    const packedHit = findSlot("packed");
    if (packedHit) {
      const preset = PACKING_PRESETS[packedHit.mat.packingPreset];
      const badge = preset.badge || "ORM";
      const chBadge = (c: "r" | "g" | "b" | "a") => c.toUpperCase();
      pushUnique({
        id: "packed",
        label: `${badge} (RGB)`,
        shortLabel: badge,
        texture: packedHit.tex,
        channel: -1,
        thumbUrl: packedHit.slot.thumbUrl,
      });

      const mapping = packedHit.mat.mapping;
      if (mapping.ao !== "none") {
        pushUnique({
          id: "packed:ao",
          label: `${badge} · ${chBadge(mapping.ao)} (AO)`,
          shortLabel: `${badge}·AO`,
          texture: packedHit.tex,
          channel: channelIndex(mapping.ao) as 0 | 1 | 2 | 3,
          thumbUrl: packedHit.slot.thumbUrl,
        });
      }
      if (mapping.roughness !== "none") {
        pushUnique({
          id: "packed:roughness",
          label: `${badge} · ${chBadge(mapping.roughness)} (Roughness${mapping.invertRoughness ? " Inv" : ""})`,
          shortLabel: `${badge}·Rgh`,
          texture: packedHit.tex,
          channel: channelIndex(mapping.roughness) as 0 | 1 | 2 | 3,
          invert: mapping.invertRoughness,
          thumbUrl: packedHit.slot.thumbUrl,
        });
      }
      if (mapping.metalness !== "none") {
        pushUnique({
          id: "packed:metalness",
          label: `${badge} · ${chBadge(mapping.metalness)} (Metalness)`,
          shortLabel: `${badge}·Met`,
          texture: packedHit.tex,
          channel: channelIndex(mapping.metalness) as 0 | 1 | 2 | 3,
          thumbUrl: packedHit.slot.thumbUrl,
        });
      }
    }

    for (const kind of ["roughness", "metalness", "ao", "emissive", "opacity"] as const) {
      const hit = findSlot(kind);
      if (!hit) continue;
      const shortMap: Record<typeof kind, string> = {
        roughness: "Rough",
        metalness: "Metal",
        ao: "AO",
        emissive: "Emissive",
        opacity: "Opacity",
      };
      const labelMap: Record<typeof kind, string> = {
        roughness: "Roughness",
        metalness: "Metalness",
        ao: "Ambient Occlusion",
        emissive: "Emissive",
        opacity: "Opacity",
      };
      pushUnique({
        id: kind,
        label: hit.slot.textureName ? `${labelMap[kind]} · ${hit.slot.textureName}` : labelMap[kind],
        shortLabel: shortMap[kind],
        texture: hit.tex,
        channel: -1,
        thumbUrl: hit.slot.thumbUrl,
      });
    }

    return options;
  }

  private computeStats(uv0: UvSceneData, uv1: UvSceneData, matCount: number): MeshStats {
    let triangles = 0;
    let vertices = 0;
    let meshes = 0;
    this.modelGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh) return;
      meshes++;
      const g = m.geometry;
      if (!g) return;
      const pos = g.attributes.position?.count ?? 0;
      vertices += pos;
      triangles += g.index ? Math.floor(g.index.count / 3) : Math.floor(pos / 3);
    });

    return {
      triangles,
      vertices,
      meshes,
      materials: matCount,
      hasUv0: uv0.hasUv0,
      hasUv1: uv1.hasUv1,
      uvIslandCount: uv0.totalIslands,
      uvCoveragePct: uv0.coveragePct,
      hasUdim: uv0.hasUdim,
    };
  }

  public frameCamera() {
    const box = new THREE.Box3().setFromObject(this.modelGroup);
    const center = box.isEmpty()
      ? new THREE.Vector3(0, 0.7, 0)
      : box.getCenter(new THREE.Vector3());
    const r = Math.max(0.6, this.modelRadius);
    const dist = (r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov * 0.5))) * 1.15;

    this.controls.target.copy(center);
    this.camera.position.set(center.x + dist * 0.62, center.y + dist * 0.38, center.z + dist * 0.72);
    this.camera.near = Math.max(0.01, dist * 0.005);
    this.camera.far = Math.max(100, dist * 25);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    this.onCameraUpdate?.(this.camera.quaternion);
    this.invalidate();
  }

  public setShadingState(mode: ShadingMode, xray: boolean) {
    this.shading.setMode(mode, xray);
    this.invalidate();
  }

  public setWireframeState(
    enabled: boolean,
    wireOnly: boolean,
    thickness: number,
    colorHex: string
  ) {
    if (enabled || wireOnly) {
      this.shading.setWireframeEnabled(true);
    }
    this.wireUniforms.uWire.value = enabled ? 1 : 0;
    this.wireUniforms.uWireOnly.value = wireOnly ? 1 : 0;
    this.wireUniforms.uWireThickness.value = thickness;
    this.wireUniforms.uWireColor.value.set(colorHex);
    this.setModelMeshesVisible(this.skeletonMode !== "only");
    this.invalidate();
  }

  private setModelMeshesVisible(visible: boolean) {
    this.modelGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) {
        m.visible = visible;
      }
    });
  }

  public setSkeletonMode(mode: SkeletonViewMode) {
    this.skeletonMode = mode;
    const hasRig = Boolean(this.skeletonRig && this.skeletonRig.getSummary().hasSkeleton);
    if (this.skeletonRig) {
      this.skeletonRig.group.visible = hasRig && mode !== "hidden";
      if (this.skeletonRig.group.visible) {
        this.skeletonRig.update();
      }
    }
    this.setModelMeshesVisible(mode !== "only");
    this.markShadowDirty();
    this.invalidate();
  }

  public selectAnimation(index: number, keepPlaying = this.animPlaying) {
    if (!this.mixer || index < 0 || index >= this.clips.length) return;
    const clip = this.clips[index];
    if (this.activeAction) {
      this.activeAction.stop();
    }
    this.activeClipIndex = index;
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setLoop(this.animLoop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    action.clampWhenFinished = true;
    action.time = 0;
    action.enabled = true;
    action.paused = false;
    action.play();
    this.mixer.update(0);
    action.paused = !keepPlaying;
    this.activeAction = action;
    this.animPlaying = keepPlaying;
    this.lastRafTime = performance.now();
    this.lastUiEmitTime = 0;

    this.modelGroup.updateMatrixWorld(true);
    if (this.skeletonRig?.group.visible) {
      this.skeletonRig.update();
    }
    this.markShadowDirty();
    this.onAnimationTick?.(0, this.animPlaying);
    this.invalidate();
  }

  public setAnimationPlaying(playing: boolean) {
    if (!this.mixer || this.clips.length === 0) return;
    if (playing && !this.activeAction) {
      this.selectAnimation(Math.max(0, this.activeClipIndex), true);
      return;
    }
    const action = this.activeAction;
    if (!action) return;

    if (playing && !this.animLoop) {
      const dur = action.getClip().duration;
      if (dur > 0 && action.time >= dur - 0.005) {
        action.reset();
        action.time = 0;
      }
    }
    this.animPlaying = playing;
    action.paused = !playing;
    if (playing && !action.isRunning()) {
      action.play();
    }
    this.lastRafTime = performance.now();
    this.lastUiEmitTime = 0;
    this.onAnimationTick?.(action.time, playing);
    this.invalidate();
  }

  public seekAnimation(timeSec: number) {
    if (!this.mixer || !this.activeAction) return;
    const dur = this.activeAction.getClip().duration;
    const clamped = Math.max(0, Math.min(dur, timeSec));
    const wasPaused = !this.animPlaying;
    this.activeAction.paused = false;
    if (!this.activeAction.isRunning()) {
      this.activeAction.play();
    }
    this.activeAction.time = clamped;
    this.mixer.update(0);
    this.activeAction.paused = wasPaused;
    this.modelGroup.updateMatrixWorld(true);
    if (this.skeletonRig?.group.visible) {
      this.skeletonRig.update();
    }
    this.markShadowDirty();
    this.onAnimationTick?.(clamped, this.animPlaying);
    this.invalidate();
  }

  public setAnimationSpeed(speed: number) {
    this.animSpeed = Math.max(0.1, Math.min(4, speed));
  }

  public setAnimationLoop(loop: boolean) {
    this.animLoop = loop;
    if (this.activeAction) {
      this.activeAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
      this.activeAction.clampWhenFinished = true;
    }
  }

  public resetBindPose() {
    this.animPlaying = false;
    if (this.mixer) {
      this.mixer.stopAllAction();
    }
    this.activeAction = null;
    this.modelGroup.traverse((o) => {
      const sm = o as THREE.SkinnedMesh;
      if (sm.isSkinnedMesh && sm.skeleton) {
        sm.skeleton.pose();
      }
    });
    this.modelGroup.updateMatrixWorld(true);
    if (this.skeletonRig?.group.visible) {
      this.skeletonRig.update();
    }
    this.markShadowDirty();
    this.onAnimationTick?.(0, false);
    this.invalidate();
  }

  public setXrayParams(opacity: number, fresnel: number) {
    this.xrayUniforms.uXrayOpacity.value = opacity;
    this.xrayUniforms.uFresnelEdge.value = fresnel;
    this.invalidate();
  }

  public setLighting(
    preset: LightingPresetId,
    azimuth: number,
    elevation: number,
    sunIntensity: number,
    envIntensity: number,
    envRotation: number,
    showGrid: boolean,
    showShadows: boolean
  ) {
    this.lighting.applyPreset(preset);
    this.lighting.updateSun(azimuth, elevation, sunIntensity);
    this.lighting.updateEnvironment(envIntensity, envRotation);
    this.showShadows = showShadows;
    this.lighting.setShadows(showShadows);
    this.gridHelper.visible = showGrid;
    this.markShadowDirty();
    this.invalidate();
  }

  public updateMaterialPacking(uuid: string, preset: PackingPresetId) {
    const mat = this.shading.getMaterialByUuid(uuid);
    if (!mat) return [];
    setMaterialPackingPreset(mat, preset);
    ensureAoUv(this.modelGroup);
    this.shading.invalidateMaterialStandins();
    this.invalidate();
    return this.shading.summarizeMaterials();
  }

  public updateMaterialNormalConvention(uuid: string, convention: NormalConvention) {
    const mat = this.shading.getMaterialByUuid(uuid);
    if (!mat) return [];
    applyNormalConventionToMaterial(mat, convention);
    mat.needsUpdate = true;
    this.shading.invalidateMaterialStandins();
    this.invalidate();
    return this.shading.summarizeMaterials();
  }

  public setMaterialHidden(uuid: string, hidden: boolean) {
    this.shading.setMaterialHidden(uuid, hidden);
    this.markShadowDirty();
    this.invalidate();
    return this.shading.summarizeMaterials();
  }

  public async assignMaterialSlotTexture(
    uuid: string,
    slotKind: MaterialSlotKind,
    filePath: string
  ): Promise<MaterialSummary[]> {
    const mat = this.shading.getMaterialByUuid(uuid);
    if (!mat) return [];
    await assignTextureFileToMaterial(mat, slotKind, filePath);
    ensureAoUv(this.modelGroup);
    this.shading.invalidateMaterialStandins();
    this.markShadowDirty();
    this.invalidate();
    return this.shading.summarizeMaterials();
  }

  public clearMaterialSlotTexture(
    uuid: string,
    slotKind: MaterialSlotKind
  ): MaterialSummary[] {
    const mat = this.shading.getMaterialByUuid(uuid);
    if (!mat) return [];
    clearTextureSlotOnMaterial(mat, slotKind);
    this.shading.invalidateMaterialStandins();
    this.markShadowDirty();
    this.invalidate();
    return this.shading.summarizeMaterials();
  }

  public getSlotDecodedFor2D(
    materialUuid: string,
    slotKind: MaterialSlotSummary["kind"]
  ): { path: string | null; embedded: DecodedTextureData | null } {
    const mat = this.shading.getMaterialByUuid(materialUuid);
    const tex = this.shading.getSlotTexture(materialUuid, slotKind);
    if (!tex) return { path: null, embedded: null };
    const sourcePath = (tex.userData?.sourcePath as string | undefined) || null;
    if (sourcePath) return { path: sourcePath, embedded: null };
    const name = tex.name || `${mat?.name || "Material"}_${slotKind}.png`;
    return { path: null, embedded: extractTextureAsDecoded2D(tex, name) };
  }

  public pickAtClientPos(clientX: number, clientY: number, uvChannel: 0 | 1) {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObjects(this.modelGroup.children, true);
    const hit = hits.find((h) => (h.object as THREE.Mesh).isMesh);
    if (!hit || hit.faceIndex == null) {
      this.onIslandPick?.(null);
      return;
    }

    const mesh = hit.object as THREE.Mesh;
    const uvScene = uvChannel === 1 ? this.uvData1 : this.uvData0;
    const mData = uvScene?.meshes.find((m) => m.meshUuid === mesh.uuid);
    if (!mData || hit.faceIndex >= mData.triToIsland.length) {
      this.onIslandPick?.(null);
      return;
    }
    const islandId = mData.triToIsland[hit.faceIndex];
    this.onIslandPick?.({ meshUuid: mesh.uuid, islandId });
  }

  public highlightUvIsland(
    selection: { meshUuid: string; islandId: number } | null,
    uvChannel: 0 | 1
  ) {
    releaseSubtree(this.highlightGroup);
    this.highlightGroup.clear();
    if (!selection) {
      this.invalidate();
      return;
    }

    const uvScene = uvChannel === 1 ? this.uvData1 : this.uvData0;
    const mData = uvScene?.meshes.find((m) => m.meshUuid === selection.meshUuid);
    const tris = mData?.islands.get(selection.islandId);
    if (!tris || !tris.length) {
      this.invalidate();
      return;
    }

    let targetMesh: THREE.Mesh | null = null;
    this.modelGroup.traverse((o) => {
      if (o.uuid === selection.meshUuid) targetMesh = o as THREE.Mesh;
    });
    if (!targetMesh) return;

    const srcGeom = (targetMesh as THREE.Mesh).geometry;
    const posAttr = srcGeom.attributes.position as THREE.BufferAttribute;
    const index = srcGeom.index;
    const positions = new Float32Array(tris.length * 9);

    // Track UV-edge frequency among island triangles to find the island's outer white border in 3D
    const uvAttr = (uvChannel === 1 ? srcGeom.attributes.uv1 : srcGeom.attributes.uv) as
      | THREE.BufferAttribute
      | undefined;
    const edgeCounts = new Map<string, number>();
    const edgePos3d = new Map<string, [number, number, number, number, number, number]>();
    const uvVKey = (vi: number) =>
      uvAttr
        ? `${Math.round(uvAttr.getX(vi) * 10000)},${Math.round(uvAttr.getY(vi) * 10000)}`
        : `${vi}`;

    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      positions[i * 9 + 0] = posAttr.getX(i0);
      positions[i * 9 + 1] = posAttr.getY(i0);
      positions[i * 9 + 2] = posAttr.getZ(i0);
      positions[i * 9 + 3] = posAttr.getX(i1);
      positions[i * 9 + 4] = posAttr.getY(i1);
      positions[i * 9 + 5] = posAttr.getZ(i1);
      positions[i * 9 + 6] = posAttr.getX(i2);
      positions[i * 9 + 7] = posAttr.getY(i2);
      positions[i * 9 + 8] = posAttr.getZ(i2);

      const pairs: Array<[number, number]> = [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ];
      for (const [va, vb] of pairs) {
        const ka = uvVKey(va);
        const kb = uvVKey(vb);
        if (ka === kb) continue;
        const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
        edgeCounts.set(ek, (edgeCounts.get(ek) ?? 0) + 1);
        if (!edgePos3d.has(ek)) {
          edgePos3d.set(ek, [
            posAttr.getX(va),
            posAttr.getY(va),
            posAttr.getZ(va),
            posAttr.getX(vb),
            posAttr.getY(vb),
            posAttr.getZ(vb),
          ]);
        }
      }
    }

    const hlGeom = new THREE.BufferGeometry();
    hlGeom.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const hlMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.28,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      side: THREE.DoubleSide,
    });
    const hlMesh = new THREE.Mesh(hlGeom, hlMat);
    (targetMesh as THREE.Mesh).updateWorldMatrix(true, false);
    hlMesh.applyMatrix4((targetMesh as THREE.Mesh).matrixWorld);
    this.highlightGroup.add(hlMesh);

    const borderBuf = new Float32Array(edgeCounts.size * 6);
    let bw = 0;
    for (const [ek, count] of edgeCounts.entries()) {
      if (count !== 1) continue;
      const p = edgePos3d.get(ek)!;
      borderBuf[bw++] = p[0];
      borderBuf[bw++] = p[1];
      borderBuf[bw++] = p[2];
      borderBuf[bw++] = p[3];
      borderBuf[bw++] = p[4];
      borderBuf[bw++] = p[5];
    }
    if (bw > 0) {
      const borderGeom = new THREE.BufferGeometry();
      borderGeom.setAttribute("position", new THREE.BufferAttribute(borderBuf.subarray(0, bw), 3));
      const borderMat = new THREE.LineBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.95,
        depthTest: true,
      });
      const borderLines = new THREE.LineSegments(borderGeom, borderMat);
      borderLines.renderOrder = 2;
      borderLines.applyMatrix4((targetMesh as THREE.Mesh).matrixWorld);
      this.highlightGroup.add(borderLines);
    }

    this.invalidate();
  }

  public renderChannelStripThumbnails(
    currentMode: ShadingMode,
    currentXray: boolean
  ): ChannelStripThumb[] {
    if (!this.modelGroup.children.length) return [];

    const modes: Array<{ mode: ShadingMode; label: string }> = [
      { mode: "full_pbr", label: "Full PBR" },
      { mode: "unlit", label: "Unlit" },
      { mode: "clay", label: "Clay" },
      { mode: "normal", label: "Normal" },
      { mode: "roughness", label: "Roughness" },
      { mode: "metalness", label: "Metalness" },
      { mode: "ao", label: "AO" },
      { mode: "uv_checker", label: "UV Checker" },
    ];

    const size = 96;
    const rt = new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });
    const prevTarget = this.renderer.getRenderTarget();
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevGrid = this.gridHelper.visible;
    const prevShadow = this.lighting.shadowFloor.visible;
    const prevBg = this.scene.background;
    const prevRigVis = this.skeletonRig?.group.visible ?? false;

    this.gridHelper.visible = false;
    this.lighting.shadowFloor.visible = false;
    if (this.skeletonRig) this.skeletonRig.group.visible = false;
    if (this.skeletonMode === "only") this.setModelMeshesVisible(true);
    this.scene.background = new THREE.Color(0x14171d);

    const prevAspect = this.camera.aspect;
    this.camera.aspect = 1;
    this.camera.updateProjectionMatrix();

    const buf = new Uint8Array(size * size * 4);
    const outCanvas = document.createElement("canvas");
    outCanvas.width = size;
    outCanvas.height = size;
    const outCtx = outCanvas.getContext("2d")!;
    const imgData = outCtx.createImageData(size, size);

    const results: ChannelStripThumb[] = [];
    this.renderer.setRenderTarget(rt);

    for (const item of modes) {
      this.shading.setMode(item.mode, false);
      this.renderer.clear();
      this.renderer.render(this.scene, this.camera);
      this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf);

      // Flip Y when copying WebGL readback to 2D canvas
      for (let y = 0; y < size; y++) {
        const srcRow = (size - 1 - y) * size * 4;
        const dstRow = y * size * 4;
        imgData.data.set(buf.subarray(srcRow, srcRow + size * 4), dstRow);
      }
      outCtx.putImageData(imgData, 0, 0);
      results.push({
        mode: item.mode,
        label: item.label,
        dataUrl: outCanvas.toDataURL("image/png"),
      });
    }

    this.shading.setMode(currentMode, currentXray);
    this.renderer.setRenderTarget(prevTarget);
    this.camera.aspect = prevAspect;
    this.camera.updateProjectionMatrix();
    this.gridHelper.visible = prevGrid;
    this.lighting.shadowFloor.visible = prevShadow;
    if (this.skeletonRig) this.skeletonRig.group.visible = prevRigVis;
    this.setModelMeshesVisible(this.skeletonMode !== "only");
    this.scene.background = prevBg;
    rt.dispose();
    this.invalidate();

    return results;
  }

  public async renderChannelStripThumbnailsAsync(
    getRestoreState: () => { mode: ShadingMode; xray: boolean },
    onProgress: (thumbs: ChannelStripThumb[]) => void,
    isCancelled: () => boolean
  ): Promise<void> {
    if (!this.modelGroup.children.length) return;

    const modes: Array<{ mode: ShadingMode; label: string }> = [
      { mode: "full_pbr", label: "Full PBR" },
      { mode: "unlit", label: "Unlit" },
      { mode: "clay", label: "Clay" },
      { mode: "normal", label: "Normal" },
      { mode: "roughness", label: "Roughness" },
      { mode: "metalness", label: "Metalness" },
      { mode: "ao", label: "AO" },
      { mode: "uv_checker", label: "UV Checker" },
    ];

    const size = 96;
    const rt = new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
    });
    const buf = new Uint8Array(size * size * 4);
    const outCanvas = document.createElement("canvas");
    outCanvas.width = size;
    outCanvas.height = size;
    const outCtx = outCanvas.getContext("2d")!;
    const imgData = outCtx.createImageData(size, size);
    const results: ChannelStripThumb[] = [];

    try {
      for (let i = 0; i < modes.length; i += 2) {
        if (this.disposed || isCancelled()) break;

        const prevTarget = this.renderer.getRenderTarget();
        const prevGrid = this.gridHelper.visible;
        const prevShadow = this.lighting.shadowFloor.visible;
        const prevBg = this.scene.background;
        const prevAspect = this.camera.aspect;
        const prevRigVis = this.skeletonRig?.group.visible ?? false;

        this.gridHelper.visible = false;
        this.lighting.shadowFloor.visible = false;
        if (this.skeletonRig) this.skeletonRig.group.visible = false;
        if (this.skeletonMode === "only") this.setModelMeshesVisible(true);
        this.scene.background = new THREE.Color(0x14171d);
        this.camera.aspect = 1;
        this.camera.updateProjectionMatrix();
        this.renderer.setRenderTarget(rt);

        for (let k = i; k < Math.min(modes.length, i + 2); k++) {
          const item = modes[k];
          this.shading.setMode(item.mode, false);
          this.renderer.clear();
          this.renderer.render(this.scene, this.camera);
          this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf);

          for (let y = 0; y < size; y++) {
            const srcRow = (size - 1 - y) * size * 4;
            const dstRow = y * size * 4;
            imgData.data.set(buf.subarray(srcRow, srcRow + size * 4), dstRow);
          }
          outCtx.putImageData(imgData, 0, 0);
          results.push({
            mode: item.mode,
            label: item.label,
            dataUrl: outCanvas.toDataURL("image/png"),
          });
        }

        const restore = getRestoreState();
        this.shading.setMode(restore.mode, restore.xray);
        this.renderer.setRenderTarget(prevTarget);
        this.camera.aspect = prevAspect;
        this.camera.updateProjectionMatrix();
        this.gridHelper.visible = prevGrid;
        this.lighting.shadowFloor.visible = prevShadow;
        if (this.skeletonRig) this.skeletonRig.group.visible = prevRigVis;
        this.setModelMeshesVisible(this.skeletonMode !== "only");
        this.scene.background = prevBg;
        this.invalidate();

        if (!isCancelled()) {
          onProgress([...results]);
        }

        if (i + 2 < modes.length) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
      }
    } finally {
      rt.dispose();
    }
  }

  private clearCurrentModel() {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer.uncacheRoot(this.mixer.getRoot());
      this.mixer = null;
    }
    this.clips = [];
    this.activeAction = null;
    this.activeClipIndex = -1;
    this.animPlaying = false;
    this.skeletonMode = "hidden";
    if (this.skeletonRig) {
      this.scene.remove(this.skeletonRig.group);
      this.skeletonRig.dispose();
      this.skeletonRig = null;
    }
    this.shading.clearCache();
    releaseSubtree(this.highlightGroup);
    this.highlightGroup.clear();
    const keep = this.lighting.protectedTextures();
    releaseSubtree(this.modelGroup, keep);
    this.modelGroup.clear();
    this.uvData0 = null;
    this.uvData1 = null;
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    this.clearCurrentModel();
    this.controls.dispose();
    this.refiner.dispose();
    this.lighting.dispose();
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.renderer.dispose();
  }
}
