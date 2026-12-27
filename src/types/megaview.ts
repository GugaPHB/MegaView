/** Tipos de arquivo; cada um tem um visualizador em lib/viewerRegistry.ts. */
export type FileKind = "2d" | "3d" | "video";
export type ViewMode = "boot" | "welcome" | FileKind;

export interface LaunchBootPayload {
  path: string;
  context: FileContext | null;
  error: string | null;
}

export interface SiblingEntry {
  path: string;
  name: string;
  ext: string;
  kind: FileKind | "unsupported";
}

export interface TextureCandidate {
  path: string;
  name: string;
  relPath: string;
}

export interface FileContext {
  kind: FileKind | "unsupported";
  path: string;
  name: string;
  ext: string;
  sizeBytes: number;
  folder: string;
  siblings: SiblingEntry[];
  currentIndex: number;
  textureCandidates: TextureCandidate[];
}

export interface DecodedTextureData {
  width: number;
  height: number;
  formatLabel: string;
  bitDepth: number;
  hasAlpha: boolean;
  pixelFormat: "rgba8" | "rgba32f";
  colorSpace: "srgb" | "linear";
  originalChannels: number;
  data: Uint8Array | Float32Array;
  sourceName: string;
  sourcePath?: string;
}

export type ChannelId = "r" | "g" | "b" | "a";

export type PackingPresetId =
  | "separate"
  | "unreal_orm"
  | "arm"
  | "rma"
  | "mrao"
  | "gltf_mr"
  | "unity_mask"
  | "custom";

export interface ChannelMapping {
  ao: ChannelId | "none";
  roughness: ChannelId | "none";
  metalness: ChannelId | "none";
  invertRoughness: boolean;
}

export interface PackingPresetInfo {
  id: PackingPresetId;
  label: string;
  badge: string;
  description: string;
  mapping: ChannelMapping;
  labels: Record<ChannelId, string>;
}

export type EditTool =
  | "select"
  | "crop"
  | "brush"
  | "eraser"
  | "line"
  | "arrow"
  | "rect"
  | "circle"
  | "text";

export type Bg2DMode = "checker" | "black" | "gray" | "white";

export type Alpha2DMode = "straight" | "premultiplied";

export interface PixelReadout {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  a: number;
  hex: string;
}

export type ShadingMode =
  | "full_pbr"
  | "unlit"
  | "clay"
  | "normal"
  | "roughness"
  | "metalness"
  | "ao"
  | "emissive"
  | "opacity"
  | "normal_geom"
  | "uv_checker";

export type Layout3DMode = "3d" | "split" | "uv";

export type SkeletonViewMode = "hidden" | "overlay" | "only";

export interface AnimationClipSummary {
  index: number;
  name: string;
  duration: number;
  trackCount: number;
}

export interface RigSummary {
  hasSkeleton: boolean;
  boneCount: number;
  skinnedMeshCount: number;
  boneNames: string[];
}

export type LightingPresetId = "studio" | "neutral" | "outdoor" | "dark_rim";

export type NormalConvention = "opengl" | "directx";

export type MaterialSlotKind =
  | "albedo"
  | "normal"
  | "packed"
  | "roughness"
  | "metalness"
  | "ao"
  | "emissive"
  | "opacity";

export interface MaterialSlotSummary {
  kind: MaterialSlotKind;
  label: string;
  textureName: string | null;
  texturePath: string | null;
  thumbUrl: string | null;
  hasTexture: boolean;
}

export interface MaterialSummary {
  uuid: string;
  name: string;
  triangles: number;
  colorHex: string;
  packingPreset: PackingPresetId;
  mapping: ChannelMapping;
  normalConvention: NormalConvention;
  autoDetectedPacking: boolean;
  hidden: boolean;
  warnings: string[];
  slots: MaterialSlotSummary[];
}

export interface MeshStats {
  triangles: number;
  vertices: number;
  meshes: number;
  materials: number;
  hasUv0: boolean;
  hasUv1: boolean;
  uvIslandCount: number;
  uvCoveragePct: number;
  hasUdim: boolean;
}

export interface ShellStatus {
  supported: boolean;
  registered: boolean;
  exePath: string;
  registeredExtensions: string[];
}

export interface RecentFileEntry {
  path: string;
  name: string;
  kind: FileKind;
  ext: string;
  openedAt: number;
}
