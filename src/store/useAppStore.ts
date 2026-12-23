import { create } from "zustand";
import { detectPackingPresetFromName } from "../lib/packingPresets";
import { inspectFile, isTauriRuntime } from "../lib/protocol";
import type {
  Alpha2DMode,
  AnimationClipSummary,
  Bg2DMode,
  ChannelId,
  DecodedTextureData,
  EditTool,
  FileContext,
  Layout3DMode,
  LightingPresetId,
  MaterialSummary,
  MeshStats,
  PackingPresetId,
  PixelReadout,
  RecentFileEntry,
  RigSummary,
  ShadingMode,
  SkeletonViewMode,
  ViewMode,
} from "../types/megaview";

const RECENT_STORAGE_KEY = "megaview.recentFiles.v1";

function loadRecentFiles(): RecentFileEntry[] {
  try {
    const raw = localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 12) : [];
  } catch {
    return [];
  }
}

function saveRecentFiles(list: RecentFileEntry[]) {
  try {
    localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, 12)));
  } catch {
    // Ignore storage quota errors
  }
}

export type PendingUnsavedAction =
  | { kind: "close" }
  | { kind: "open_file"; path: string; keepReturnTo3D?: boolean };

export interface AppState {
  activeFile: FileContext | null;
  viewMode: ViewMode;
  loading: boolean;
  loadingMessage: string | null;
  viewportReady: boolean;
  error: string | null;
  recentFiles: RecentFileEntry[];
  settingsOpen: boolean;
  pendingUnsavedAction: PendingUnsavedAction | null;
  saveHandler2D: ((saveAs: boolean) => Promise<boolean>) | null;
  canOverwrite2D: boolean;

  // Bridge from 3D slot -> 2D Inspector
  returnTo3DPath: string | null;
  embedded2DTexture: DecodedTextureData | null;

  // 2D State
  channels: Record<ChannelId, boolean>;
  soloChannel: ChannelId | null;
  soloStyle: "grayscale" | "tinted";
  alphaMode2D: Alpha2DMode;
  packingPreset2D: PackingPresetId;
  tileMode: 1 | 2 | 3;
  showPixelGrid: boolean;
  bgMode: Bg2DMode;
  exposure: number;
  invertGreen2D: boolean;
  editMode: boolean;
  activeTool: EditTool;
  brushColor: string;
  brushSize: number;
  brushOpacity: number;
  zoom2D: number;
  hoverPixel: PixelReadout | null;
  isDirty2D: boolean;
  canUndo2D: boolean;
  canRedo2D: boolean;
  imageInfo2D: {
    width: number;
    height: number;
    formatLabel: string;
    bitDepth: number;
    hasAlpha: boolean;
    pixelFormat: "rgba8" | "rgba32f";
    originalChannels: number;
  } | null;
  channelThumbs2D: Record<ChannelId, string> | null;

  // 3D State
  shadingMode: ShadingMode;
  wireframe: boolean;
  wireframeOnly: boolean;
  wireframeThickness: number;
  wireframeColor: string;
  xray: boolean;
  xrayOpacity: number;
  xrayFresnel: number;
  layout3D: Layout3DMode;
  lightingPreset: LightingPresetId;
  sunAzimuth: number;
  sunElevation: number;
  sunIntensity: number;
  envIntensity: number;
  envRotation: number;
  showGrid3D: boolean;
  showShadows3D: boolean;
  showChannelStrip: boolean;
  materials: MaterialSummary[];
  meshStats: MeshStats | null;
  uvChannel: 0 | 1;
  uvBgMode: "albedo" | "checker" | "grid";
  selectedMaterialUuid: string | null;
  selectedUvIsland: { meshUuid: string; islandId: number } | null;
  skeletonMode: SkeletonViewMode;
  rigInfo: RigSummary | null;
  animations3D: AnimationClipSummary[];
  activeAnimationIndex: number;
  animationPlaying: boolean;
  animationLoop: boolean;
  animationSpeed: number;

  // Actions
  finishBootToWelcome: () => void;
  setViewportReady: (ready: boolean) => void;
  openPreloadedContext: (ctx: FileContext) => void;
  openFilePath: (path: string, opts?: { keepReturnTo3D?: boolean; force?: boolean }) => Promise<void>;
  openEmbeddedTextureIn2D: (tex: DecodedTextureData) => void;
  returnTo3D: () => Promise<void>;
  navigateSibling: (delta: -1 | 1) => Promise<void>;
  setSettingsOpen: (open: boolean) => void;
  setPendingUnsavedAction: (action: PendingUnsavedAction | null) => void;
  registerSaveHandler2D: (
    handler: ((saveAs: boolean) => Promise<boolean>) | null,
    canOverwrite: boolean
  ) => void;
  setError: (err: string | null) => void;
  setLoading: (loading: boolean) => void;

  // 2D Actions
  toggleChannel2D: (ch: ChannelId) => void;
  soloChannel2D: (ch: ChannelId | null) => void;
  resetChannels2D: () => void;
  setSoloStyle: (style: "grayscale" | "tinted") => void;
  setAlphaMode2D: (mode: Alpha2DMode) => void;
  setAlphaChannelEnabled: (enabled: boolean) => void;
  setPackingPreset2D: (p: PackingPresetId) => void;
  setTileMode: (t: 1 | 2 | 3) => void;
  setShowPixelGrid: (v: boolean) => void;
  setBgMode: (m: Bg2DMode) => void;
  setExposure: (v: number) => void;
  setInvertGreen2D: (v: boolean) => void;
  setEditMode: (v: boolean) => void;
  setActiveTool: (t: EditTool) => void;
  setBrushColor: (c: string) => void;
  setBrushSize: (s: number) => void;
  setBrushOpacity: (o: number) => void;
  setZoom2D: (z: number) => void;
  setHoverPixel: (px: PixelReadout | null) => void;
  setEditStatus2D: (status: { isDirty: boolean; canUndo: boolean; canRedo: boolean }) => void;
  setImageMeta2D: (
    meta: AppState["imageInfo2D"],
    thumbs: Record<ChannelId, string> | null
  ) => void;

  // 3D Actions
  setShadingMode: (m: ShadingMode) => void;
  setWireframe: (v: boolean) => void;
  setWireframeOnly: (v: boolean) => void;
  setWireframeThickness: (v: number) => void;
  setWireframeColor: (c: string) => void;
  setXray: (v: boolean) => void;
  setXrayOpacity: (v: number) => void;
  setXrayFresnel: (v: number) => void;
  setLayout3D: (l: Layout3DMode) => void;
  setLightingPreset: (p: LightingPresetId) => void;
  setSunAzimuth: (a: number) => void;
  setSunElevation: (e: number) => void;
  setSunIntensity: (i: number) => void;
  setEnvIntensity: (i: number) => void;
  setEnvRotation: (r: number) => void;
  setShowGrid3D: (v: boolean) => void;
  setShowShadows3D: (v: boolean) => void;
  setShowChannelStrip: (v: boolean) => void;
  setSceneMetadata3D: (materials: MaterialSummary[], stats: MeshStats | null) => void;
  setUvChannel: (c: 0 | 1) => void;
  setUvBgMode: (m: "albedo" | "checker" | "grid") => void;
  setSelectedMaterialUuid: (uuid: string | null) => void;
  setSelectedUvIsland: (sel: { meshUuid: string; islandId: number } | null) => void;
  setSkeletonMode: (mode: SkeletonViewMode) => void;
  setRigAndAnimations3D: (
    rig: RigSummary | null,
    animations: AnimationClipSummary[],
    defaultSkeletonMode?: SkeletonViewMode
  ) => void;
  setActiveAnimationIndex: (idx: number) => void;
  setAnimationPlaying: (playing: boolean) => void;
  setAnimationLoop: (loop: boolean) => void;
  setAnimationSpeed: (speed: number) => void;
}

export const useAppStore = create<AppState>((set, get) => ({
  activeFile: null,
  viewMode: isTauriRuntime() ? "boot" : "welcome",
  loading: isTauriRuntime(),
  loadingMessage: isTauriRuntime() ? "Inicializando MegaView..." : null,
  viewportReady: false,
  error: null,
  recentFiles: loadRecentFiles(),
  settingsOpen: false,
  pendingUnsavedAction: null,
  saveHandler2D: null,
  canOverwrite2D: false,

  returnTo3DPath: null,
  embedded2DTexture: null,

  channels: { r: true, g: true, b: true, a: true },
  soloChannel: null,
  soloStyle: "grayscale",
  alphaMode2D: "straight",
  packingPreset2D: "separate",
  tileMode: 1,
  showPixelGrid: false,
  bgMode: "checker",
  exposure: 1.0,
  invertGreen2D: false,
  editMode: false,
  activeTool: "select",
  brushColor: "#22D3EE",
  brushSize: 8,
  brushOpacity: 1.0,
  zoom2D: 1,
  hoverPixel: null,
  isDirty2D: false,
  canUndo2D: false,
  canRedo2D: false,
  imageInfo2D: null,
  channelThumbs2D: null,

  shadingMode: "full_pbr",
  wireframe: false,
  wireframeOnly: false,
  wireframeThickness: 1.2,
  wireframeColor: "#38BDF8",
  xray: false,
  xrayOpacity: 0.42,
  xrayFresnel: 0.65,
  layout3D: "3d",
  lightingPreset: "studio",
  sunAzimuth: 42,
  sunElevation: 54,
  sunIntensity: 1.8,
  envIntensity: 1.15,
  envRotation: 0,
  showGrid3D: true,
  showShadows3D: true,
  showChannelStrip: false,
  materials: [],
  meshStats: null,
  uvChannel: 0,
  uvBgMode: "albedo",
  selectedMaterialUuid: null,
  selectedUvIsland: null,
  skeletonMode: "hidden",
  rigInfo: null,
  animations3D: [],
  activeAnimationIndex: -1,
  animationPlaying: false,
  animationLoop: true,
  animationSpeed: 1,

  finishBootToWelcome: () =>
    set((s) =>
      s.viewMode === "boot"
        ? { viewMode: "welcome", loading: false, loadingMessage: null, viewportReady: false }
        : s
    ),

  setViewportReady: (viewportReady) => set({ viewportReady }),

  openPreloadedContext: (ctx) => {
    if (ctx.kind === "unsupported") {
      set((s) => ({
        viewMode: s.viewMode === "boot" ? "welcome" : s.viewMode,
        loading: false,
        loadingMessage: null,
        error: `Formato não suportado: .${ctx.ext || "desconhecido"}`,
      }));
      return;
    }

    const updatedRecent: RecentFileEntry[] = [
      {
        path: ctx.path,
        name: ctx.name,
        kind: ctx.kind,
        ext: ctx.ext,
        openedAt: Date.now(),
      },
      ...get().recentFiles.filter((r) => r.path.toLowerCase() !== ctx.path.toLowerCase()),
    ].slice(0, 12);
    saveRecentFiles(updatedRecent);

    if (ctx.kind === "2d") {
      const detectedPacking = detectPackingPresetFromName(ctx.name);
      set({
        activeFile: ctx,
        viewMode: "2d",
        recentFiles: updatedRecent,
        returnTo3DPath: null,
        embedded2DTexture: null,
        channels: { r: true, g: true, b: true, a: true },
        soloChannel: null,
        alphaMode2D: "straight",
        packingPreset2D: detectedPacking,
        editMode: false,
        activeTool: "select",
        isDirty2D: false,
        canUndo2D: false,
        canRedo2D: false,
        hoverPixel: null,
        loading: true,
        loadingMessage: `Carregando ${ctx.name}...`,
        viewportReady: false,
      });
    } else {
      set({
        activeFile: ctx,
        viewMode: "3d",
        recentFiles: updatedRecent,
        returnTo3DPath: null,
        embedded2DTexture: null,
        shadingMode: "full_pbr",
        wireframeOnly: false,
        selectedUvIsland: null,
        skeletonMode: "hidden",
        rigInfo: null,
        animations3D: [],
        activeAnimationIndex: -1,
        animationPlaying: false,
        materials: [],
        meshStats: null,
        loading: true,
        loadingMessage: `Carregando ${ctx.name}...`,
        viewportReady: false,
      });
    }
  },

  openFilePath: async (path, opts) => {
    if (!opts?.force && get().viewMode === "2d" && get().isDirty2D) {
      set({
        pendingUnsavedAction: {
          kind: "open_file",
          path,
          keepReturnTo3D: opts?.keepReturnTo3D,
        },
      });
      return;
    }

    const baseName = path.split(/[\\/]/).pop() || path;
    set({
      loading: true,
      loadingMessage: `Carregando ${baseName}...`,
      error: null,
      pendingUnsavedAction: null,
    });
    try {
      const ctx = await inspectFile(path);
      if (ctx.kind === "unsupported") {
        set((s) => ({
          viewMode: s.viewMode === "boot" ? "welcome" : s.viewMode,
          loading: false,
          loadingMessage: null,
          error: `Formato não suportado: .${ctx.ext || "desconhecido"}`,
        }));
        return;
      }

      const prev3D =
        opts?.keepReturnTo3D && get().viewMode === "3d" && get().activeFile?.kind === "3d"
          ? get().activeFile!.path
          : opts?.keepReturnTo3D
            ? get().returnTo3DPath
            : null;

      const updatedRecent: RecentFileEntry[] = [
        {
          path: ctx.path,
          name: ctx.name,
          kind: ctx.kind,
          ext: ctx.ext,
          openedAt: Date.now(),
        },
        ...get().recentFiles.filter((r) => r.path.toLowerCase() !== ctx.path.toLowerCase()),
      ].slice(0, 12);
      saveRecentFiles(updatedRecent);

      if (ctx.kind === "2d") {
        const detectedPacking = detectPackingPresetFromName(ctx.name);
        const keepReady = get().viewMode === "2d" && get().viewportReady;
        set({
          activeFile: ctx,
          viewMode: "2d",
          recentFiles: updatedRecent,
          returnTo3DPath: prev3D,
          embedded2DTexture: null,
          channels: { r: true, g: true, b: true, a: true },
          soloChannel: null,
          alphaMode2D: "straight",
          packingPreset2D: detectedPacking,
          editMode: false,
          activeTool: "select",
          isDirty2D: false,
          canUndo2D: false,
          canRedo2D: false,
          hoverPixel: null,
          loading: true,
          loadingMessage: `Carregando ${ctx.name}...`,
          viewportReady: keepReady,
        });
      } else {
        const keepReady = get().viewMode === "3d" && get().viewportReady;
        set({
          activeFile: ctx,
          viewMode: "3d",
          recentFiles: updatedRecent,
          returnTo3DPath: null,
          embedded2DTexture: null,
          shadingMode: "full_pbr",
          wireframeOnly: false,
          selectedUvIsland: null,
          skeletonMode: "hidden",
          rigInfo: null,
          animations3D: [],
          activeAnimationIndex: -1,
          animationPlaying: false,
          materials: [],
          meshStats: null,
          loading: true,
          loadingMessage: `Carregando ${ctx.name}...`,
          viewportReady: keepReady,
        });
      }
    } catch (err) {
      set((s) => ({
        viewMode: s.viewMode === "boot" ? "welcome" : s.viewMode,
        loading: false,
        loadingMessage: null,
        error: err instanceof Error ? err.message : String(err),
      }));
    }
  },

  openEmbeddedTextureIn2D: (tex) => {
    const current3D = get().activeFile?.kind === "3d" ? get().activeFile!.path : get().returnTo3DPath;
    const detectedPacking = detectPackingPresetFromName(tex.sourceName);
    set({
      viewMode: "2d",
      returnTo3DPath: current3D,
      embedded2DTexture: tex,
      channels: { r: true, g: true, b: true, a: true },
      soloChannel: null,
      alphaMode2D: "straight",
      packingPreset2D: detectedPacking,
      editMode: false,
      activeTool: "select",
      isDirty2D: false,
      canUndo2D: false,
      canRedo2D: false,
      hoverPixel: null,
      error: null,
      loading: true,
      loadingMessage: `Carregando ${tex.sourceName}...`,
      viewportReady: get().viewMode === "2d" && get().viewportReady,
    });
  },

  returnTo3D: async () => {
    const target = get().returnTo3DPath;
    if (!target) return;
    await get().openFilePath(target);
  },

  navigateSibling: async (delta) => {
    const file = get().activeFile;
    if (!file || file.siblings.length <= 1 || file.currentIndex < 0) return;
    const len = file.siblings.length;
    const nextIdx = (file.currentIndex + delta + len) % len;
    const next = file.siblings[nextIdx];
    if (next) {
      await get().openFilePath(next.path);
    }
  },

  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setPendingUnsavedAction: (pendingUnsavedAction) => set({ pendingUnsavedAction }),
  registerSaveHandler2D: (saveHandler2D, canOverwrite2D) =>
    set({ saveHandler2D, canOverwrite2D }),
  setError: (error) => set({ error }),
  setLoading: (loading) =>
    set((s) => ({ loading, loadingMessage: loading ? s.loadingMessage : null })),

  toggleChannel2D: (ch) => {
    const state = get();
    if (state.soloChannel) {
      const next = { r: false, g: false, b: false, a: false };
      next[ch] = true;
      set({ soloChannel: null, channels: next });
      return;
    }
    const next = { ...state.channels, [ch]: !state.channels[ch] };
    set({ channels: next, soloChannel: null });
  },

  soloChannel2D: (ch) => {
    if (!ch) {
      set({ soloChannel: null, channels: { r: true, g: true, b: true, a: true } });
      return;
    }
    const current = get().soloChannel;
    if (current === ch) {
      set({ soloChannel: null, channels: { r: true, g: true, b: true, a: true } });
    } else {
      set({
        soloChannel: ch,
        channels: {
          r: ch === "r",
          g: ch === "g",
          b: ch === "b",
          a: ch === "a",
        },
      });
    }
  },

  resetChannels2D: () =>
    set({ soloChannel: null, channels: { r: true, g: true, b: true, a: true } }),
  setSoloStyle: (soloStyle) => set({ soloStyle }),
  setAlphaMode2D: (alphaMode2D) => set({ alphaMode2D }),
  setAlphaChannelEnabled: (enabled) =>
    set((s) => ({
      soloChannel: s.soloChannel === "a" ? null : s.soloChannel,
      channels: { ...s.channels, a: enabled },
    })),
  setPackingPreset2D: (packingPreset2D) => set({ packingPreset2D }),
  setTileMode: (tileMode) => set({ tileMode }),
  setShowPixelGrid: (showPixelGrid) => set({ showPixelGrid }),
  setBgMode: (bgMode) => set({ bgMode }),
  setExposure: (exposure) => set({ exposure }),
  setInvertGreen2D: (invertGreen2D) => set({ invertGreen2D }),
  setEditMode: (editMode) =>
    set((s) => ({ editMode, activeTool: editMode ? s.activeTool : "select" })),
  setActiveTool: (activeTool) => set({ activeTool }),
  setBrushColor: (brushColor) => set({ brushColor }),
  setBrushSize: (brushSize) => set({ brushSize }),
  setBrushOpacity: (brushOpacity) => set({ brushOpacity }),
  setZoom2D: (zoom2D) => set({ zoom2D }),
  setHoverPixel: (hoverPixel) => set({ hoverPixel }),
  setEditStatus2D: ({ isDirty, canUndo, canRedo }) =>
    set({ isDirty2D: isDirty, canUndo2D: canUndo, canRedo2D: canRedo }),
  setImageMeta2D: (imageInfo2D, channelThumbs2D) => set({ imageInfo2D, channelThumbs2D }),

  setShadingMode: (shadingMode) => set({ shadingMode }),
  setWireframe: (wireframe) =>
    set((s) => ({ wireframe, wireframeOnly: wireframe ? s.wireframeOnly : false })),
  setWireframeOnly: (wireframeOnly) =>
    set((s) => ({ wireframeOnly, wireframe: wireframeOnly ? true : s.wireframe })),
  setWireframeThickness: (wireframeThickness) => set({ wireframeThickness }),
  setWireframeColor: (wireframeColor) => set({ wireframeColor }),
  setXray: (xray) => set({ xray }),
  setXrayOpacity: (xrayOpacity) => set({ xrayOpacity }),
  setXrayFresnel: (xrayFresnel) => set({ xrayFresnel }),
  setLayout3D: (layout3D) => set({ layout3D }),
  setLightingPreset: (lightingPreset) => set({ lightingPreset }),
  setSunAzimuth: (sunAzimuth) => set({ sunAzimuth }),
  setSunElevation: (sunElevation) => set({ sunElevation }),
  setSunIntensity: (sunIntensity) => set({ sunIntensity }),
  setEnvIntensity: (envIntensity) => set({ envIntensity }),
  setEnvRotation: (envRotation) => set({ envRotation }),
  setShowGrid3D: (showGrid3D) => set({ showGrid3D }),
  setShowShadows3D: (showShadows3D) => set({ showShadows3D }),
  setShowChannelStrip: (showChannelStrip) => set({ showChannelStrip }),
  setSceneMetadata3D: (materials, meshStats) => set({ materials, meshStats }),
  setUvChannel: (uvChannel) => set({ uvChannel }),
  setUvBgMode: (uvBgMode) => set({ uvBgMode }),
  setSelectedMaterialUuid: (selectedMaterialUuid) => set({ selectedMaterialUuid }),
  setSelectedUvIsland: (selectedUvIsland) => set({ selectedUvIsland }),
  setSkeletonMode: (skeletonMode) => set({ skeletonMode }),
  setRigAndAnimations3D: (rigInfo, animations3D, defaultSkeletonMode = "hidden") =>
    set({
      rigInfo,
      animations3D,
      activeAnimationIndex: animations3D.length > 0 ? 0 : -1,
      animationPlaying: false,
      skeletonMode: defaultSkeletonMode,
    }),
  setActiveAnimationIndex: (activeAnimationIndex) => set({ activeAnimationIndex }),
  setAnimationPlaying: (animationPlaying) => set({ animationPlaying }),
  setAnimationLoop: (animationLoop) => set({ animationLoop }),
  setAnimationSpeed: (animationSpeed) => set({ animationSpeed }),
}));
