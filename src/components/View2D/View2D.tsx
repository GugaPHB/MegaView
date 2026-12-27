import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Crop,
  Eraser,
  FlipHorizontal2,
  FlipVertical2,
  Grid,
  Maximize2,
  Minus,
  MousePointer,
  Paintbrush,
  PanelRightClose,
  PanelRightOpen,
  Redo2,
  RotateCcw,
  RotateCw,
  Save,
  SaveAll,
  Scaling,
  Square,
  Type,
  Undo2,
  X,
} from "lucide-react";
import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { Editor2D } from "../../engine2d/Editor2D";
import { generateChannelThumbnails, TextureCanvas2D } from "../../engine2d/TextureCanvas2D";
import { copyTextToClipboard } from "../../lib/colorUtils";
import { PACKING_PRESETS, PACKING_PRESET_LIST } from "../../lib/packingPresets";
import { fetchDecodedImage, saveEditedImage } from "../../lib/protocol";
import { viewerForPath } from "../../lib/viewerRegistry";
import { useAppStore } from "../../store/useAppStore";
import type { Bg2DMode, ChannelId, DecodedTextureData, EditTool, PixelReadout } from "../../types/megaview";
import { ContextMenu2D } from "./ContextMenu2D";

interface CropBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

function clampNum(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeResizedCropBox(
  orig: CropBox,
  handle: CropHandle,
  dx: number,
  dy: number,
  imgW: number,
  imgH: number,
  aspect: "free" | "1:1" | "16:9"
): CropBox {
  const minSize = Math.min(8, imgW, imgH);

  if (aspect === "free") {
    let left = orig.x;
    let top = orig.y;
    let right = orig.x + orig.w;
    let bottom = orig.y + orig.h;
    if (handle.includes("w")) left = clampNum(orig.x + dx, 0, right - minSize);
    if (handle.includes("e")) right = clampNum(orig.x + orig.w + dx, left + minSize, imgW);
    if (handle.includes("n")) top = clampNum(orig.y + dy, 0, bottom - minSize);
    if (handle.includes("s")) bottom = clampNum(orig.y + orig.h + dy, top + minSize, imgH);
    return { x: left, y: top, w: right - left, h: bottom - top };
  }

  const ratio = aspect === "1:1" ? 1 : 16 / 9;

  if (handle === "n" || handle === "s") {
    const ay = handle === "n" ? orig.y + orig.h : orig.y;
    const sy = handle === "n" ? -1 : 1;
    const cx = orig.x + orig.w * 0.5;
    const rawH = handle === "n" ? ay - (orig.y + dy) : orig.y + orig.h + dy - ay;
    const maxH = Math.min(sy < 0 ? ay : imgH - ay, imgW / ratio);
    const h = clampNum(rawH, Math.min(minSize, maxH), maxH);
    const w = h * ratio;
    const x = clampNum(cx - w * 0.5, 0, Math.max(0, imgW - w));
    const y = sy < 0 ? ay - h : ay;
    return { x, y, w, h };
  }

  if (handle === "w" || handle === "e") {
    const ax = handle === "w" ? orig.x + orig.w : orig.x;
    const sx = handle === "w" ? -1 : 1;
    const cy = orig.y + orig.h * 0.5;
    const rawW = handle === "w" ? ax - (orig.x + dx) : orig.x + orig.w + dx - ax;
    const maxW = Math.min(sx < 0 ? ax : imgW - ax, imgH * ratio);
    const w = clampNum(rawW, Math.min(minSize, maxW), maxW);
    const h = w / ratio;
    const x = sx < 0 ? ax - w : ax;
    const y = clampNum(cy - h * 0.5, 0, Math.max(0, imgH - h));
    return { x, y, w, h };
  }

  const ax = handle.includes("w") ? orig.x + orig.w : orig.x;
  const ay = handle.includes("n") ? orig.y + orig.h : orig.y;
  const sx = handle.includes("w") ? -1 : 1;
  const sy = handle.includes("n") ? -1 : 1;
  const rawW = handle.includes("w") ? ax - (orig.x + dx) : orig.x + orig.w + dx - ax;
  const rawH = handle.includes("n") ? ay - (orig.y + dy) : orig.y + orig.h + dy - ay;
  const drivenW = Math.abs(dx) >= Math.abs(dy) * ratio ? rawW : rawH * ratio;
  const maxW = Math.min(sx < 0 ? ax : imgW - ax, (sy < 0 ? ay : imgH - ay) * ratio);
  const w = clampNum(drivenW, Math.min(minSize, maxW), maxW);
  const h = w / ratio;
  return {
    x: sx < 0 ? ax - w : ax,
    y: sy < 0 ? ay - h : ay,
    w,
    h,
  };
}

const CROP_HANDLES: Array<{ id: CropHandle; className: string; title: string }> = [
  { id: "nw", className: "-top-1.5 -left-1.5 w-3.5 h-3.5 bg-white border border-[#38BDF8] rounded-[2px] cursor-nwse-resize", title: "Redimensionar (NO)" },
  { id: "ne", className: "-top-1.5 -right-1.5 w-3.5 h-3.5 bg-white border border-[#38BDF8] rounded-[2px] cursor-nesw-resize", title: "Redimensionar (NE)" },
  { id: "sw", className: "-bottom-1.5 -left-1.5 w-3.5 h-3.5 bg-white border border-[#38BDF8] rounded-[2px] cursor-nesw-resize", title: "Redimensionar (SO)" },
  { id: "se", className: "-bottom-1.5 -right-1.5 w-3.5 h-3.5 bg-white border border-[#38BDF8] rounded-[2px] cursor-nwse-resize", title: "Redimensionar (SE)" },
  { id: "n", className: "-top-1 left-1/2 -translate-x-1/2 w-5 h-2 bg-white/95 border border-[#38BDF8] rounded-full cursor-ns-resize", title: "Redimensionar altura" },
  { id: "s", className: "-bottom-1 left-1/2 -translate-x-1/2 w-5 h-2 bg-white/95 border border-[#38BDF8] rounded-full cursor-ns-resize", title: "Redimensionar altura" },
  { id: "w", className: "top-1/2 -left-1 -translate-y-1/2 w-2 h-5 bg-white/95 border border-[#38BDF8] rounded-full cursor-ew-resize", title: "Redimensionar largura" },
  { id: "e", className: "top-1/2 -right-1 -translate-y-1/2 w-2 h-5 bg-white/95 border border-[#38BDF8] rounded-full cursor-ew-resize", title: "Redimensionar largura" },
];

const CHANNEL_COLORS: Record<ChannelId, string> = {
  r: "#F87171",
  g: "#34D399",
  b: "#60A5FA",
  a: "#CBD5E1",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const View2D: React.FC = () => {
  const activeFile = useAppStore((s) => s.activeFile);
  const embedded2DTexture = useAppStore((s) => s.embedded2DTexture);
  const returnToPath = useAppStore((s) => s.returnToPath);
  const returnToOrigin = useAppStore((s) => s.returnToOrigin);

  const channels = useAppStore((s) => s.channels);
  const soloChannel = useAppStore((s) => s.soloChannel);
  const soloStyle = useAppStore((s) => s.soloStyle);
  const alphaMode2D = useAppStore((s) => s.alphaMode2D);
  const packingPreset2D = useAppStore((s) => s.packingPreset2D);
  const tileMode = useAppStore((s) => s.tileMode);
  const showPixelGrid = useAppStore((s) => s.showPixelGrid);
  const bgMode = useAppStore((s) => s.bgMode);
  const exposure = useAppStore((s) => s.exposure);
  const invertGreen2D = useAppStore((s) => s.invertGreen2D);

  const editMode = useAppStore((s) => s.editMode);
  const activeTool = useAppStore((s) => s.activeTool);
  const brushColor = useAppStore((s) => s.brushColor);
  const brushSize = useAppStore((s) => s.brushSize);
  const brushOpacity = useAppStore((s) => s.brushOpacity);
  const zoom2D = useAppStore((s) => s.zoom2D);
  const hoverPixel = useAppStore((s) => s.hoverPixel);
  const isDirty2D = useAppStore((s) => s.isDirty2D);
  const canUndo2D = useAppStore((s) => s.canUndo2D);
  const canRedo2D = useAppStore((s) => s.canRedo2D);
  const imageInfo2D = useAppStore((s) => s.imageInfo2D);
  const channelThumbs2D = useAppStore((s) => s.channelThumbs2D);

  const {
    soloChannel2D,
    toggleChannel2D,
    setSoloStyle,
    setAlphaMode2D,
    setAlphaChannelEnabled,
    setPackingPreset2D,
    setTileMode,
    setShowPixelGrid,
    setBgMode,
    setExposure,
    setInvertGreen2D,
    setActiveTool,
    setBrushColor,
    setBrushSize,
    setBrushOpacity,
    setZoom2D,
    setHoverPixel,
    setEditStatus2D,
    setImageMeta2D,
    registerSaveHandler2D,
    setLoading,
    setViewportReady,
    setError,
  } = useAppStore();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const glEngineRef = useRef<TextureCanvas2D | null>(null);
  const editorRef = useRef<Editor2D | null>(null);
  const loadedTexRef = useRef<DecodedTextureData | null>(null);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [pan2D, setPan2D] = useState({ x: 0, y: 0 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [cropBox, setCropBox] = useState<CropBox | null>(null);
  const [cropAspect, setCropAspect] = useState<"free" | "1:1" | "16:9">("free");
  const [viewportTick, setViewportTick] = useState(0);
  const cropDragCleanupRef = useRef<(() => void) | null>(null);
  const [resizeOpen, setResizeOpen] = useState(false);
  const [resizeW, setResizeW] = useState(0);
  const [resizeH, setResizeH] = useState(0);
  const [resizeLock, setResizeLock] = useState(true);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    localX: number;
    localY: number;
    pixel: PixelReadout | null;
  } | null>(null);
  const [textDraft, setTextDraft] = useState<{
    texX: number;
    texY: number;
    screenX: number;
    screenY: number;
    value: string;
  } | null>(null);

  const showToast = useCallback((msg: string, ms = 2400) => {
    setSaveToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setSaveToast(null);
      toastTimerRef.current = null;
    }, ms);
  }, []);

  const dragState = useRef<{
    mode: "none" | "pan" | "stroke" | "shape" | "crop_new" | "crop_move";
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startTexX: number;
    startTexY: number;
    points: Array<{ x: number; y: number }>;
    origCrop?: CropBox;
  }>({
    mode: "none",
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTexX: 0,
    startTexY: 0,
    points: [],
  });

  const syncFromEditor = useCallback(
    (resetView = false) => {
      const editor = editorRef.current;
      const engine = glEngineRef.current;
      const base = loadedTexRef.current;
      if (!editor || !engine || !base) return;
      const buf = editor.getBuffer();
      const updated: DecodedTextureData = {
        ...base,
        width: buf.width,
        height: buf.height,
        pixelFormat: "rgba8",
        data: buf.data,
      };
      loadedTexRef.current = updated;
      engine.setTexture(updated, resetView);
      const thumbs = generateChannelThumbnails(updated);
      setImageMeta2D(
        {
          width: updated.width,
          height: updated.height,
          formatLabel: updated.formatLabel,
          bitDepth: updated.bitDepth,
          hasAlpha: updated.hasAlpha,
          pixelFormat: updated.pixelFormat,
          originalChannels: updated.originalChannels,
        },
        thumbs
      );
      setEditStatus2D(editor.getStatus());
    },
    [setEditStatus2D, setImageMeta2D]
  );

  // Initialize WebGL2 engine once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const engine = new TextureCanvas2D(canvas, (z, pan) => {
      setZoom2D(z);
      setPan2D({ x: pan.x, y: pan.y });
    });
    glEngineRef.current = engine;
    editorRef.current = new Editor2D();

    const container = containerRef.current;
    const ro = new ResizeObserver(() => {
      engine.resize();
      if (overlayCanvasRef.current && container) {
        const r = container.getBoundingClientRect();
        overlayCanvasRef.current.width = Math.max(1, Math.round(r.width));
        overlayCanvasRef.current.height = Math.max(1, Math.round(r.height));
      }
      setViewportTick((t) => t + 1);
    });
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setContextMenu(null);
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      glEngineRef.current?.zoomAt(factor, e.clientX, e.clientY);
    };
    if (container) {
      ro.observe(container);
      container.addEventListener("wheel", onWheel, { passive: false });
    }

    return () => {
      ro.disconnect();
      if (container) container.removeEventListener("wheel", onWheel);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      cropDragCleanupRef.current?.();
      engine.dispose();
      glEngineRef.current = null;
    };
  }, [setZoom2D]);

  // Load image whenever activeFile (2D) or embedded2DTexture changes
  useEffect(() => {
    let cancelled = false;

    const applyTexture = (tex: DecodedTextureData) => {
      if (cancelled) return;
      loadedTexRef.current = tex;
      editorRef.current?.loadFromDecoded(tex);
      glEngineRef.current?.setTexture(tex, true);
      const thumbs = generateChannelThumbnails(tex);
      setImageMeta2D(
        {
          width: tex.width,
          height: tex.height,
          formatLabel: tex.formatLabel,
          bitDepth: tex.bitDepth,
          hasAlpha: tex.hasAlpha,
          pixelFormat: tex.pixelFormat,
          originalChannels: tex.originalChannels,
        },
        thumbs
      );
      setEditStatus2D({ isDirty: false, canUndo: false, canRedo: false });
      setContextMenu(null);
      setCropBox(null);
      setTextDraft(null);
      setResizeW(tex.width);
      setResizeH(tex.height);
      setViewportReady(true);
      setLoading(false);
    };

    if (embedded2DTexture) {
      applyTexture(embedded2DTexture);
      return () => {
        cancelled = true;
      };
    }

    if (!activeFile || activeFile.kind !== "2d") return;

    fetchDecodedImage(activeFile.path)
      .then((tex) => applyTexture(tex))
      .catch((err) => {
        if (!cancelled) {
          setViewportReady(true);
          setLoading(false);
          setError(err instanceof Error ? err.message : String(err));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeFile, embedded2DTexture, setEditStatus2D, setError, setImageMeta2D, setLoading, setViewportReady]);

  // Push render parameters to WebGL2 whenever channel/inspect state changes
  useEffect(() => {
    glEngineRef.current?.setParams({
      channels,
      soloChannel,
      soloStyle,
      alphaMode: alphaMode2D,
      tileMode,
      showPixelGrid,
      bgMode,
      exposure,
      invertGreen: invertGreen2D,
    });
  }, [
    channels,
    soloChannel,
    soloStyle,
    alphaMode2D,
    tileMode,
    showPixelGrid,
    bgMode,
    exposure,
    invertGreen2D,
  ]);

  // Initialize crop box when entering Crop tool
  useEffect(() => {
    if (editMode && activeTool === "crop" && loadedTexRef.current && !cropBox) {
      const { width, height } = loadedTexRef.current;
      const padX = Math.round(width * 0.08);
      const padY = Math.round(height * 0.08);
      setCropBox({
        x: padX,
        y: padY,
        w: Math.max(16, width - padX * 2),
        h: Math.max(16, height - padY * 2),
      });
    } else if (activeTool !== "crop") {
      setCropBox(null);
    }
  }, [activeTool, editMode, cropBox]);

  const canOverwrite2D = Boolean(
    activeFile?.kind === "2d" &&
      !embedded2DTexture &&
      /\.(png|jpe?g|webp|tga|bmp)$/i.test(activeFile.path)
  );

  const handleSave = useCallback(
    async (saveAs = false): Promise<boolean> => {
      const editor = editorRef.current;
      if (!editor || !loadedTexRef.current) return false;
      const buf = editor.getBuffer();

      let targetPath = activeFile?.kind === "2d" && !embedded2DTexture ? activeFile.path : null;
      const writableExt = targetPath ? /\.(png|jpe?g|webp|tga|bmp)$/i.test(targetPath) : false;
      if (saveAs || !targetPath || !writableExt) {
        const stem = loadedTexRef.current.sourceName.replace(/\.[^.]+$/, "");
        const defaultName = `${stem}_copy.png`;
        let defaultPath = defaultName;
        if (targetPath) {
          const lastSep = Math.max(targetPath.lastIndexOf("\\"), targetPath.lastIndexOf("/"));
          if (lastSep > 0) {
            defaultPath = `${targetPath.slice(0, lastSep + 1)}${defaultName}`;
          }
        }
        const chosen = await saveDialog({
          defaultPath,
          filters: [
            { name: "PNG (RGBA)", extensions: ["png"] },
            { name: "TGA (RGBA)", extensions: ["tga"] },
            { name: "WebP (RGBA)", extensions: ["webp"] },
            { name: "JPEG", extensions: ["jpg", "jpeg"] },
            { name: "BMP", extensions: ["bmp"] },
          ],
        });
        if (!chosen) return false;
        targetPath = chosen;
      }

      try {
        const saved = await saveEditedImage(targetPath, buf.width, buf.height, buf.data);
        editor.markSaved();
        setEditStatus2D(editor.getStatus());
        showToast(`Salvo: ${saved.split(/[\\/]/).pop()}`, 2500);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [activeFile, embedded2DTexture, setEditStatus2D, setError, showToast]
  );

  useEffect(() => {
    registerSaveHandler2D(handleSave, canOverwrite2D);
    return () => {
      registerSaveHandler2D(null, false);
    };
  }, [handleSave, canOverwrite2D, registerSaveHandler2D]);

  const handleUndo = useCallback(() => {
    const res = editorRef.current?.undo();
    if (res) syncFromEditor(false);
  }, [syncFromEditor]);

  const handleRedo = useCallback(() => {
    const res = editorRef.current?.redo();
    if (res) syncFromEditor(false);
  }, [syncFromEditor]);

  const handleCopyClipboard = useCallback(async () => {
    const blob = await editorRef.current?.toPngBlob();
    if (!blob || !navigator.clipboard?.write) return;
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      showToast("Copiado para a área de transferência", 2200);
    } catch {
      // Clipboard API may fail if permission denied
    }
  }, [showToast]);

  // Keyboard shortcuts for 2D mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useAppStore.getState().pendingUnsavedAction !== null) {
        return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) {
        return;
      }
      if (e.code === "Space") {
        setSpaceDown(true);
      }
      if (e.ctrlKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave(e.shiftKey);
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (e.ctrlKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        void handleCopyClipboard();
        return;
      }
      if (e.key === "1") soloChannel2D("r");
      else if (e.key === "2") soloChannel2D("g");
      else if (e.key === "3") soloChannel2D("b");
      else if (e.key === "4") soloChannel2D("a");
      else if (e.key === "0") soloChannel2D(null);
      else if (e.key.toLowerCase() === "r" && !e.ctrlKey) toggleChannel2D("r");
      else if (e.key.toLowerCase() === "g" && !e.ctrlKey) toggleChannel2D("g");
      else if (e.key.toLowerCase() === "b" && !e.ctrlKey) toggleChannel2D("b");
      else if (e.key.toLowerCase() === "a" && !e.ctrlKey) toggleChannel2D("a");
      else if (e.key.toLowerCase() === "f") glEngineRef.current?.fitToViewport();
      else if (e.key.toLowerCase() === "e") useAppStore.getState().setEditMode(!useAppStore.getState().editMode);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceDown(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [handleCopyClipboard, handleRedo, handleSave, handleUndo, soloChannel2D, toggleChannel2D]);

  const texelToScreen = useCallback((tx: number, ty: number) => {
    const canvas = canvasRef.current;
    const engine = glEngineRef.current;
    const tex = loadedTexRef.current;
    if (!canvas || !engine || !tex) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const { zoom, pan } = engine.getView();
    const tile = tileMode;
    const totalW = tex.width * zoom * tile;
    const totalH = tex.height * zoom * tile;
    const u = tx / (tex.width * tile);
    const v = ty / (tex.height * tile);
    return {
      x: rect.width * 0.5 + pan.x + (u - 0.5) * totalW,
      y: rect.height * 0.5 + pan.y + (v - 0.5) * totalH,
    };
  }, [tileMode]);

  const clientToTexelFloat = useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const engine = glEngineRef.current;
    const tex = loadedTexRef.current;
    if (!canvas || !engine || !tex) return null;
    const rect = canvas.getBoundingClientRect();
    const { zoom, pan } = engine.getView();
    const cx = clientX - rect.left - rect.width * 0.5 - pan.x;
    const cy = clientY - rect.top - rect.height * 0.5 - pan.y;
    const totalW = tex.width * zoom * tileMode;
    const totalH = tex.height * zoom * tileMode;
    const u = cx / totalW + 0.5;
    const v = cy / totalH + 0.5;
    return {
      x: u * tex.width * tileMode,
      y: v * tex.height * tileMode,
    };
  }, [tileMode]);

  const clearOverlay = () => {
    const oc = overlayCanvasRef.current;
    if (!oc) return;
    oc.getContext("2d")?.clearRect(0, 0, oc.width, oc.height);
  };

  const drawOverlayPreview = (pts: Array<{ x: number; y: number }>, tool: EditTool) => {
    const oc = overlayCanvasRef.current;
    const engine = glEngineRef.current;
    if (!oc || !engine || pts.length === 0) return;
    const ctx = oc.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, oc.width, oc.height);
    const { zoom } = engine.getView();
    ctx.save();
    ctx.strokeStyle = tool === "eraser" ? "#F87171" : brushColor;
    ctx.fillStyle = brushColor;
    ctx.globalAlpha = brushOpacity;
    ctx.lineWidth = Math.max(1, brushSize * zoom);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (tool === "brush" || tool === "eraser") {
      ctx.beginPath();
      const s0 = texelToScreen(pts[0].x, pts[0].y);
      ctx.moveTo(s0.x, s0.y);
      for (let i = 1; i < pts.length; i++) {
        const si = texelToScreen(pts[i].x, pts[i].y);
        ctx.lineTo(si.x, si.y);
      }
      ctx.stroke();
    } else if (pts.length >= 2) {
      const a = texelToScreen(pts[0].x, pts[0].y);
      const b = texelToScreen(pts[pts.length - 1].x, pts[pts.length - 1].y);
      if (tool === "line" || tool === "arrow") {
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      } else if (tool === "rect") {
        ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      } else if (tool === "circle") {
        ctx.beginPath();
        ctx.ellipse(
          (a.x + b.x) * 0.5,
          (a.y + b.y) * 0.5,
          Math.max(1, Math.abs(b.x - a.x) * 0.5),
          Math.max(1, Math.abs(b.y - a.y) * 0.5),
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
    }
    ctx.restore();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Right button is reserved for the context menu & pixel color picker (never pan/draw)
    if (e.button === 2) return;

    const isCropOverlayTarget =
      e.target instanceof HTMLElement && Boolean(e.target.closest("[data-crop-overlay]"));
    if (e.target !== canvasRef.current && !isCropOverlayTarget) return;
    const engine = glEngineRef.current;
    if (!engine) return;

    // Middle click, Space+left, View mode, or Select tool -> Pan
    if (e.button === 1 || spaceDown || !editMode || activeTool === "select") {
      dragState.current = {
        mode: "pan",
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startTexX: 0,
        startTexY: 0,
        points: [],
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
      return;
    }

    const pt = clientToTexelFloat(e.clientX, e.clientY);
    if (!pt) return;

    if (activeTool === "text") {
      const rect = e.currentTarget.getBoundingClientRect();
      setTextDraft({
        texX: pt.x,
        texY: pt.y,
        screenX: e.clientX - rect.left,
        screenY: e.clientY - rect.top,
        value: "",
      });
      return;
    }

    if (activeTool === "crop") {
      if (
        cropBox &&
        pt.x >= cropBox.x &&
        pt.x <= cropBox.x + cropBox.w &&
        pt.y >= cropBox.y &&
        pt.y <= cropBox.y + cropBox.h
      ) {
        dragState.current = {
          mode: "crop_move",
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          startTexX: pt.x,
          startTexY: pt.y,
          points: [],
          origCrop: { ...cropBox },
        };
      } else {
        dragState.current = {
          mode: "crop_new",
          startX: e.clientX,
          startY: e.clientY,
          lastX: e.clientX,
          lastY: e.clientY,
          startTexX: pt.x,
          startTexY: pt.y,
          points: [],
        };
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
      return;
    }

    if (activeTool === "brush" || activeTool === "eraser") {
      dragState.current = {
        mode: "stroke",
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startTexX: pt.x,
        startTexY: pt.y,
        points: [pt],
      };
      drawOverlayPreview([pt], activeTool);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
      return;
    }

    if (activeTool === "line" || activeTool === "arrow" || activeTool === "rect" || activeTool === "circle") {
      dragState.current = {
        mode: "shape",
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        startTexX: pt.x,
        startTexY: pt.y,
        points: [pt, pt],
      };
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const engine = glEngineRef.current;
    if (!engine) return;

    const readout = engine.readTexelAt(e.clientX, e.clientY);
    setHoverPixel(readout);

    const ds = dragState.current;
    if (ds.mode === "none") return;

    if (ds.mode === "pan") {
      engine.panBy(e.clientX - ds.lastX, e.clientY - ds.lastY);
      ds.lastX = e.clientX;
      ds.lastY = e.clientY;
      return;
    }

    const pt = clientToTexelFloat(e.clientX, e.clientY);
    if (!pt) return;

    if (ds.mode === "stroke") {
      ds.points.push(pt);
      drawOverlayPreview(ds.points, activeTool);
    } else if (ds.mode === "shape") {
      ds.points = [ds.points[0], pt];
      drawOverlayPreview(ds.points, activeTool);
    } else if (ds.mode === "crop_new" && loadedTexRef.current) {
      const tex = loadedTexRef.current;
      const x0 = clampNum(ds.startTexX, 0, tex.width);
      const y0 = clampNum(ds.startTexY, 0, tex.height);
      const x1 = clampNum(pt.x, 0, tex.width);
      const y1 = clampNum(pt.y, 0, tex.height);
      let w = Math.abs(x1 - x0);
      let h = Math.abs(y1 - y0);
      if (cropAspect === "free") {
        setCropBox({
          x: Math.min(x0, x1),
          y: Math.min(y0, y1),
          w: Math.max(4, w),
          h: Math.max(4, h),
        });
      } else {
        const ratio = cropAspect === "1:1" ? 1 : 16 / 9;
        const sx = x1 >= x0 ? 1 : -1;
        const sy = y1 >= y0 ? 1 : -1;
        const maxW = Math.min(sx < 0 ? x0 : tex.width - x0, (sy < 0 ? y0 : tex.height - y0) * ratio);
        w = clampNum(Math.max(w, h * ratio), Math.min(8, maxW), maxW);
        h = w / ratio;
        setCropBox({
          x: sx < 0 ? x0 - w : x0,
          y: sy < 0 ? y0 - h : y0,
          w,
          h,
        });
      }
    } else if (ds.mode === "crop_move" && ds.origCrop && loadedTexRef.current) {
      const tex = loadedTexRef.current;
      const dx = pt.x - ds.startTexX;
      const dy = pt.y - ds.startTexY;
      const nx = Math.max(0, Math.min(tex.width - ds.origCrop.w, ds.origCrop.x + dx));
      const ny = Math.max(0, Math.min(tex.height - ds.origCrop.h, ds.origCrop.y + dy));
      setCropBox({ ...ds.origCrop, x: nx, y: ny });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const ds = dragState.current;
    if (ds.mode === "none") return;

    if (ds.mode === "stroke" && editorRef.current) {
      editorRef.current.drawStroke(
        ds.points,
        brushColor,
        brushSize,
        brushOpacity,
        activeTool === "eraser"
      );
      clearOverlay();
      syncFromEditor(false);
    } else if (ds.mode === "shape" && ds.points.length >= 2 && editorRef.current) {
      const a = ds.points[0];
      const b = ds.points[1];
      if (Math.hypot(b.x - a.x, b.y - a.y) > 2) {
        editorRef.current.drawShape(
          activeTool as "line" | "arrow" | "rect" | "circle",
          a.x,
          a.y,
          b.x,
          b.y,
          brushColor,
          brushSize,
          brushOpacity
        );
        syncFromEditor(false);
      }
      clearOverlay();
    }

    dragState.current.mode = "none";
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const startCropDragSession = useCallback(
    (
      e: React.PointerEvent,
      onMoveDelta: (dx: number, dy: number, texWidth: number, texHeight: number) => void
    ) => {
      if (e.button !== 0 || spaceDown || !loadedTexRef.current) return;
      const startPt = clientToTexelFloat(e.clientX, e.clientY);
      if (!startPt) return;

      e.stopPropagation();
      e.preventDefault();
      cropDragCleanupRef.current?.();

      const imgW = loadedTexRef.current.width;
      const imgH = loadedTexRef.current.height;

      const onWinMove = (ev: PointerEvent) => {
        const curPt = clientToTexelFloat(ev.clientX, ev.clientY);
        if (!curPt) return;
        onMoveDelta(curPt.x - startPt.x, curPt.y - startPt.y, imgW, imgH);
      };

      const finish = () => {
        window.removeEventListener("pointermove", onWinMove);
        window.removeEventListener("pointerup", finish);
        window.removeEventListener("pointercancel", finish);
        if (cropDragCleanupRef.current === finish) {
          cropDragCleanupRef.current = null;
        }
      };

      cropDragCleanupRef.current = finish;
      window.addEventListener("pointermove", onWinMove);
      window.addEventListener("pointerup", finish);
      window.addEventListener("pointercancel", finish);
    },
    [clientToTexelFloat, spaceDown]
  );

  const startCropHandleResize = useCallback(
    (handle: CropHandle, e: React.PointerEvent) => {
      if (!cropBox) return;
      const orig = { ...cropBox };
      const aspect = cropAspect;
      startCropDragSession(e, (dx, dy, imgW, imgH) => {
        setCropBox(computeResizedCropBox(orig, handle, dx, dy, imgW, imgH, aspect));
      });
    },
    [cropAspect, cropBox, startCropDragSession]
  );

  const startCropBoxMove = useCallback(
    (e: React.PointerEvent) => {
      if (!cropBox) return;
      const orig = { ...cropBox };
      startCropDragSession(e, (dx, dy, imgW, imgH) => {
        setCropBox({
          ...orig,
          x: clampNum(orig.x + dx, 0, Math.max(0, imgW - orig.w)),
          y: clampNum(orig.y + dy, 0, Math.max(0, imgH - orig.h)),
        });
      });
    },
    [cropBox, startCropDragSession]
  );

  const sampledReticle = useMemo(() => {
    if (!contextMenu?.pixel || !glEngineRef.current || !loadedTexRef.current) return null;
    if (tileMode === 1) {
      return texelToScreen(contextMenu.pixel.x + 0.5, contextMenu.pixel.y + 0.5);
    }
    return { x: contextMenu.localX, y: contextMenu.localY };
  }, [contextMenu, texelToScreen, tileMode, zoom2D, pan2D, viewportTick]);

  const handleContextMenu = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const engine = glEngineRef.current;
    const rect = containerRef.current?.getBoundingClientRect();
    const sampled = engine?.readTexelAt(e.clientX, e.clientY) ?? null;
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      localX: rect ? e.clientX - rect.left : 0,
      localY: rect ? e.clientY - rect.top : 0,
      pixel: sampled,
    });
  }, []);

  const handleCopyColorValue = useCallback(
    async (label: string, value: string) => {
      setContextMenu(null);
      const ok = await copyTextToClipboard(value);
      if (ok) {
        const short = value.length > 36 ? `${label}` : `${label}: ${value}`;
        showToast(`Copiado — ${short}`);
      } else {
        setError("Não foi possível acessar a área de transferência.");
      }
    },
    [setError, showToast]
  );

  const presetInfo = PACKING_PRESETS[packingPreset2D];

  const cropScreenRect = useMemo(() => {
    if (!cropBox || !glEngineRef.current || !loadedTexRef.current) return null;
    const tl = texelToScreen(cropBox.x, cropBox.y);
    const br = texelToScreen(cropBox.x + cropBox.w, cropBox.y + cropBox.h);
    return {
      left: tl.x,
      top: tl.y,
      width: Math.max(4, br.x - tl.x),
      height: Math.max(4, br.y - tl.y),
    };
  }, [cropBox, texelToScreen, zoom2D, pan2D, viewportTick]);

  const activeGridStepLabel = useMemo(() => {
    if (zoom2D >= 4.0) return "1px";
    const step = Math.pow(2, Math.ceil(Math.log2(Math.max(1, 24 / Math.max(zoom2D, 0.05)))));
    return `${step}px`;
  }, [zoom2D]);

  const editTools: Array<{ id: EditTool; icon: React.ReactNode; label: string }> = [
    { id: "select", icon: <MousePointer className="w-4 h-4" />, label: "Selecionar / Mover (Pan)" },
    { id: "crop", icon: <Crop className="w-4 h-4" />, label: "Recortar (Crop)" },
    { id: "brush", icon: <Paintbrush className="w-4 h-4" />, label: "Pincel" },
    { id: "eraser", icon: <Eraser className="w-4 h-4" />, label: "Borracha" },
    { id: "line", icon: <Minus className="w-4 h-4 -rotate-45" />, label: "Linha" },
    { id: "arrow", icon: <ArrowUpRight className="w-4 h-4" />, label: "Seta" },
    { id: "rect", icon: <Square className="w-4 h-4" />, label: "Retângulo" },
    { id: "circle", icon: <Circle className="w-4 h-4" />, label: "Círculo" },
    { id: "text", icon: <Type className="w-4 h-4" />, label: "Texto" },
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#121418]">
      {/* Main 2D workspace */}
      <div className="relative flex flex-1 min-h-0">
        {/* Floating Return to 3D Pill (when inspecting a model texture) */}
        {returnToPath && (
          <button
            onClick={() => void returnToOrigin()}
            className="absolute top-3 left-3 z-30 flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A1D24]/95 border border-[#38BDF8]/40 text-xs font-medium text-[#7DD3FC] hover:bg-[#222733] shadow-lg transition cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            {viewerForPath(returnToPath)?.returnLabel ?? "Voltar"}
          </button>
        )}

        {/* Left Quick-Edit Floating Toolbar */}
        {editMode && (
          <div className="absolute left-3 top-1/2 -translate-y-1/2 z-20 max-h-[calc(100%-24px)] overflow-y-auto flex flex-col items-center gap-0.5 p-1.5 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] shadow-2xl backdrop-blur-md">
            {editTools.map((t) => (
              <button
                key={t.id}
                title={t.label}
                onClick={() => setActiveTool(t.id)}
                className={`w-7 h-7 shrink-0 flex items-center justify-center rounded-lg transition cursor-pointer ${
                  activeTool === t.id
                    ? "bg-[#3B82F6] text-white shadow-[0_0_10px_rgba(59,130,246,0.45)]"
                    : "text-gray-400 hover:text-white hover:bg-[#252A35]"
                }`}
              >
                {t.icon}
              </button>
            ))}

            <div className="w-5 h-px bg-[#2A2F3A] my-1 shrink-0" />

            <button
              title="Rotacionar 90° Esq"
              onClick={() => {
                editorRef.current?.rotate90("ccw");
                syncFromEditor(true);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              title="Rotacionar 90° Dir"
              onClick={() => {
                editorRef.current?.rotate90("cw");
                syncFromEditor(true);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              title="Espelhar Horizontal"
              onClick={() => {
                editorRef.current?.flip("h");
                syncFromEditor(false);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <FlipHorizontal2 className="w-4 h-4" />
            </button>
            <button
              title="Espelhar Vertical"
              onClick={() => {
                editorRef.current?.flip("v");
                syncFromEditor(false);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <FlipVertical2 className="w-4 h-4" />
            </button>
            <button
              title="Redimensionar"
              onClick={() => {
                if (loadedTexRef.current) {
                  setResizeW(loadedTexRef.current.width);
                  setResizeH(loadedTexRef.current.height);
                }
                setResizeOpen(true);
              }}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <Scaling className="w-4 h-4" />
            </button>

            <div className="w-5 h-px bg-[#2A2F3A] my-1 shrink-0" />

            <button
              title="Desfazer (Ctrl+Z)"
              disabled={!canUndo2D}
              onClick={handleUndo}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] disabled:opacity-30 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              title="Refazer (Ctrl+Y)"
              disabled={!canRedo2D}
              onClick={handleRedo}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] disabled:opacity-30 cursor-pointer"
            >
              <Redo2 className="w-4 h-4" />
            </button>
            <button
              title="Copiar PNG (Ctrl+C)"
              onClick={() => void handleCopyClipboard()}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <Copy className="w-4 h-4" />
            </button>

            <button
              title="Salvar (Ctrl+S)"
              onClick={() => void handleSave(false)}
              className={`mt-1 w-full px-1.5 py-1.5 shrink-0 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 transition cursor-pointer ${
                isDirty2D
                  ? "bg-[#3B82F6] hover:bg-[#2563EB] text-white shadow"
                  : "bg-[#222734] hover:bg-[#2B3242] text-gray-200"
              }`}
            >
              <Save className="w-3.5 h-3.5" />
            </button>
            <button
              title="Salvar Como (Ctrl+Shift+S)"
              onClick={() => void handleSave(true)}
              className="w-7 h-7 shrink-0 flex items-center justify-center rounded-lg text-gray-400 hover:text-white hover:bg-[#252A35] cursor-pointer"
            >
              <SaveAll className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active Brush/Crop Sub-Toolbar */}
        {editMode && activeTool !== "select" && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-3.5 py-1.5 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] shadow-xl text-xs">
            {activeTool === "crop" ? (
              <>
                <span className="text-gray-300 font-medium">
                  Crop: {cropBox ? `${Math.round(cropBox.w)} × ${Math.round(cropBox.h)}` : "—"}
                </span>
                <div className="flex items-center gap-1">
                  {(["free", "1:1", "16:9"] as const).map((ratio) => (
                    <button
                      key={ratio}
                      onClick={() => {
                        setCropAspect(ratio);
                        if (cropBox && ratio !== "free" && loadedTexRef.current) {
                          const { width: imgW, height: imgH } = loadedTexRef.current;
                          const r = ratio === "1:1" ? 1 : 16 / 9;
                          const maxW = Math.min(imgW - cropBox.x, (imgH - cropBox.y) * r);
                          const w = Math.min(cropBox.w, Math.max(8, maxW));
                          const h = Math.round(w / r);
                          setCropBox({ ...cropBox, w: Math.round(w), h });
                        }
                      }}
                      className={`px-2 py-0.5 rounded text-[11px] cursor-pointer ${
                        cropAspect === ratio ? "bg-[#3B82F6] text-white" : "bg-[#242934] text-gray-300"
                      }`}
                    >
                      {ratio === "free" ? "Livre" : ratio}
                    </button>
                  ))}
                </div>
                <button
                  onClick={() => {
                    if (cropBox && editorRef.current) {
                      editorRef.current.crop(cropBox.x, cropBox.y, cropBox.w, cropBox.h);
                      setCropBox(null);
                      setActiveTool("select");
                      syncFromEditor(true);
                    }
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> Aplicar
                </button>
                <button
                  onClick={() => {
                    setCropBox(null);
                    setActiveTool("select");
                  }}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-[#2A2F3A] hover:bg-[#353C4A] text-gray-300 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </>
            ) : (
              <>
                <label className="flex items-center gap-1.5 text-gray-300">
                  Cor
                  <input
                    type="color"
                    value={brushColor}
                    onChange={(e) => setBrushColor(e.target.value)}
                    className="w-6 h-6 rounded border border-[#2A2F3A] bg-transparent cursor-pointer"
                  />
                </label>
                <label className="flex items-center gap-2 text-gray-300">
                  Tamanho <span className="font-mono text-gray-400 w-7">{brushSize}px</span>
                  <input
                    type="range"
                    min={1}
                    max={64}
                    value={brushSize}
                    onChange={(e) => setBrushSize(Number(e.target.value))}
                    className="mv-slider w-20"
                  />
                </label>
                <label className="flex items-center gap-2 text-gray-300">
                  Opacidade <span className="font-mono text-gray-400 w-8">{Math.round(brushOpacity * 100)}%</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={brushOpacity}
                    onChange={(e) => setBrushOpacity(Number(e.target.value))}
                    className="mv-slider w-16"
                  />
                </label>
              </>
            )}
          </div>
        )}

        {/* Active channel badge at bottom center of canvas */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 pointer-events-none flex items-center gap-2 px-3 py-1 rounded-full bg-[#1A1D24]/90 border border-[#2A2F3A] text-[11px] text-gray-300 shadow">
          {soloChannel ? (
            <>
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: CHANNEL_COLORS[soloChannel] }}
              />
              <span>
                {soloChannel.toUpperCase()} Channel · {presetInfo.labels[soloChannel]}
              </span>
            </>
          ) : (
            <span>
              Composite RGBA ({["r", "g", "b", "a"].filter((c) => channels[c as ChannelId]).map((c) => c.toUpperCase()).join("") || "Off"})
            </span>
          )}
        </div>

        {/* Save Toast */}
        {saveToast && (
          <div className="absolute top-3 right-3 z-30 px-3 py-1.5 rounded-lg bg-emerald-600/95 text-white text-xs font-medium shadow-lg">
            {saveToast}
          </div>
        )}

        {/* WebGL2 Canvas Viewport */}
        <div
          ref={containerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => setHoverPixel(null)}
          onDoubleClick={() => glEngineRef.current?.fitToViewport()}
          onContextMenu={handleContextMenu}
          className={`relative flex-1 min-w-0 overflow-hidden ${
            spaceDown || !editMode || activeTool === "select"
              ? "cursor-grab active:cursor-grabbing"
              : "cursor-crosshair"
          }`}
        >
          <canvas ref={canvasRef} className="block w-full h-full" />
          <canvas
            ref={overlayCanvasRef}
            className="pointer-events-none absolute inset-0 w-full h-full"
          />

          {/* Sampled pixel indicator while context menu is open */}
          {sampledReticle && (
            <div
              data-testid="sampled-pixel-reticle"
              style={{ left: sampledReticle.x, top: sampledReticle.y }}
              className="pointer-events-none absolute z-30 w-4 h-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.9),0_0_10px_rgba(56,189,248,0.85)]"
            />
          )}

          {/* Interactive Crop Box Overlay */}
          {cropScreenRect && editMode && activeTool === "crop" && (
            <div
              data-crop-overlay="true"
              onPointerDown={startCropBoxMove}
              className={`pointer-events-auto absolute border-2 border-[#38BDF8] shadow-[0_0_0_9999px_rgba(0,0,0,0.45)] ${
                spaceDown ? "cursor-grab" : "cursor-move"
              }`}
              style={{
                left: cropScreenRect.left,
                top: cropScreenRect.top,
                width: cropScreenRect.width,
                height: cropScreenRect.height,
              }}
            >
              {/* Rule-of-thirds guides */}
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute top-1/3 inset-x-0 h-px bg-white/25" />
                <div className="absolute top-2/3 inset-x-0 h-px bg-white/25" />
                <div className="absolute left-1/3 inset-y-0 w-px bg-white/25" />
                <div className="absolute left-2/3 inset-y-0 w-px bg-white/25" />
              </div>

              {/* Interactive corner & edge resize handles */}
              {CROP_HANDLES.map((h) => (
                <div
                  key={h.id}
                  data-crop-handle={h.id}
                  title={h.title}
                  onPointerDown={(ev) => startCropHandleResize(h.id, ev)}
                  className={`pointer-events-auto absolute z-20 shadow ${h.className}`}
                />
              ))}
            </div>
          )}

          {/* Inline Text Tool Input */}
          {textDraft && (
            <div
              className="absolute z-30 flex items-center gap-1"
              style={{ left: textDraft.screenX, top: textDraft.screenY }}
            >
              <input
                autoFocus
                type="text"
                value={textDraft.value}
                onChange={(e) => setTextDraft({ ...textDraft, value: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && editorRef.current) {
                    editorRef.current.drawText(
                      textDraft.value,
                      textDraft.texX,
                      textDraft.texY,
                      brushColor,
                      Math.max(16, brushSize * 3),
                      brushOpacity
                    );
                    setTextDraft(null);
                    syncFromEditor(false);
                  } else if (e.key === "Escape") {
                    setTextDraft(null);
                  }
                }}
                placeholder="Digite e Enter..."
                className="px-2 py-1 rounded bg-[#1A1D24] border border-[#38BDF8] text-xs text-white outline-none shadow-lg"
              />
            </div>
          )}
        </div>

        {!inspectorOpen && (
          <button
            onClick={() => setInspectorOpen(true)}
            title="Abrir Inspetor"
            className="absolute top-3 right-3 z-20 p-2 rounded-lg bg-[#1A1D24]/90 border border-[#2A2F3A] text-gray-300 hover:text-white cursor-pointer"
          >
            <PanelRightOpen className="w-4 h-4" />
          </button>
        )}

        {/* Right Collapsible Inspector */}
        {inspectorOpen && (
          <aside className="w-[272px] shrink-0 bg-[#1A1D24] border-l border-[#2A2F3A] flex flex-col overflow-y-auto">
            {/* RGBA CHANNELS 2x2 Grid */}
            <div className="p-3.5 border-b border-[#2A2F3A]">
              <div className="flex items-center justify-between mb-2.5">
                <span className="text-[11px] font-semibold tracking-wider text-gray-400">
                  RGBA CHANNELS
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() =>
                      setSoloStyle(soloStyle === "grayscale" ? "tinted" : "grayscale")
                    }
                    className="px-1.5 py-0.5 rounded bg-[#232834] hover:bg-[#2C3240] text-[10px] text-gray-300 cursor-pointer"
                    title="Alternar preview Grayscale / Colorido"
                  >
                    {soloStyle === "grayscale" ? "Gray" : "Color"}
                  </button>
                  <button
                    onClick={() => setInspectorOpen(false)}
                    className="text-gray-400 hover:text-white cursor-pointer"
                    title="Recolher Inspetor"
                  >
                    <PanelRightClose className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                {(["r", "g", "b", "a"] as ChannelId[]).map((ch) => {
                  const isSolo = soloChannel === ch;
                  const isOn = channels[ch];
                  const thumb = channelThumbs2D?.[ch];
                  const activeRing =
                    ch === "r"
                      ? "border-red-400 shadow-[0_0_0_1px_rgba(248,113,113,0.5)]"
                      : ch === "g"
                        ? "border-emerald-400 shadow-[0_0_0_1px_rgba(52,211,153,0.5)]"
                        : ch === "b"
                          ? "border-blue-400 shadow-[0_0_0_1px_rgba(96,165,250,0.5)]"
                          : "border-gray-300 shadow-[0_0_0_1px_rgba(209,213,219,0.45)]";

                  return (
                    <button
                      key={ch}
                      onClick={(e) => {
                        if (e.shiftKey) toggleChannel2D(ch);
                        else soloChannel2D(ch);
                      }}
                      title={`Clique: isolar canal ${ch.toUpperCase()} · Shift+Clique: ligar/desligar`}
                      className="group text-left cursor-pointer"
                    >
                      <div
                        className={`relative aspect-square rounded-lg overflow-hidden border transition bg-[#121418] ${
                          isSolo
                            ? activeRing
                            : isOn
                              ? "border-[#2F3644] group-hover:border-[#4B5568]"
                              : "border-[#222630] opacity-45"
                        }`}
                      >
                        {thumb && (
                          <img
                            src={thumb}
                            alt={`Canal ${ch.toUpperCase()}`}
                            className="w-full h-full object-cover"
                          />
                        )}
                        <span
                          className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[10px] font-bold bg-black/70"
                          style={{ color: CHANNEL_COLORS[ch] }}
                        >
                          {ch.toUpperCase()}
                        </span>
                      </div>
                      <div className="mt-1 text-[11px] text-center text-gray-300 truncate">
                        {ch.toUpperCase()} · {presetInfo.labels[ch]}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* PACKING PRESET */}
            <div className="p-3.5 border-b border-[#2A2F3A]">
              <div className="text-[11px] font-semibold tracking-wider text-gray-400 mb-2">
                PACKING PRESET
              </div>
              <select
                value={packingPreset2D}
                onChange={(e) => setPackingPreset2D(e.target.value as typeof packingPreset2D)}
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#14171D] border border-[#2A2F3A] text-xs text-gray-200 outline-none focus:border-[#3B82F6]"
              >
                {PACKING_PRESET_LIST.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] text-gray-500">{presetInfo.description}</p>
            </div>

            {/* INSPECT */}
            <div className="p-3.5 border-b border-[#2A2F3A] space-y-2.5">
              <div className="text-[11px] font-semibold tracking-wider text-gray-400">
                INSPECT
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] text-gray-400 mb-1.5">
                  <span>Modo Alpha</span>
                  {imageInfo2D && !imageInfo2D.hasAlpha && (
                    <span className="text-[10px] text-gray-500">Imagem opaca (A = 255)</span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    onClick={() => {
                      setAlphaChannelEnabled(true);
                      setAlphaMode2D("straight");
                    }}
                    title="Alpha padrão (PNG/TGA): aplica transparência sobre o fundo"
                    className={`py-1 rounded text-[11px] border cursor-pointer ${
                      channels.a && alphaMode2D === "straight"
                        ? "bg-[#262C38] border-[#38BDF8] text-white"
                        : "bg-[#14171D] border-[#2A2F3A] text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    Straight
                  </button>
                  <button
                    onClick={() => {
                      setAlphaChannelEnabled(true);
                      setAlphaMode2D("premultiplied");
                    }}
                    title="Alpha pré-multiplicado (VFX/EXR): composição aditiva/premult"
                    className={`py-1 rounded text-[11px] border cursor-pointer ${
                      channels.a && alphaMode2D === "premultiplied"
                        ? "bg-[#262C38] border-[#38BDF8] text-white"
                        : "bg-[#14171D] border-[#2A2F3A] text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    Premult
                  </button>
                  <button
                    onClick={() => {
                      setAlphaChannelEnabled(false);
                      setAlphaMode2D("straight");
                    }}
                    title="Ignora o canal Alpha e exibe o RGB puro mesmo onde A = 0"
                    className={`py-1 rounded text-[11px] border cursor-pointer ${
                      !channels.a
                        ? "bg-[#262C38] border-[#38BDF8] text-white"
                        : "bg-[#14171D] border-[#2A2F3A] text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    Ignorar
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between text-xs text-gray-300 cursor-pointer">
                <span>Tile 2×2 (Seamless)</span>
                <input
                  type="checkbox"
                  checked={tileMode > 1}
                  onChange={(e) => {
                    setTileMode(e.target.checked ? 2 : 1);
                    setTimeout(() => glEngineRef.current?.fitToViewport(), 10);
                  }}
                  className="accent-[#38BDF8] w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between text-xs text-gray-300 cursor-pointer">
                <span className="flex items-center gap-1.5">
                  <Grid className="w-3.5 h-3.5 text-gray-400" />
                  <span>Pixel Grid</span>
                  {showPixelGrid && (
                    <span className="px-1.5 py-0.5 rounded bg-[#232834] text-[10px] font-mono text-[#7DD3FC]">
                      {activeGridStepLabel}
                    </span>
                  )}
                </span>
                <input
                  type="checkbox"
                  checked={showPixelGrid}
                  onChange={(e) => setShowPixelGrid(e.target.checked)}
                  className="accent-[#38BDF8] w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between text-xs text-gray-300 cursor-pointer">
                <span>Normal Green (DX↔GL)</span>
                <input
                  type="checkbox"
                  checked={invertGreen2D}
                  onChange={(e) => setInvertGreen2D(e.target.checked)}
                  className="accent-[#38BDF8] w-4 h-4 cursor-pointer"
                />
              </label>

              <div className="pt-1">
                <div className="text-[11px] text-gray-400 mb-1.5">Fundo do Alpha</div>
                <div className="grid grid-cols-4 gap-1">
                  {(["checker", "black", "gray", "white"] as Bg2DMode[]).map((bg) => (
                    <button
                      key={bg}
                      onClick={() => setBgMode(bg)}
                      className={`py-1 rounded text-[11px] border cursor-pointer ${
                        bgMode === bg
                          ? "bg-[#262C38] border-[#38BDF8] text-white"
                          : "bg-[#14171D] border-[#2A2F3A] text-gray-400 hover:text-gray-200"
                      }`}
                    >
                      {bg === "checker"
                        ? "Grade"
                        : bg === "black"
                          ? "Preto"
                          : bg === "gray"
                            ? "Cinza"
                            : "Branco"}
                    </button>
                  ))}
                </div>
              </div>

              {imageInfo2D?.pixelFormat === "rgba32f" && (
                <div className="pt-1">
                  <div className="flex justify-between text-[11px] text-gray-300 mb-1">
                    <span>Exposure (HDR/EXR)</span>
                    <span className="font-mono text-gray-400">{exposure.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={5}
                    step={0.05}
                    value={exposure}
                    onChange={(e) => setExposure(Number(e.target.value))}
                    className="mv-slider w-full"
                  />
                </div>
              )}
            </div>

            {/* IMAGE INFO */}
            {imageInfo2D && (
              <div className="p-3.5 text-[11px] space-y-1.5 text-gray-400">
                <div className="font-semibold tracking-wider text-gray-400 mb-1">INFO</div>
                <div className="flex justify-between">
                  <span>Resolução</span>
                  <span className="text-gray-200 font-mono">
                    {imageInfo2D.width} × {imageInfo2D.height}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Formato</span>
                  <span className="text-gray-200">{imageInfo2D.formatLabel}</span>
                </div>
                <div className="flex justify-between">
                  <span>Profundidade</span>
                  <span className="text-gray-200">
                    {imageInfo2D.bitDepth}-bit · {imageInfo2D.originalChannels} ch
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Alpha Real</span>
                  <span className="text-gray-200">{imageInfo2D.hasAlpha ? "Sim" : "Opaco (255)"}</span>
                </div>
                {activeFile && (
                  <div className="flex justify-between">
                    <span>Tamanho</span>
                    <span className="text-gray-200">{formatBytes(activeFile.sizeBytes)}</span>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Monospace Status Bar */}
      <footer className="relative z-30 h-7 shrink-0 bg-[#161920] border-t border-[#2A2F3A] px-3 flex items-center justify-between text-[11px] font-mono text-gray-300">
        <div className="flex items-center gap-3 min-w-0">
          {hoverPixel ? (
            <>
              <span
                className="w-3 h-3 rounded-sm border border-white/20 shrink-0"
                style={{ backgroundColor: hoverPixel.hex }}
              />
              <span>
                X: {hoverPixel.x} &nbsp;Y: {hoverPixel.y}
              </span>
              <span className="text-red-400">R: {hoverPixel.r}</span>
              <span className="text-emerald-400">G: {hoverPixel.g}</span>
              <span className="text-blue-400">B: {hoverPixel.b}</span>
              <span className="text-gray-300">A: {hoverPixel.a}</span>
              <span className="text-gray-400">{hoverPixel.hex}</span>
            </>
          ) : (
            <span className="text-gray-500">
              Roda: Zoom · Esq./Meio: Mover · Botão dir.: Menu &amp; Copiar Cor · 1–4: R/G/B/A
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-gray-200">{Math.round(zoom2D * 100)}%</span>
          <button
            onClick={() => glEngineRef.current?.setActualSize()}
            className="px-1.5 py-0.5 rounded bg-[#222630] hover:bg-[#2C313E] text-[10px] text-gray-300 cursor-pointer"
            title="Tamanho Real (100%)"
          >
            1:1
          </button>
          <button
            onClick={() => glEngineRef.current?.fitToViewport()}
            className="p-1 rounded bg-[#222630] hover:bg-[#2C313E] text-gray-300 cursor-pointer"
            title="Ajustar à Tela (F)"
          >
            <Maximize2 className="w-3 h-3" />
          </button>
        </div>
      </footer>

      {/* 2D Right-Click Context Menu */}
      {contextMenu && (
        <ContextMenu2D
          x={contextMenu.x}
          y={contextMenu.y}
          pixel={contextMenu.pixel}
          canOverwrite={canOverwrite2D}
          editMode={editMode}
          onClose={() => setContextMenu(null)}
          onCopyText={(label, val) => void handleCopyColorValue(label, val)}
          onPickBrushColor={(hex) => {
            setBrushColor(hex);
            setContextMenu(null);
            showToast(`Cor do pincel: ${hex}`);
          }}
          onCopyImage={() => {
            setContextMenu(null);
            void handleCopyClipboard();
          }}
          onSave={() => {
            setContextMenu(null);
            void handleSave(false);
          }}
          onSaveAs={() => {
            setContextMenu(null);
            void handleSave(true);
          }}
          onToggleEdit={() => {
            setContextMenu(null);
            useAppStore.getState().setEditMode(!useAppStore.getState().editMode);
          }}
          onFit={() => {
            setContextMenu(null);
            glEngineRef.current?.fitToViewport();
          }}
          onActualSize={() => {
            setContextMenu(null);
            glEngineRef.current?.setActualSize();
          }}
        />
      )}

      {/* Resize Modal */}
      {resizeOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs">
          <div className="w-80 rounded-xl bg-[#1A1D24] border border-[#2A2F3A] p-4 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Redimensionar Imagem</h3>
              <button onClick={() => setResizeOpen(false)} className="text-gray-400 hover:text-white cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1 text-gray-300">
                <span>Largura (px)</span>
                <input
                  type="number"
                  min={1}
                  max={16384}
                  value={resizeW}
                  onChange={(e) => {
                    const nw = Math.max(1, Number(e.target.value));
                    setResizeW(nw);
                    if (resizeLock && loadedTexRef.current) {
                      const ratio = loadedTexRef.current.height / loadedTexRef.current.width;
                      setResizeH(Math.max(1, Math.round(nw * ratio)));
                    }
                  }}
                  className="w-full px-2 py-1.5 rounded bg-[#121418] border border-[#2A2F3A] text-white"
                />
              </label>
              <label className="space-y-1 text-gray-300">
                <span>Altura (px)</span>
                <input
                  type="number"
                  min={1}
                  max={16384}
                  value={resizeH}
                  onChange={(e) => {
                    const nh = Math.max(1, Number(e.target.value));
                    setResizeH(nh);
                    if (resizeLock && loadedTexRef.current) {
                      const ratio = loadedTexRef.current.width / loadedTexRef.current.height;
                      setResizeW(Math.max(1, Math.round(nh * ratio)));
                    }
                  }}
                  className="w-full px-2 py-1.5 rounded bg-[#121418] border border-[#2A2F3A] text-white"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={resizeLock}
                onChange={(e) => setResizeLock(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              Manter proporção
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                onClick={() => setResizeOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#252A35] text-xs text-gray-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  editorRef.current?.resizeImage(resizeW, resizeH);
                  setResizeOpen(false);
                  syncFromEditor(true);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-xs text-white font-medium cursor-pointer"
              >
                Aplicar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
