import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import {
  Bone,
  Eye,
  EyeOff,
  Filter,
  Layers,
  Maximize2,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Sun,
  AlertTriangle,
  X,
} from "lucide-react";
import { PACKING_PRESETS, PACKING_PRESET_LIST } from "../../lib/packingPresets";
import { EXTENSIONS_2D, isTauriRuntime } from "../../lib/protocol";
import { Viewer3D, type ChannelStripThumb, type UvBackgroundMapOption } from "../../engine3d/Viewer3D";
import type { UvSceneData } from "../../engine3d/uvExtractor";
import { useAppStore } from "../../store/useAppStore";
import type {
  LightingPresetId,
  MaterialSlotKind,
  PackingPresetId,
  ShadingMode,
} from "../../types/megaview";
import { UVCanvas } from "./UVCanvas";

const LIGHTING_CARDS: Array<{ id: LightingPresetId; label: string; bg: string }> = [
  { id: "studio", label: "Studio", bg: "linear-gradient(135deg, #d1d5db 0%, #374151 55%, #111827 100%)" },
  { id: "neutral", label: "Neutral", bg: "linear-gradient(135deg, #9ca3af 0%, #4b5563 60%, #1f2937 100%)" },
  { id: "outdoor", label: "Outdoor", bg: "linear-gradient(180deg, #60a5fa 0%, #bae6fd 52%, #4b5548 53%, #1f2421 100%)" },
  { id: "dark_rim", label: "Rim", bg: "linear-gradient(135deg, #0ea5e9 0%, #0f172a 50%, #f59e0b 100%)" },
];

const SPEED_OPTIONS = [0.25, 0.5, 1, 1.5, 2] as const;

function formatTimeSec(sec: number): string {
  return `${Math.max(0, sec).toFixed(2)}s`;
}

export const View3D: React.FC = () => {
  const activeFile = useAppStore((s) => s.activeFile);
  const shadingMode = useAppStore((s) => s.shadingMode);
  const wireframe = useAppStore((s) => s.wireframe);
  const wireframeOnly = useAppStore((s) => s.wireframeOnly);
  const wireframeThickness = useAppStore((s) => s.wireframeThickness);
  const wireframeColor = useAppStore((s) => s.wireframeColor);
  const xray = useAppStore((s) => s.xray);
  const xrayOpacity = useAppStore((s) => s.xrayOpacity);
  const xrayFresnel = useAppStore((s) => s.xrayFresnel);
  const layout3D = useAppStore((s) => s.layout3D);
  const lightingPreset = useAppStore((s) => s.lightingPreset);
  const sunAzimuth = useAppStore((s) => s.sunAzimuth);
  const sunElevation = useAppStore((s) => s.sunElevation);
  const sunIntensity = useAppStore((s) => s.sunIntensity);
  const envIntensity = useAppStore((s) => s.envIntensity);
  const envRotation = useAppStore((s) => s.envRotation);
  const showGrid3D = useAppStore((s) => s.showGrid3D);
  const showShadows3D = useAppStore((s) => s.showShadows3D);
  const showChannelStrip = useAppStore((s) => s.showChannelStrip);
  const materials = useAppStore((s) => s.materials);
  const meshStats = useAppStore((s) => s.meshStats);
  const uvChannel = useAppStore((s) => s.uvChannel);
  const selectedMaterialUuid = useAppStore((s) => s.selectedMaterialUuid);
  const selectedUvIsland = useAppStore((s) => s.selectedUvIsland);
  const skeletonMode = useAppStore((s) => s.skeletonMode);
  const rigInfo = useAppStore((s) => s.rigInfo);
  const animations3D = useAppStore((s) => s.animations3D);
  const activeAnimationIndex = useAppStore((s) => s.activeAnimationIndex);
  const animationPlaying = useAppStore((s) => s.animationPlaying);
  const animationLoop = useAppStore((s) => s.animationLoop);
  const animationSpeed = useAppStore((s) => s.animationSpeed);

  const {
    setShadingMode,
    setWireframe,
    setWireframeOnly,
    setWireframeThickness,
    setWireframeColor,
    setXray,
    setXrayOpacity,
    setXrayFresnel,
    setLayout3D,
    setLightingPreset,
    setSunAzimuth,
    setSunElevation,
    setSunIntensity,
    setEnvIntensity,
    setShowGrid3D,
    setShowShadows3D,
    setShowChannelStrip,
    setSceneMetadata3D,
    setSelectedMaterialUuid,
    setSelectedUvIsland,
    setSkeletonMode,
    setRigAndAnimations3D,
    setActiveAnimationIndex,
    setAnimationPlaying,
    setAnimationLoop,
    setAnimationSpeed,
    setLoading,
    setViewportReady,
    setError,
    openFilePath,
    openEmbeddedTextureIn2D,
  } = useAppStore();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportHostRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer3D | null>(null);

  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [uv0, setUv0] = useState<UvSceneData | null>(null);
  const [uv1, setUv1] = useState<UvSceneData | null>(null);
  const [loadedMapOptions, setLoadedMapOptions] = useState<UvBackgroundMapOption[]>([]);
  const [stripThumbs, setStripThumbs] = useState<ChannelStripThumb[]>([]);
  const [stripVersion, setStripVersion] = useState(0);
  const stripGeneratedForRef = useRef(-1);
  const [animTime, setAnimTime] = useState(0);

  const axisXLineRef = useRef<SVGLineElement | null>(null);
  const axisXTextRef = useRef<SVGTextElement | null>(null);
  const axisYLineRef = useRef<SVGLineElement | null>(null);
  const axisYTextRef = useRef<SVGTextElement | null>(null);
  const axisZLineRef = useRef<SVGLineElement | null>(null);
  const axisZTextRef = useRef<SVGTextElement | null>(null);

  const shadingStateRef = useRef({ mode: shadingMode, xray });
  shadingStateRef.current = { mode: shadingMode, xray };

  const splitDragRef = useRef(false);
  const pointerDownPos = useRef({ x: 0, y: 0, shiftRight: false, az: 0, el: 0 });

  const updateGizmoFromQuat = useCallback((q: THREE.Quaternion) => {
    const inv = q.clone().invert();
    const xAxis = new THREE.Vector3(1, 0, 0).applyQuaternion(inv);
    const yAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(inv);
    const zAxis = new THREE.Vector3(0, 0, 1).applyQuaternion(inv);

    const setAxis = (
      line: SVGLineElement | null,
      text: SVGTextElement | null,
      ax: number,
      ay: number
    ) => {
      if (line) {
        line.setAttribute("x2", (ax * 16).toFixed(2));
        line.setAttribute("y2", (ay * 16).toFixed(2));
      }
      if (text) {
        text.setAttribute("x", (ax * 20).toFixed(2));
        text.setAttribute("y", (ay * 20 + 3).toFixed(2));
      }
    };

    setAxis(axisXLineRef.current, axisXTextRef.current, xAxis.x, -xAxis.y);
    setAxis(axisYLineRef.current, axisYTextRef.current, yAxis.x, -yAxis.y);
    setAxis(axisZLineRef.current, axisZTextRef.current, zAxis.x, -zAxis.y);
  }, []);

  // Initialize Three.js Viewer3D once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const viewer = new Viewer3D(canvas, {
      onCameraUpdate: updateGizmoFromQuat,
      onIslandPick: (sel) => setSelectedUvIsland(sel),
      onAnimationTick: (time, playing) => {
        setAnimTime(time);
        if (!playing && useAppStore.getState().animationPlaying) {
          setAnimationPlaying(false);
        }
      },
    });
    viewerRef.current = viewer;

    const ro = new ResizeObserver(() => viewer.resize());
    if (viewportHostRef.current) ro.observe(viewportHostRef.current);

    return () => {
      ro.disconnect();
      viewer.dispose();
      viewerRef.current = null;
    };
  }, [setAnimationPlaying, setSelectedUvIsland, updateGizmoFromQuat]);

  // Ensure resize updates cleanly when layout3D or splitRatio changes
  useEffect(() => {
    const id = requestAnimationFrame(() => viewerRef.current?.resize());
    return () => cancelAnimationFrame(id);
  }, [layout3D, splitRatio, inspectorOpen]);

  // Load 3D model when activeFile changes
  useEffect(() => {
    if (!activeFile || activeFile.kind !== "3d" || !viewerRef.current) return;
    let cancelled = false;
    setLoading(true);
    stripGeneratedForRef.current = -1;
    setStripThumbs([]);
    setStripVersion((v) => v + 1);

    viewerRef.current
      .loadModel(activeFile)
      .then((res) => {
        if (cancelled) return;
        setUv0(res.uv0);
        setUv1(res.uv1);
        setLoadedMapOptions(res.mapOptions);
        setSceneMetadata3D(res.materials, res.stats);
        setRigAndAnimations3D(res.rigInfo, res.animations, res.defaultSkeletonMode);
        setAnimTime(0);
        setSelectedMaterialUuid(null);
        setViewportReady(true);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setViewportReady(true);
        setLoading(false);
        setError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [activeFile, setError, setLoading, setRigAndAnimations3D, setSceneMetadata3D, setSelectedMaterialUuid, setViewportReady]);

  const uvMapOptions = useMemo(() => {
    if (!viewerRef.current || !materials.length) return loadedMapOptions;
    return viewerRef.current.getUvMapOptions(selectedMaterialUuid, materials);
  }, [loadedMapOptions, materials, selectedMaterialUuid]);

  // Sync shading & X-Ray
  useEffect(() => {
    viewerRef.current?.setShadingState(shadingMode, xray);
  }, [shadingMode, xray]);

  // Sync Wireframe
  useEffect(() => {
    viewerRef.current?.setWireframeState(wireframe, wireframeOnly, wireframeThickness, wireframeColor);
  }, [wireframe, wireframeOnly, wireframeThickness, wireframeColor]);

  // Sync X-Ray params
  useEffect(() => {
    viewerRef.current?.setXrayParams(xrayOpacity, xrayFresnel);
  }, [xrayOpacity, xrayFresnel]);

  // Sync Lighting
  useEffect(() => {
    viewerRef.current?.setLighting(
      lightingPreset,
      sunAzimuth,
      sunElevation,
      sunIntensity,
      envIntensity,
      envRotation,
      showGrid3D,
      showShadows3D
    );
  }, [
    lightingPreset,
    sunAzimuth,
    sunElevation,
    sunIntensity,
    envIntensity,
    envRotation,
    showGrid3D,
    showShadows3D,
  ]);

  // Sync Skeleton / Rig visibility mode
  useEffect(() => {
    viewerRef.current?.setSkeletonMode(skeletonMode);
  }, [skeletonMode]);

  // Sync Animation loop & speed
  useEffect(() => {
    viewerRef.current?.setAnimationLoop(animationLoop);
  }, [animationLoop]);

  useEffect(() => {
    viewerRef.current?.setAnimationSpeed(animationSpeed);
  }, [animationSpeed]);

  // Sync UV Island Highlight onto 3D viewport
  useEffect(() => {
    viewerRef.current?.highlightUvIsland(selectedUvIsland, uvChannel);
  }, [selectedUvIsland, uvChannel]);

  // Lazily render Channel Quick-Strip thumbnails asynchronously (non-blocking) when opened
  useEffect(() => {
    if (!showChannelStrip || !viewerRef.current || !meshStats) return;
    if (stripGeneratedForRef.current === stripVersion) return;
    stripGeneratedForRef.current = stripVersion;
    let cancelled = false;
    let finished = false;
    void viewerRef.current
      .renderChannelStripThumbnailsAsync(
        () => shadingStateRef.current,
        (thumbs) => {
          if (!cancelled) setStripThumbs(thumbs);
        },
        () => cancelled
      )
      .then(() => {
        if (!cancelled) finished = true;
      });
    return () => {
      cancelled = true;
      if (!finished) stripGeneratedForRef.current = -1;
    };
  }, [meshStats, showChannelStrip, stripVersion]);

  // Keyboard shortcuts for 3D Mode
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.code === "Space" && animations3D.length > 0) {
        e.preventDefault();
        const next = !animationPlaying;
        setAnimationPlaying(next);
        viewerRef.current?.setAnimationPlaying(next);
        return;
      }
      const k = e.key.toLowerCase();
      if (k === "f") viewerRef.current?.frameCamera();
      else if (k === "w") setWireframe(!wireframe);
      else if (k === "x") setXray(!xray);
      else if (k === "b" && rigInfo?.hasSkeleton) {
        if (e.shiftKey) {
          setSkeletonMode(skeletonMode === "only" ? "overlay" : "only");
        } else {
          setSkeletonMode(skeletonMode === "hidden" ? "overlay" : "hidden");
        }
      }
      else if (k === "u") setLayout3D(layout3D === "split" ? "3d" : "split");
      else if (k === "c") setShowChannelStrip(!showChannelStrip);
      else if (k === "1") setShadingMode("full_pbr");
      else if (k === "2") setShadingMode("unlit");
      else if (k === "3") setShadingMode("clay");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    animationPlaying,
    animations3D.length,
    layout3D,
    rigInfo?.hasSkeleton,
    setAnimationPlaying,
    setLayout3D,
    setShadingMode,
    setShowChannelStrip,
    setSkeletonMode,
    setWireframe,
    setXray,
    showChannelStrip,
    skeletonMode,
    wireframe,
    xray,
  ]);

  const activeClip =
    activeAnimationIndex >= 0 && activeAnimationIndex < animations3D.length
      ? animations3D[activeAnimationIndex]
      : null;

  const handleTogglePlay = () => {
    if (!animations3D.length) return;
    const next = !animationPlaying;
    setAnimationPlaying(next);
    viewerRef.current?.setAnimationPlaying(next);
  };

  const handleSelectClip = (idx: number) => {
    setActiveAnimationIndex(idx);
    setAnimTime(0);
    viewerRef.current?.selectAnimation(idx);
  };

  const handleSeek = (t: number) => {
    setAnimTime(t);
    viewerRef.current?.seekAnimation(t);
  };

  const handleResetBindPose = () => {
    setAnimationPlaying(false);
    setAnimTime(0);
    viewerRef.current?.resetBindPose();
  };

  const handleOpenSlotIn2D = async (
    materialUuid: string,
    slotKind: MaterialSlotKind
  ) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const res = viewer.getSlotDecodedFor2D(materialUuid, slotKind);
    if (res.path) {
      await openFilePath(res.path, { keepReturnTo3D: true });
    } else if (res.embedded) {
      openEmbeddedTextureIn2D(res.embedded);
    }
  };

  const handleAssignSlotTexture = async (
    materialUuid: string,
    slotKind: MaterialSlotKind
  ) => {
    const viewer = viewerRef.current;
    if (!viewer || !isTauriRuntime()) return;
    try {
      const selected = await openFileDialog({
        multiple: false,
        title: `Selecionar textura (${slotKind})`,
        filters: [{ name: "Texturas 2D", extensions: EXTENSIONS_2D }],
      });
      const filePath =
        typeof selected === "string"
          ? selected
          : Array.isArray(selected)
            ? selected[0]
            : null;
      if (!filePath) return;
      const next = await viewer.assignMaterialSlotTexture(materialUuid, slotKind, filePath);
      setSceneMetadata3D(next, meshStats);
      stripGeneratedForRef.current = -1;
      setStripThumbs([]);
      setStripVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearSlotTexture = (
    materialUuid: string,
    slotKind: MaterialSlotKind
  ) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const next = viewer.clearMaterialSlotTexture(materialUuid, slotKind);
    setSceneMetadata3D(next, meshStats);
    stripGeneratedForRef.current = -1;
    setStripThumbs([]);
    setStripVersion((v) => v + 1);
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== canvasRef.current) return;
    const shiftRight = e.shiftKey && e.button === 2;
    pointerDownPos.current = {
      x: e.clientX,
      y: e.clientY,
      shiftRight,
      az: sunAzimuth,
      el: sunElevation,
    };
    if (shiftRight && viewerRef.current) {
      viewerRef.current.controls.enabled = false;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events
      }
    }
  };

  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointerDownPos.current.shiftRight) return;
    const dx = e.clientX - pointerDownPos.current.x;
    const dy = e.clientY - pointerDownPos.current.y;
    const nextAz = ((pointerDownPos.current.az + dx * 0.6) % 360 + 360) % 360;
    const nextEl = Math.max(5, Math.min(88, pointerDownPos.current.el - dy * 0.35));
    setSunAzimuth(Math.round(nextAz));
    setSunElevation(Math.round(nextEl));
  };

  const handleViewportPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pointerDownPos.current.shiftRight) {
      pointerDownPos.current.shiftRight = false;
      if (viewerRef.current) viewerRef.current.controls.enabled = true;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      return;
    }

    if (e.target !== canvasRef.current) return;

    // Short click in split/uv/3d picks UV island
    if (e.button === 0) {
      const dist = Math.hypot(
        e.clientX - pointerDownPos.current.x,
        e.clientY - pointerDownPos.current.y
      );
      if (dist < 4) {
        viewerRef.current?.pickAtClientPos(e.clientX, e.clientY, uvChannel);
      }
    }
  };

  const startSplitResize = (e: React.MouseEvent) => {
    e.preventDefault();
    splitDragRef.current = true;
    const onMove = (mv: MouseEvent) => {
      if (!splitDragRef.current || !viewportHostRef.current?.parentElement) return;
      const parentRect = viewportHostRef.current.parentElement.getBoundingClientRect();
      const ratio = (mv.clientX - parentRect.left) / Math.max(1, parentRect.width);
      setSplitRatio(Math.max(0.28, Math.min(0.78, ratio)));
    };
    const onUp = () => {
      splitDragRef.current = false;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sunRad = ((sunAzimuth - 90) * Math.PI) / 180;

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#121418]">
      {/* Main Area: Viewports + Right Inspector */}
      <div className="flex flex-1 min-h-0 relative">
        {/* Left/Center Viewport Area (3D | Split | UV) */}
        <div className="flex flex-1 min-w-0 min-h-0 relative">
          {/* 3D Viewport */}
          <div
            ref={viewportHostRef}
            onPointerDown={handleViewportPointerDown}
            onPointerMove={handleViewportPointerMove}
            onPointerUp={handleViewportPointerUp}
            onContextMenu={(e) => e.preventDefault()}
            className="relative min-w-0 min-h-0 overflow-hidden bg-[#121418]"
            style={{
              display: layout3D === "uv" ? "none" : "block",
              width: layout3D === "split" ? `${splitRatio * 100}%` : "100%",
              flexShrink: 0,
            }}
          >
            <canvas ref={canvasRef} className="block w-full h-full" />

            {/* Sun Direction Compass Overlay (shifts left when Reopen Inspector button appears in 3D mode) */}
            <div
              data-testid="sun-compass"
              className={`pointer-events-none absolute top-3 ${
                !inspectorOpen && layout3D === "3d" ? "right-14" : "right-3"
              } w-10 h-10 rounded-full bg-[#1A1D24]/80 border border-[#2A2F3A] flex items-center justify-center shadow transition-[right] duration-150`}
              title="Direção do Sol (Shift + Botão Direito para girar)"
            >
              <svg width="34" height="34" viewBox="0 0 34 34">
                <circle cx="17" cy="17" r="13" fill="none" stroke="#334155" strokeWidth="1" />
                <line
                  x1="17"
                  y1="17"
                  x2={17 + Math.cos(sunRad) * 11}
                  y2={17 + Math.sin(sunRad) * 11}
                  stroke="#38BDF8"
                  strokeWidth="1.5"
                />
                <circle
                  cx={17 + Math.cos(sunRad) * 11}
                  cy={17 + Math.sin(sunRad) * 11}
                  r="2.5"
                  fill="#FBBF24"
                />
              </svg>
            </div>

            {/* XYZ Axis Gizmo (Bottom Left of 3D View, mutated directly via SVG refs during orbit) */}
            <div className="pointer-events-none absolute bottom-3 left-3 w-12 h-12">
              <svg width="48" height="48" viewBox="-24 -24 48 48">
                <line ref={axisXLineRef} x1="0" y1="0" x2="16" y2="0" stroke="#EF4444" strokeWidth="1.8" />
                <text ref={axisXTextRef} x="20" y="3" fill="#EF4444" fontSize="8" textAnchor="middle" fontWeight="bold">X</text>
                <line ref={axisYLineRef} x1="0" y1="0" x2="0" y2="-16" stroke="#22C55E" strokeWidth="1.8" />
                <text ref={axisYTextRef} x="0" y="-17" fill="#22C55E" fontSize="8" textAnchor="middle" fontWeight="bold">Y</text>
                <line ref={axisZLineRef} x1="0" y1="0" x2="0" y2="16" stroke="#3B82F6" strokeWidth="1.8" />
                <text ref={axisZTextRef} x="0" y="23" fill="#3B82F6" fontSize="8" textAnchor="middle" fontWeight="bold">Z</text>
              </svg>
            </div>

            {/* Reset Camera Button */}
            <button
              onClick={() => viewerRef.current?.frameCamera()}
              title="Enquadrar Modelo (F)"
              className="absolute bottom-3 right-3 p-1.5 rounded-lg bg-[#1A1D24]/85 border border-[#2A2F3A] text-gray-300 hover:text-white cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            {/* Floating Bottom Animation Player Bar */}
            {animations3D.length > 0 && activeClip && !showChannelStrip && (
              <div
                data-testid="anim-bar"
                className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 max-w-[calc(100%-8rem)] flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] shadow-2xl backdrop-blur-md text-[11px]"
              >
                <button
                  type="button"
                  data-testid="anim-play-btn"
                  onClick={handleTogglePlay}
                  title={animationPlaying ? "Pausar (Space)" : "Reproduzir (Space)"}
                  className="w-7 h-7 shrink-0 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] text-white flex items-center justify-center cursor-pointer transition shadow"
                >
                  {animationPlaying ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 translate-x-[0.5px]" />
                  )}
                </button>

                <select
                  data-testid="anim-clip-select"
                  value={activeAnimationIndex}
                  onChange={(e) => handleSelectClip(Number(e.target.value))}
                  className="max-w-[160px] px-2 py-1 rounded-md bg-[#121418] border border-[#2A2F3A] text-gray-200 outline-none cursor-pointer"
                  title="Selecionar animação"
                >
                  {animations3D.map((clip) => (
                    <option key={clip.index} value={clip.index}>
                      {clip.name} ({formatTimeSec(clip.duration)})
                    </option>
                  ))}
                </select>

                <input
                  type="range"
                  data-testid="anim-scrubber"
                  min={0}
                  max={Math.max(0.01, activeClip.duration)}
                  step={0.01}
                  value={Math.min(animTime, Math.max(0.01, activeClip.duration))}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  className="mv-slider w-32 shrink"
                  title="Linha do tempo da animação"
                />

                <span
                  data-testid="anim-timecode"
                  className="font-mono text-[10px] text-gray-300 shrink-0 w-[78px] text-center"
                >
                  {formatTimeSec(animTime)} / {formatTimeSec(activeClip.duration)}
                </span>

                <select
                  data-testid="anim-speed-select"
                  value={animationSpeed}
                  onChange={(e) => setAnimationSpeed(Number(e.target.value))}
                  className="px-1.5 py-1 rounded-md bg-[#121418] border border-[#2A2F3A] font-mono text-[10px] text-gray-200 outline-none cursor-pointer"
                  title="Velocidade da animação"
                >
                  {SPEED_OPTIONS.map((sp) => (
                    <option key={sp} value={sp}>
                      {sp}×
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  data-testid="anim-loop-btn"
                  onClick={() => setAnimationLoop(!animationLoop)}
                  title={animationLoop ? "Loop ativado" : "Reproduzir uma vez"}
                  className={`p-1.5 rounded-md border cursor-pointer transition ${
                    animationLoop
                      ? "bg-[#0E7490]/50 border-[#22D3EE]/50 text-[#67E8F9]"
                      : "bg-[#121418] border-[#2A2F3A] text-gray-400 hover:text-gray-200"
                  }`}
                >
                  <Repeat className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  data-testid="anim-bindpose-btn"
                  onClick={handleResetBindPose}
                  title="Resetar para Bind Pose (T-Pose)"
                  className="p-1.5 rounded-md bg-[#121418] hover:bg-[#252A35] border border-[#2A2F3A] text-gray-300 hover:text-white cursor-pointer transition"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Floating Bottom 8-Thumbnail Channel Quick-Strip */}
            {showChannelStrip && stripThumbs.length > 0 && (
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 p-1.5 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] shadow-2xl backdrop-blur-md">
                {stripThumbs.map((item) => {
                  const active = !xray && shadingMode === item.mode;
                  return (
                    <button
                      key={item.mode}
                      onClick={() => {
                        if (xray) setXray(false);
                        setShadingMode(item.mode);
                      }}
                      className="flex flex-col items-center gap-1 group cursor-pointer"
                    >
                      <div
                        className={`w-12 h-12 rounded-lg overflow-hidden border transition ${
                          active
                            ? "border-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.5)]"
                            : "border-[#2A2F3A] group-hover:border-gray-400"
                        }`}
                      >
                        <img
                          src={item.dataUrl}
                          alt={item.label}
                          className="w-full h-full object-cover"
                        />
                      </div>
                      <span
                        className={`text-[10px] ${
                          active ? "text-[#7DD3FC] font-medium" : "text-gray-400"
                        }`}
                      >
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Draggable Splitter in Split Mode */}
          {layout3D === "split" && (
            <div
              onMouseDown={startSplitResize}
              className="w-1.5 shrink-0 bg-[#1A1D24] hover:bg-[#38BDF8]/60 border-x border-[#2A2F3A] cursor-col-resize transition-colors"
              title="Arrastar para redimensionar 3D | UV"
            />
          )}

          {/* Synchronized UV Panel (kept mounted once loaded for instant 3D <-> UV switching) */}
          <div
            style={{ display: layout3D === "3d" ? "none" : "flex" }}
            className="flex-1 min-w-0 min-h-0"
          >
            <UVCanvas
              uv0={uv0}
              uv1={uv1}
              mapOptions={uvMapOptions}
              onSelectIsland={(sel) => setSelectedUvIsland(sel)}
            />
          </div>

          {!inspectorOpen && (
            <button
              onClick={() => setInspectorOpen(true)}
              title="Abrir Inspetor"
              className={`absolute ${
                layout3D === "3d" ? "top-3" : "top-12"
              } right-3 z-20 p-2 rounded-lg bg-[#1A1D24]/90 border border-[#2A2F3A] text-gray-300 hover:text-white cursor-pointer`}
            >
              <PanelRightOpen className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Right Collapsible 3D Inspector */}
        {inspectorOpen && (
          <aside className="w-[288px] shrink-0 bg-[#1A1D24] border-l border-[#2A2F3A] flex flex-col overflow-y-auto">
            {/* LIGHTING */}
            <div className="p-3.5 border-b border-[#2A2F3A] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-gray-400 flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-400" /> LIGHTING
                </span>
                <button
                  onClick={() => setInspectorOpen(false)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                  title="Recolher Inspetor"
                >
                  <PanelRightClose className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {LIGHTING_CARDS.map((card) => (
                  <button
                    key={card.id}
                    onClick={() => setLightingPreset(card.id)}
                    className="flex flex-col items-center gap-1 cursor-pointer group"
                  >
                    <div
                      className={`w-full h-9 rounded-md border transition ${
                        lightingPreset === card.id
                          ? "border-[#38BDF8] shadow-[0_0_0_1px_rgba(56,189,248,0.5)]"
                          : "border-[#2A2F3A] group-hover:border-gray-500"
                      }`}
                      style={{ background: card.bg }}
                    />
                    <span
                      className={`text-[10px] ${
                        lightingPreset === card.id ? "text-[#7DD3FC] font-medium" : "text-gray-400"
                      }`}
                    >
                      {card.label}
                    </span>
                  </button>
                ))}
              </div>

              <div className="space-y-2 pt-1 text-[11px]">
                <div>
                  <div className="flex justify-between text-gray-300 mb-0.5">
                    <span>Sun Azimuth</span>
                    <span className="font-mono text-gray-400">{sunAzimuth}°</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={360}
                    value={sunAzimuth}
                    onChange={(e) => setSunAzimuth(Number(e.target.value))}
                    className="mv-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-gray-300 mb-0.5">
                    <span>Sun Elevation</span>
                    <span className="font-mono text-gray-400">{sunElevation}°</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={89}
                    value={sunElevation}
                    onChange={(e) => setSunElevation(Number(e.target.value))}
                    className="mv-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-gray-300 mb-0.5">
                    <span>Env Intensity</span>
                    <span className="font-mono text-gray-400">{envIntensity.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={3}
                    step={0.05}
                    value={envIntensity}
                    onChange={(e) => setEnvIntensity(Number(e.target.value))}
                    className="mv-slider w-full"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-gray-300 mb-0.5">
                    <span>Sun Intensity</span>
                    <span className="font-mono text-gray-400">{sunIntensity.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={0.1}
                    value={sunIntensity}
                    onChange={(e) => setSunIntensity(Number(e.target.value))}
                    className="mv-slider w-full"
                  />
                </div>

                <div className="flex items-center justify-between pt-1 text-gray-300">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showGrid3D}
                      onChange={(e) => setShowGrid3D(e.target.checked)}
                      className="accent-[#38BDF8]"
                    />
                    Grade Chão
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showShadows3D}
                      onChange={(e) => setShowShadows3D(e.target.checked)}
                      className="accent-[#38BDF8]"
                    />
                    Sombras
                  </label>
                </div>
              </div>
            </div>

            {/* X-RAY & WIREFRAME */}
            {(xray || wireframe || wireframeOnly) && (
              <div className="p-3.5 border-b border-[#2A2F3A] space-y-2 text-[11px]">
                <div className="text-[11px] font-semibold tracking-wider text-cyan-300">
                  X-RAY &amp; WIREFRAME
                </div>
                {xray && (
                  <>
                    <div>
                      <div className="flex justify-between text-gray-300 mb-0.5">
                        <span>X-Ray Opacity</span>
                        <span className="font-mono text-gray-400">
                          {Math.round(xrayOpacity * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.95}
                        step={0.01}
                        value={xrayOpacity}
                        onChange={(e) => setXrayOpacity(Number(e.target.value))}
                        className="mv-slider w-full"
                      />
                    </div>
                    <div>
                      <div className="flex justify-between text-gray-300 mb-0.5">
                        <span>Fresnel Edge</span>
                        <span className="font-mono text-gray-400">
                          {Math.round(xrayFresnel * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={xrayFresnel}
                        onChange={(e) => setXrayFresnel(Number(e.target.value))}
                        className="mv-slider w-full"
                      />
                    </div>
                  </>
                )}

                {(wireframe || wireframeOnly) && (
                  <>
                    <div>
                      <div className="flex justify-between text-gray-300 mb-0.5">
                        <span>Wireframe Thickness</span>
                        <span className="font-mono text-gray-400">
                          {wireframeThickness.toFixed(1)}px
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={3}
                        step={0.1}
                        value={wireframeThickness}
                        onChange={(e) => setWireframeThickness(Number(e.target.value))}
                        className="mv-slider w-full"
                      />
                    </div>
                    <div className="flex items-center justify-between pt-0.5">
                      <label className="flex items-center gap-2 text-gray-300 cursor-pointer">
                        <span>Cor Wire</span>
                        <input
                          type="color"
                          value={wireframeColor}
                          onChange={(e) => setWireframeColor(e.target.value)}
                          className="w-5 h-5 rounded border border-[#2A2F3A] bg-transparent cursor-pointer"
                        />
                      </label>
                      <label className="flex items-center gap-1.5 text-gray-300 cursor-pointer">
                        <span>Wireframe Only</span>
                        <input
                          type="checkbox"
                          checked={wireframeOnly}
                          onChange={(e) => setWireframeOnly(e.target.checked)}
                          className="accent-[#38BDF8]"
                        />
                      </label>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* RIG & ANIMATION */}
            {(rigInfo?.hasSkeleton || animations3D.length > 0) && (
              <div
                data-testid="inspector-rig-section"
                className="p-3.5 border-b border-[#2A2F3A] space-y-2.5 text-[11px]"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold tracking-wider text-amber-300 flex items-center gap-1.5">
                    <Bone className="w-3.5 h-3.5 text-amber-400" /> RIG &amp; ANIMATION
                  </span>
                  <div className="flex items-center gap-1.5">
                    {rigInfo?.hasSkeleton && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-[10px] font-mono text-amber-300">
                        {rigInfo.boneCount} bones
                      </span>
                    )}
                    {animations3D.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-[#3B82F6]/15 border border-[#38BDF8]/35 text-[10px] font-mono text-[#7DD3FC]">
                        {animations3D.length} clips
                      </span>
                    )}
                  </div>
                </div>

                {rigInfo?.hasSkeleton && (
                  <div className="space-y-1.5">
                    <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#121418] border border-[#2A2F3A]">
                      {(
                        [
                          { id: "hidden", label: "Oculto" },
                          { id: "overlay", label: "Mostrar Rig" },
                          { id: "only", label: "Isolar Rig" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          data-testid={`rig-mode-${opt.id}`}
                          onClick={() => setSkeletonMode(opt.id)}
                          className={`py-1 rounded-md text-[10px] font-medium transition cursor-pointer ${
                            skeletonMode === opt.id
                              ? "bg-amber-500/25 text-amber-200 border border-amber-400/45 shadow-xs"
                              : "text-gray-400 hover:text-gray-200 border border-transparent"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {rigInfo.skinnedMeshCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetBindPose}
                        className="w-full py-1 px-2 rounded-md bg-[#14171D] hover:bg-[#252A35] border border-[#2A2F3A] text-[10px] text-gray-300 hover:text-white flex items-center justify-center gap-1.5 cursor-pointer transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Bind Pose (T-Pose)
                      </button>
                    )}
                  </div>
                )}

                {animations3D.length > 0 && activeClip && (
                  <div className="space-y-2 pt-1 border-t border-[#262B36]">
                    <select
                      value={activeAnimationIndex}
                      onChange={(e) => handleSelectClip(Number(e.target.value))}
                      className="w-full px-2 py-1 rounded bg-[#14171D] border border-[#2A2F3A] text-[11px] text-gray-200 outline-none cursor-pointer"
                    >
                      {animations3D.map((clip) => (
                        <option key={clip.index} value={clip.index}>
                          {clip.name} ({formatTimeSec(clip.duration)})
                        </option>
                      ))}
                    </select>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleTogglePlay}
                        className="px-2.5 py-1 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white font-medium flex items-center gap-1 cursor-pointer transition"
                      >
                        {animationPlaying ? (
                          <>
                            <Pause className="w-3 h-3" /> Pausar
                          </>
                        ) : (
                          <>
                            <Play className="w-3 h-3" /> Play
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => setAnimationLoop(!animationLoop)}
                        className={`p-1 rounded-md border cursor-pointer transition ${
                          animationLoop
                            ? "bg-[#0E7490]/50 border-[#22D3EE]/50 text-[#67E8F9]"
                            : "bg-[#14171D] border-[#2A2F3A] text-gray-400"
                        }`}
                        title={animationLoop ? "Loop ativado" : "Sem loop"}
                      >
                        <Repeat className="w-3.5 h-3.5" />
                      </button>

                      <select
                        value={animationSpeed}
                        onChange={(e) => setAnimationSpeed(Number(e.target.value))}
                        className="ml-auto px-1.5 py-1 rounded bg-[#14171D] border border-[#2A2F3A] font-mono text-[10px] text-gray-200 outline-none cursor-pointer"
                      >
                        {SPEED_OPTIONS.map((sp) => (
                          <option key={sp} value={sp}>
                            {sp}×
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-0.5">
                      <div className="flex justify-between font-mono text-[10px] text-gray-400">
                        <span>Timeline</span>
                        <span>
                          {formatTimeSec(animTime)} / {formatTimeSec(activeClip.duration)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.01, activeClip.duration)}
                        step={0.01}
                        value={Math.min(animTime, Math.max(0.01, activeClip.duration))}
                        onChange={(e) => handleSeek(Number(e.target.value))}
                        className="mv-slider w-full"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* MATERIALS */}
            <div className="p-3.5 border-b border-[#2A2F3A] space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold tracking-wider text-gray-400">
                  MATERIALS ({materials.length})
                </span>
                <select
                  value={shadingMode}
                  onChange={(e) => {
                    if (xray) setXray(false);
                    setShadingMode(e.target.value as ShadingMode);
                  }}
                  className="px-2 py-0.5 rounded bg-[#14171D] border border-[#2A2F3A] text-[11px] text-gray-300 outline-none"
                  title="Canal de Inspeção"
                >
                  <option value="full_pbr">Full PBR</option>
                  <option value="unlit">Unlit (Albedo)</option>
                  <option value="clay">Clay (Grey)</option>
                  <option value="normal">Normal Map</option>
                  <option value="roughness">Roughness</option>
                  <option value="metalness">Metalness</option>
                  <option value="ao">Ambient Occlusion</option>
                  <option value="emissive">Emissive</option>
                  <option value="opacity">Opacity</option>
                  <option value="normal_geom">Normal Geom</option>
                  <option value="uv_checker">UV Checker</option>
                </select>
              </div>

              {materials.map((mat) => (
                <div
                  key={mat.uuid}
                  className="rounded-lg bg-[#14171D] border border-[#2A2F3A] p-2.5 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/15"
                          style={{ backgroundColor: mat.colorHex }}
                        />
                        <span className="text-xs font-medium text-gray-100 truncate">
                          {mat.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        {mat.packingPreset !== "separate" && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-medium text-emerald-300">
                            {PACKING_PRESETS[mat.packingPreset].badge}
                            {mat.autoDetectedPacking ? " · Auto" : ""}
                          </span>
                        )}
                        <span className="text-[10px] text-gray-500">
                          {mat.triangles.toLocaleString()} tris
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() =>
                          setSelectedMaterialUuid(
                            selectedMaterialUuid === mat.uuid ? null : mat.uuid
                          )
                        }
                        title="Filtrar UV deste material"
                        className={`p-1 rounded cursor-pointer ${
                          selectedMaterialUuid === mat.uuid
                            ? "bg-[#3B82F6] text-white"
                            : "text-gray-400 hover:text-white"
                        }`}
                      >
                        <Filter className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => {
                          if (!viewerRef.current) return;
                          const next = viewerRef.current.setMaterialHidden(mat.uuid, !mat.hidden);
                          setSceneMetadata3D(next, meshStats);
                        }}
                        title={mat.hidden ? "Mostrar material" : "Ocultar material"}
                        className="p-1 rounded text-gray-400 hover:text-white cursor-pointer"
                      >
                        {mat.hidden ? <EyeOff className="w-3.5 h-3.5 text-amber-400" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>

                  {/* Packing & Normal DX/GL controls */}
                  <div className="grid grid-cols-[1fr_auto] gap-1.5">
                    <select
                      value={mat.packingPreset}
                      onChange={(e) => {
                        if (!viewerRef.current) return;
                        const next = viewerRef.current.updateMaterialPacking(
                          mat.uuid,
                          e.target.value as PackingPresetId
                        );
                        setSceneMetadata3D(next, meshStats);
                        stripGeneratedForRef.current = -1;
                        setStripThumbs([]);
                        setStripVersion((v) => v + 1);
                      }}
                      className="px-2 py-1 rounded bg-[#1A1D24] border border-[#2A2F3A] text-[11px] text-gray-200 outline-none"
                      title="Padrão de empacotamento PBR"
                    >
                      {PACKING_PRESET_LIST.filter((p) => p.id !== "custom").map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => {
                        if (!viewerRef.current) return;
                        const nextConv = mat.normalConvention === "directx" ? "opengl" : "directx";
                        const next = viewerRef.current.updateMaterialNormalConvention(
                          mat.uuid,
                          nextConv
                        );
                        setSceneMetadata3D(next, meshStats);
                      }}
                      title="Alternar Normal Map DirectX ↔ OpenGL"
                      className="px-2 py-1 rounded bg-[#1A1D24] hover:bg-[#232834] border border-[#2A2F3A] text-[10px] font-mono text-gray-300 cursor-pointer"
                    >
                      {mat.normalConvention === "directx" ? "DX" : "GL"}
                    </button>
                  </div>

                  {mat.warnings.length > 0 && (
                    <div className="flex items-center gap-1.5 text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      <span>{mat.warnings.join(" · ")}</span>
                    </div>
                  )}

                  {/* Texture Slots */}
                  <div className="space-y-1.5">
                    {mat.slots.map((slot) => (
                      <div
                        key={slot.kind}
                        className="flex items-center justify-between gap-2 px-1.5 py-1 rounded bg-[#1A1D24]/80 border border-[#232834]"
                      >
                        <div
                          onClick={
                            !slot.hasTexture
                              ? () => void handleAssignSlotTexture(mat.uuid, slot.kind)
                              : undefined
                          }
                          className={`flex items-center gap-2 min-w-0 ${
                            !slot.hasTexture ? "flex-1 cursor-pointer group" : ""
                          }`}
                        >
                          <div className="w-6 h-6 rounded bg-[#121418] border border-[#2A2F3A] overflow-hidden shrink-0 flex items-center justify-center text-[9px] text-gray-600 group-hover:border-[#38BDF8]">
                            {slot.thumbUrl ? (
                              <img
                                src={slot.thumbUrl}
                                alt={slot.label}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              "+"
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="text-[11px] text-gray-200 truncate">{slot.label}</div>
                            {slot.hasTexture ? (
                              slot.textureName && (
                                <div className="text-[10px] text-gray-500 truncate">
                                  {slot.textureName}
                                </div>
                              )
                            ) : (
                              <div className="text-[10px] text-gray-500 group-hover:text-[#7DD3FC] truncate">
                                Clique para adicionar
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {slot.hasTexture ? (
                            <>
                              <button
                                onClick={() => void handleAssignSlotTexture(mat.uuid, slot.kind)}
                                title={`Trocar textura de ${slot.label}`}
                                className="p-1 rounded bg-[#232834] hover:bg-[#2F3646] text-gray-400 hover:text-white transition cursor-pointer"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => handleClearSlotTexture(mat.uuid, slot.kind)}
                                title={`Remover textura de ${slot.label}`}
                                className="p-1 rounded bg-[#232834] hover:bg-red-900/70 text-gray-400 hover:text-red-200 transition cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => void handleOpenSlotIn2D(mat.uuid, slot.kind)}
                                title="Abrir esta textura no Modo 2D (canais RGBA)"
                                className="px-1.5 py-0.5 rounded bg-[#232834] hover:bg-[#3B82F6] text-[10px] font-semibold text-gray-200 hover:text-white transition cursor-pointer"
                              >
                                2D
                              </button>
                            </>
                          ) : (
                            <button
                              onClick={() => void handleAssignSlotTexture(mat.uuid, slot.kind)}
                              title={`Carregar textura para ${slot.label}`}
                              className="p-1 rounded bg-[#232834] hover:bg-[#3B82F6] text-gray-300 hover:text-white transition cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* MESH STATS */}
            {meshStats && (
              <div className="p-3.5 text-[11px] space-y-1.5 text-gray-400">
                <div className="font-semibold tracking-wider text-gray-400 mb-1">MESH STATS</div>
                <div className="flex justify-between">
                  <span>Triangles</span>
                  <span className="text-gray-200 font-mono">
                    {meshStats.triangles.toLocaleString()} Tris
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Vertices</span>
                  <span className="text-gray-200 font-mono">
                    {meshStats.vertices.toLocaleString()} Verts
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>UV Channels</span>
                  <span className="text-gray-200 font-mono">
                    {meshStats.hasUv0 && meshStats.hasUv1
                      ? "UV0 + UV1"
                      : meshStats.hasUv0
                        ? "UV0"
                        : "Sem UV"}
                  </span>
                </div>
                {meshStats.hasUv0 && (
                  <div className="flex justify-between">
                    <span>UV Islands / Cov</span>
                    <span className="text-gray-200 font-mono">
                      {meshStats.uvIslandCount} · {meshStats.uvCoveragePct}%
                    </span>
                  </div>
                )}
              </div>
            )}
          </aside>
        )}
      </div>

      {/* Bottom Status Bar */}
      <footer className="h-7 shrink-0 bg-[#161920] border-t border-[#2A2F3A] px-3 flex items-center justify-between text-[11px] font-mono text-gray-400">
        <div className="flex items-center gap-2.5 truncate">
          <span className="text-gray-200 uppercase">{activeFile?.ext || "3D"}</span>
          <span>·</span>
          <span>
            {xray
              ? "X-Ray Fresnel"
              : shadingMode === "full_pbr"
                ? "PBR Ready"
                : shadingMode.replace("_", " ").toUpperCase()}
            {wireframe ? (wireframeOnly ? " (Wire Only)" : " + Wireframe") : ""}
          </span>
          {rigInfo?.hasSkeleton && (
            <>
              <span>·</span>
              <span className="text-amber-300">{rigInfo.boneCount} bones</span>
            </>
          )}
          {animations3D.length > 0 && (
            <>
              <span>·</span>
              <span className="text-[#7DD3FC]">{animations3D.length} anims</span>
            </>
          )}
          <span>·</span>
          <span>UV Sync On</span>
          <span>·</span>
          <span className={animationPlaying ? "text-[#38BDF8]" : "text-emerald-400"}>
            {animationPlaying ? "Animating" : "On-Demand GPU (0% Idle)"}
          </span>
        </div>

        <button
          onClick={() => setShowChannelStrip(!showChannelStrip)}
          className={`flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] cursor-pointer transition ${
            showChannelStrip
              ? "bg-[#3B82F6]/20 text-[#7DD3FC] border border-[#3B82F6]/40"
              : "bg-[#222630] hover:bg-[#2C313E] text-gray-300"
          }`}
          title="Alternar faixa de miniaturas de canais (C)"
        >
          <Layers className="w-3 h-3" />
          Canais Rápidos
        </button>
      </footer>
    </div>
  );
};
