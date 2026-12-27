import type { ShadingMode } from "../types/megaview";

export interface ShadingModeOption {
  id: ShadingMode;
  label: string;
  title: string;
  /** Tecla de atalho no modo 3D. */
  key?: string;
}

/** Lista única dos modos de inspeção: gera os botões, o menu "Mais" e os atalhos. */
export const SHADING_MODES: ShadingModeOption[] = [
  { id: "full_pbr", label: "Full PBR", title: "Material completo", key: "1" },
  { id: "unlit", label: "Unlit", title: "Albedo sem luz", key: "2" },
  { id: "clay", label: "Clay", title: "Massinha cinza, só a forma", key: "3" },
  { id: "normal", label: "Normal", title: "Normal map", key: "4" },
  { id: "roughness", label: "Roughness", title: "Rugosidade", key: "5" },
  { id: "metalness", label: "Metalness", title: "Metalicidade", key: "6" },
  { id: "ao", label: "AO", title: "Oclusão ambiente", key: "7" },
  { id: "uv_checker", label: "UV Checker", title: "Xadrez nas UVs", key: "8" },
  { id: "emissive", label: "Emissive", title: "Emissão" },
  { id: "opacity", label: "Opacity", title: "Opacidade" },
  { id: "normal_geom", label: "Normal Geom", title: "Normais da malha" },
];

/** Quantos modos viram botão conforme a largura da janela; o resto fica no menu. */
export const VISIBLE_MODES = [
  { minWidth: 1440, count: 8 },
  { minWidth: 1060, count: 3 },
  { minWidth: 0, count: 0 },
];
