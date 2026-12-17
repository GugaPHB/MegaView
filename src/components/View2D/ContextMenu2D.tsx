import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  ClipboardCopy,
  Copy,
  Hash,
  Maximize2,
  Palette,
  Pencil,
  Pipette,
  Save,
  SaveAll,
  Scan,
  SlidersHorizontal,
} from "lucide-react";
import {
  formatHsl,
  formatHsv,
  formatPixelParams,
  formatRgb,
} from "../../lib/colorUtils";
import type { PixelReadout } from "../../types/megaview";

export interface ContextMenu2DProps {
  x: number;
  y: number;
  pixel: PixelReadout | null;
  canOverwrite: boolean;
  editMode: boolean;
  onClose: () => void;
  onCopyText: (label: string, value: string) => void;
  onPickBrushColor: (hex: string) => void;
  onCopyImage: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onToggleEdit: () => void;
  onFit: () => void;
  onActualSize: () => void;
}

const CHECKER_BG =
  "repeating-conic-gradient(#2c323e 0% 25%, #1d212a 0% 50%) 50% / 8px 8px";

export const ContextMenu2D: React.FC<ContextMenu2DProps> = ({
  x,
  y,
  pixel,
  canOverwrite,
  editMode,
  onClose,
  onCopyText,
  onPickBrushColor,
  onCopyImage,
  onSave,
  onSaveAs,
  onToggleEdit,
  onFit,
  onActualSize,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pad = 8;
    const clampedX = Math.max(pad, Math.min(x, window.innerWidth - rect.width - pad));
    const clampedY = Math.max(pad, Math.min(y, window.innerHeight - rect.height - pad));
    setPos({ left: clampedX, top: clampedY });
  }, [x, y, pixel, canOverwrite]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (menuRef.current && target && menuRef.current.contains(target)) {
        return;
      }
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const onDismiss = () => onClose();

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onDismiss);
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onDismiss);
      window.removeEventListener("resize", onDismiss);
    };
  }, [onClose]);

  const hexVal = pixel ? pixel.hex : "";
  const rgbVal = pixel ? formatRgb(pixel.r, pixel.g, pixel.b, pixel.a) : "";
  const hsvVal = pixel ? formatHsv(pixel.r, pixel.g, pixel.b) : "";
  const hslVal = pixel ? formatHsl(pixel.r, pixel.g, pixel.b) : "";
  const paramsVal = pixel ? formatPixelParams(pixel) : "";

  return (
    <div
      ref={menuRef}
      data-testid="context-menu-2d"
      role="menu"
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-[296px] py-1.5 rounded-xl bg-[#1A1D24]/98 border border-[#2A2F3A] shadow-[0_18px_48px_rgba(0,0,0,0.65)] backdrop-blur-md text-xs text-gray-200 select-none"
    >
      {pixel && (
        <>
          {/* Sampled pixel header card */}
          <div className="mx-1.5 mb-1.5 px-2.5 py-2 rounded-lg bg-[#121418] border border-[#262B36] flex items-center gap-2.5">
            <div
              className="w-7 h-7 rounded-md border border-white/20 shrink-0 overflow-hidden"
              style={{ background: CHECKER_BG }}
            >
              <div
                className="w-full h-full"
                style={{
                  backgroundColor: `rgba(${pixel.r}, ${pixel.g}, ${pixel.b}, ${pixel.a / 255})`,
                }}
              />
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono font-semibold text-white truncate">{hexVal}</span>
                <span className="font-mono text-[10px] text-gray-400 shrink-0">
                  X:{pixel.x} Y:{pixel.y}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono text-[10px] mt-0.5">
                <span className="text-red-400">R:{pixel.r}</span>
                <span className="text-emerald-400">G:{pixel.g}</span>
                <span className="text-blue-400">B:{pixel.b}</span>
                <span className="text-gray-300">A:{pixel.a}</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-copy-hex"
            onClick={() => onCopyText("HEX", hexVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Hash className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span className="truncate">Copiar HEX</span>
            </span>
            <span className="font-mono text-[10px] text-gray-400 shrink-0">{hexVal}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-copy-rgb"
            onClick={() => onCopyText("RGB", rgbVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Palette className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">Copiar RGB</span>
            </span>
            <span className="font-mono text-[10px] text-gray-400 truncate max-w-[140px]">
              {rgbVal}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-copy-hsv"
            onClick={() => onCopyText("HSV", hsvVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">Copiar HSV</span>
            </span>
            <span className="font-mono text-[10px] text-gray-400 truncate max-w-[140px]">
              {hsvVal}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-copy-hsl"
            onClick={() => onCopyText("HSL", hslVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              <span className="truncate">Copiar HSL</span>
            </span>
            <span className="font-mono text-[10px] text-gray-400 truncate max-w-[140px]">
              {hslVal}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-copy-params"
            onClick={() => onCopyText("Parâmetros", paramsVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <ClipboardCopy className="w-3.5 h-3.5 text-sky-300 shrink-0" />
              <span className="truncate">Copiar parâmetros do pixel</span>
            </span>
            <span className="font-mono text-[10px] text-gray-500 shrink-0">RGBA+XY</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-pick-brush"
            onClick={() => onPickBrushColor(hexVal)}
            className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#3B82F6]/20 hover:text-white transition cursor-pointer text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Pipette className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
              <span className="truncate">Usar cor no Pincel</span>
            </span>
            <span
              className="w-3 h-3 rounded-sm border border-white/25 shrink-0"
              style={{ backgroundColor: hexVal }}
            />
          </button>

          <div className="my-1 h-px bg-[#2A2F3A]" />
        </>
      )}

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-copy-image"
        onClick={onCopyImage}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
      >
        <span className="flex items-center gap-2">
          <Copy className="w-3.5 h-3.5 text-gray-400" />
          <span>Copiar imagem (PNG)</span>
        </span>
        <span className="font-mono text-[10px] text-gray-500">Ctrl+C</span>
      </button>

      {canOverwrite && (
        <button
          type="button"
          role="menuitem"
          data-testid="ctx-save"
          onClick={onSave}
          className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
        >
          <span className="flex items-center gap-2">
            <Save className="w-3.5 h-3.5 text-gray-400" />
            <span>Salvar</span>
          </span>
          <span className="font-mono text-[10px] text-gray-500">Ctrl+S</span>
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-save-as"
        onClick={onSaveAs}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
      >
        <span className="flex items-center gap-2">
          <SaveAll className="w-3.5 h-3.5 text-gray-400" />
          <span>Salvar como...</span>
        </span>
        <span className="font-mono text-[10px] text-gray-500">Ctrl+Shift+S</span>
      </button>

      <div className="my-1 h-px bg-[#2A2F3A]" />

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-toggle-edit"
        onClick={onToggleEdit}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
      >
        <span className="flex items-center gap-2">
          <Pencil className="w-3.5 h-3.5 text-gray-400" />
          <span>{editMode ? "Sair da Edição" : "Alternar Edição Rápida"}</span>
        </span>
        <span className="font-mono text-[10px] text-gray-500">E</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-fit"
        onClick={onFit}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
      >
        <span className="flex items-center gap-2">
          <Maximize2 className="w-3.5 h-3.5 text-gray-400" />
          <span>Ajustar à Tela</span>
        </span>
        <span className="font-mono text-[10px] text-gray-500">F</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-actual-size"
        onClick={onActualSize}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 hover:bg-[#252A35] hover:text-white transition cursor-pointer text-left"
      >
        <span className="flex items-center gap-2">
          <Scan className="w-3.5 h-3.5 text-gray-400" />
          <span>Tamanho Real (100%)</span>
        </span>
        <span className="font-mono text-[10px] text-gray-500">1:1</span>
      </button>
    </div>
  );
};
