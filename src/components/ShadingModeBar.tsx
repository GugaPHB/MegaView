import React, { useSyncExternalStore } from "react";
import { SHADING_MODES, VISIBLE_MODES } from "../lib/shadingModes";
import { useAppStore } from "../store/useAppStore";
import type { ShadingMode } from "../types/megaview";

const subscribe = (onChange: () => void) => {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
};
const visibleCount = () => VISIBLE_MODES.find((v) => window.innerWidth >= v.minWidth)!.count;

/** Seletor único do que o 3D mostra: material completo ou um canal isolado. */
export const ShadingModeBar: React.FC = () => {
  const shadingMode = useAppStore((s) => s.shadingMode);
  const xray = useAppStore((s) => s.xray);
  const { setShadingMode, setXray } = useAppStore.getState();
  const visible = useSyncExternalStore(subscribe, visibleCount);
  const more = SHADING_MODES.slice(visible);
  const inMenu = !xray && more.some((m) => m.id === shadingMode);

  const select = (mode: ShadingMode) => {
    if (xray) setXray(false);
    setShadingMode(mode);
  };
  const style = (active: boolean) =>
    active ? "bg-[#3B82F6] text-white shadow" : "text-gray-400 hover:text-gray-200";

  return (
    <div
      data-testid="shading-modes"
      className="flex items-center p-0.5 rounded-lg bg-[#121418] border border-[#2A2F3A]"
    >
      {SHADING_MODES.slice(0, visible).map((m) => (
        <button
          key={m.id}
          onClick={() => select(m.id)}
          title={m.key ? `${m.title} (${m.key})` : m.title}
          className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition cursor-pointer ${style(
            !xray && shadingMode === m.id
          )}`}
        >
          {m.label}
        </button>
      ))}
      <select
        data-testid="shading-more"
        value={inMenu ? shadingMode : ""}
        onChange={(e) => select(e.target.value as ShadingMode)}
        title="Outros canais"
        className="pl-2 pr-1 py-1 rounded-md text-xs font-medium outline-none transition cursor-pointer hover:brightness-125"
        // Estilo direto: o padrão do sistema para <select> venceria as classes. A largura segue o texto.
        style={{
          fieldSizing: "content",
          backgroundColor: inMenu ? "#3B82F6" : "transparent",
          color: inMenu ? "#ffffff" : "#9CA3AF",
        } as React.CSSProperties}
      >
        <option value="" disabled hidden>
          Mais
        </option>
        {more.map((m) => (
          <option key={m.id} value={m.id} title={m.title} className="bg-[#14171D] text-gray-200">
            {m.label}
          </option>
        ))}
      </select>
    </div>
  );
};
