import React from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Minus,
  Pencil,
  Settings,
  Square,
  X,
} from "lucide-react";
import { PACKING_PRESETS } from "../lib/packingPresets";
import { openFileWithDialog } from "../lib/openDialog";
import { isTauriRuntime } from "../lib/protocol";
import { viewerFor } from "../lib/viewerRegistry";
import { useAppStore } from "../store/useAppStore";
import type { ChannelId } from "../types/megaview";

function formatCompactTris(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M tris`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k tris`;
  return `${n} tris`;
}

export const TopBar: React.FC = () => {
  const activeFile = useAppStore((s) => s.activeFile);
  const viewMode = useAppStore((s) => s.viewMode);
  const statusLabel = useAppStore((s) => s.statusLabel);
  const embedded2DTexture = useAppStore((s) => s.embedded2DTexture);
  const imageInfo2D = useAppStore((s) => s.imageInfo2D);
  const channels = useAppStore((s) => s.channels);
  const soloChannel = useAppStore((s) => s.soloChannel);
  const packingPreset2D = useAppStore((s) => s.packingPreset2D);
  const editMode = useAppStore((s) => s.editMode);
  const isDirty2D = useAppStore((s) => s.isDirty2D);

  const shadingMode = useAppStore((s) => s.shadingMode);
  const wireframe = useAppStore((s) => s.wireframe);
  const xray = useAppStore((s) => s.xray);
  const skeletonMode = useAppStore((s) => s.skeletonMode);
  const rigInfo = useAppStore((s) => s.rigInfo);
  const layout3D = useAppStore((s) => s.layout3D);
  const meshStats = useAppStore((s) => s.meshStats);
  const materials = useAppStore((s) => s.materials);

  const {
    openFilePath,
    navigateSibling,
    toggleChannel2D,
    soloChannel2D,
    resetChannels2D,
    setEditMode,
    setShadingMode,
    setWireframe,
    setXray,
    setSkeletonMode,
    setLayout3D,
    setSettingsOpen,
    setError,
  } = useAppStore();

  const handleOpenDialog = async () => {
    await openFileWithDialog(openFilePath, setError);
  };

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };
  const handleToggleMax = () => {
    if (isTauriRuntime()) void getCurrentWindow().toggleMaximize();
  };
  const handleClose = () => {
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  const displayName =
    viewMode === "2d" && embedded2DTexture
      ? embedded2DTexture.sourceName
      : activeFile?.name || "MegaView";

  const viewer = viewerFor(activeFile?.kind);
  const canNavSiblings =
    !embedded2DTexture &&
    (activeFile?.siblings ?? []).filter((s) => viewerFor(s.kind)?.navGroup === viewer?.navGroup)
      .length > 1;

  const channelPillConfig: Array<{
    id: ChannelId;
    label: string;
    dot: string;
    soloGlow: string;
  }> = [
    {
      id: "r",
      label: "R",
      dot: "bg-red-400",
      soloGlow: "bg-red-500/20 border-red-400 text-white shadow-[0_0_10px_rgba(248,113,113,0.45)]",
    },
    {
      id: "g",
      label: "G",
      dot: "bg-emerald-400",
      soloGlow:
        "bg-emerald-500/20 border-emerald-400 text-white shadow-[0_0_10px_rgba(52,211,153,0.45)]",
    },
    {
      id: "b",
      label: "B",
      dot: "bg-blue-400",
      soloGlow:
        "bg-blue-500/20 border-blue-400 text-white shadow-[0_0_10px_rgba(96,165,250,0.45)]",
    },
    {
      id: "a",
      label: "A",
      dot: "bg-gray-300",
      soloGlow:
        "bg-gray-400/20 border-gray-300 text-white shadow-[0_0_10px_rgba(209,213,219,0.35)]",
    },
  ];

  return (
    <header className="relative z-30 h-12 shrink-0 bg-[#171A21] border-b border-[#2A2F3A] pl-3 pr-1 flex items-center justify-between gap-2">
      {/* Left: Brand Icon + Active File + Sibling Arrows */}
      <div className="flex items-center gap-2.5 min-w-0 shrink-0">
        <div
          data-tauri-drag-region
          onDoubleClick={handleToggleMax}
          className="flex items-center gap-2 shrink-0 cursor-default py-1"
        >
          <img
            src="/icon.png"
            alt="MegaView"
            className="w-7 h-7 rounded-lg border border-[#2A2F3A] pointer-events-none"
          />
          {(viewMode === "welcome" || viewMode === "boot") && (
            <span className="text-sm font-semibold text-white tracking-tight pointer-events-none">
              MegaView
            </span>
          )}
        </div>

        {viewMode !== "welcome" && viewMode !== "boot" && (
          <>
            <div className="min-w-0 flex items-center gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-gray-100 truncate max-w-[200px]">
                    {displayName}
                  </span>
                  {viewMode === "2d" && isDirty2D && (
                    <span className="w-2 h-2 rounded-full bg-amber-400" title="Alterações não salvas" />
                  )}
                </div>
                <div className="text-[10px] text-gray-400 leading-tight">
                  {viewMode === "2d" && imageInfo2D
                    ? `${imageInfo2D.width}×${imageInfo2D.height} · ${imageInfo2D.formatLabel}`
                    : viewMode === "3d" && meshStats
                      ? `${formatCompactTris(meshStats.triangles)} · ${materials.length} mats`
                      : [statusLabel, activeFile?.ext.toUpperCase()].filter(Boolean).join(" · ")}
                </div>
              </div>
            </div>

            {canNavSiblings && (
              <div className="flex items-center gap-0.5 ml-1">
                <button
                  onClick={() => void navigateSibling(-1)}
                  title={`Arquivo Anterior (${viewer?.siblingKeys.prev})`}
                  className="p-1 rounded-md text-gray-400 hover:text-white hover:bg-[#242935] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() => void navigateSibling(1)}
                  title={`Próximo Arquivo (${viewer?.siblingKeys.next})`}
                  className="p-1 rounded-md text-gray-400 hover:text-white hover:bg-[#242935] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}

        <button
          onClick={() => void handleOpenDialog()}
          title="Abrir Arquivo (Ctrl+O)"
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#222631] hover:bg-[#2B3140] border border-[#2F3543] text-xs text-gray-200 cursor-pointer shrink-0"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" />
          <span className="hidden sm:inline">Abrir</span>
        </button>
      </div>

      {/* Drag spacer left */}
      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMax}
        className="flex-1 min-w-[12px] h-full"
      />

      {/* Center: Contextual 2D RGBA Bar OR 3D Shading & Overlays */}
      <div className="flex items-center justify-center shrink-0">
        {viewMode === "2d" && (
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#121418] border border-[#2A2F3A]">
              {channelPillConfig.map((ch) => {
                const isSolo = soloChannel === ch.id;
                const isOn = channels[ch.id];
                return (
                  <button
                    key={ch.id}
                    onClick={(e) => {
                      if (e.shiftKey) soloChannel2D(ch.id);
                      else toggleChannel2D(ch.id);
                    }}
                    onDoubleClick={() => soloChannel2D(ch.id)}
                    title={`Clique: ligar/desligar ${ch.label} · Duplo clique ou Shift+Clique: isolar ${ch.label}`}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                      isSolo
                        ? ch.soloGlow
                        : isOn
                          ? "bg-[#202531] border-[#323949] text-gray-100 hover:bg-[#282F3D]"
                          : "bg-transparent border-transparent text-gray-500 hover:text-gray-300"
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full transition ${
                        isOn || isSolo ? ch.dot : "bg-gray-600"
                      }`}
                    />
                    {ch.label}
                  </button>
                );
              })}

              {(soloChannel !== null ||
                !channels.r ||
                !channels.g ||
                !channels.b ||
                !channels.a) && (
                <button
                  onClick={resetChannels2D}
                  title="Restaurar RGBA (0)"
                  className="px-2 py-1 rounded-lg text-[11px] text-[#7DD3FC] hover:bg-[#202531] cursor-pointer"
                >
                  All
                </button>
              )}
            </div>

            {packingPreset2D !== "separate" && (
              <span className="hidden md:inline-flex items-center px-2.5 py-1 rounded-lg bg-[#202531] border border-[#2F3748] text-[11px] font-medium text-emerald-300">
                {PACKING_PRESETS[packingPreset2D].label}
              </span>
            )}
          </div>
        )}

        {viewMode === "3d" && (
          <div className="flex items-center gap-2">
            {/* Full PBR | Unlit | Clay */}
            <div className="flex items-center p-0.5 rounded-lg bg-[#121418] border border-[#2A2F3A]">
              {(
                [
                  { id: "full_pbr", label: "Full PBR" },
                  { id: "unlit", label: "Unlit" },
                  { id: "clay", label: "Clay" },
                ] as const
              ).map((m) => {
                const active = !xray && shadingMode === m.id;
                return (
                  <button
                    key={m.id}
                    onClick={() => {
                      if (xray) setXray(false);
                      setShadingMode(m.id);
                    }}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                      active
                        ? "bg-[#3B82F6] text-white shadow"
                        : "text-gray-400 hover:text-gray-200"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            {/* Wire | X-Ray */}
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#121418] border border-[#2A2F3A]">
              <button
                onClick={() => setWireframe(!wireframe)}
                title="Alternar Wireframe (W)"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  wireframe
                    ? "bg-[#0E7490]/60 text-[#67E8F9] border border-[#22D3EE]/50 shadow-[0_0_10px_rgba(34,211,238,0.25)]"
                    : "text-gray-400 hover:text-gray-200 border border-transparent"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${wireframe ? "bg-[#22D3EE]" : "bg-gray-600"}`} />
                Wire
              </button>
              <button
                onClick={() => setXray(!xray)}
                title="Alternar X-Ray Fresnel (X)"
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  xray
                    ? "bg-[#0E7490]/60 text-[#67E8F9] border border-[#22D3EE]/50 shadow-[0_0_10px_rgba(34,211,238,0.25)]"
                    : "text-gray-400 hover:text-gray-200 border border-transparent"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${xray ? "bg-[#22D3EE]" : "bg-gray-600"}`} />
                X-Ray
              </button>
              {rigInfo?.hasSkeleton && (
                <button
                  data-testid="topbar-rig-btn"
                  onClick={() =>
                    setSkeletonMode(skeletonMode === "hidden" ? "overlay" : "hidden")
                  }
                  title="Alternar Skeleton / Rig (B · Shift+B para isolar)"
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                    skeletonMode !== "hidden"
                      ? "bg-amber-500/20 text-amber-300 border border-amber-400/50 shadow-[0_0_10px_rgba(251,191,36,0.22)]"
                      : "text-gray-400 hover:text-gray-200 border border-transparent"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      skeletonMode !== "hidden" ? "bg-amber-400" : "bg-gray-600"
                    }`}
                  />
                  Rig
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Drag spacer right */}
      <div
        data-tauri-drag-region
        onDoubleClick={handleToggleMax}
        className="flex-1 min-w-[12px] h-full"
      />

      {/* Right: Mode-Specific Layout/Edit + Settings + Window Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {viewMode === "2d" && (
          <button
            onClick={() => setEditMode(!editMode)}
            title="Modo de Edição Rápida (E)"
            className={`flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
              editMode
                ? "bg-[#3B82F6] text-white shadow-[0_0_12px_rgba(59,130,246,0.45)]"
                : "bg-[#222631] hover:bg-[#2B3140] border border-[#2F3543] text-gray-200"
            }`}
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit
          </button>
        )}

        {viewMode === "3d" && (
          <div className="flex items-center p-0.5 rounded-lg bg-[#121418] border border-[#2A2F3A]">
            {(
              [
                { id: "3d", label: "3D" },
                { id: "split", label: "3D | UV" },
                { id: "uv", label: "UV" },
              ] as const
            ).map((l) => (
              <button
                key={l.id}
                onClick={() => setLayout3D(l.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                  layout3D === l.id
                    ? "bg-[#3B82F6] text-white shadow"
                    : "text-gray-400 hover:text-gray-200"
                }`}
              >
                {l.label}
              </button>
            ))}
          </div>
        )}

        <button
          onClick={() => setSettingsOpen(true)}
          title="Configurações & Associação Windows"
          className="p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-[#242935] cursor-pointer"
        >
          <Settings className="w-4 h-4" />
        </button>

        {/* Native Windows 11 Titlebar Buttons */}
        <div className="flex items-center ml-1">
          <button
            onClick={handleMinimize}
            title="Minimizar"
            className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 rounded cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleToggleMax}
            title="Maximizar / Restaurar"
            className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-white hover:bg-white/10 rounded cursor-pointer"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            data-testid="titlebar-close"
            onClick={handleClose}
            title="Fechar"
            className="w-9 h-9 flex items-center justify-center text-gray-400 hover:text-white hover:bg-red-600/85 rounded cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </header>
  );
};
