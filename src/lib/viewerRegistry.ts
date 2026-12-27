import { lazy, type ComponentType, type LazyExoticComponent } from "react";
import { Box, Image as ImageIcon, type LucideIcon } from "lucide-react";
import { EXTENSIONS_2D, EXTENSIONS_3D } from "./protocol";
import { videoViewer } from "../modules/video/definition";
import type { FileKind } from "../types/megaview";

/**
 * Ponto de extensão dos visualizadores. Cada tipo de arquivo se descreve aqui e o resto do app
 * (abrir, arrastar, recentes, associações, tela inicial) consulta o registro.
 * Remover um módulo = apagar a pasta dele e a linha em VIEWERS.
 */
export interface ViewerDefinition {
  kind: FileKind;
  extensions: string[];
  /** Nome do filtro no seletor de arquivos e do grupo nas configurações. */
  label: string;
  Component: LazyExoticComponent<ComponentType>;
  loadingMessage: string;
  Icon: LucideIcon;
  accent: { text: string; chip: string };
  welcome: { title: string; description: string; formats: string };
  /** Texto do botão de retorno quando outro visualizador foi aberto a partir deste. */
  returnLabel: string;
  /** Anterior/próximo só passa por tipos do mesmo grupo. */
  navGroup: string;
  siblingKeys: { prev: string; next: string };
  /** O visualizador usa as setas para outra coisa. */
  ownsArrowKeys?: boolean;
  /** Desenha numa superfície nativa por baixo da WebView. */
  transparent?: boolean;
  /** Devolve true quando consumiu os arquivos soltos (ex.: legendas). */
  acceptDrop?: (paths: string[]) => boolean;
}

const ARROWS = { prev: "←", next: "→" };

const viewer2D: ViewerDefinition = {
  kind: "2d",
  extensions: EXTENSIONS_2D,
  label: "Imagens & Texturas 2D",
  Component: lazy(() => import("../components/View2D/View2D").then((m) => ({ default: m.View2D }))),
  loadingMessage: "Carregando visualizador 2D...",
  Icon: ImageIcon,
  accent: {
    text: "text-emerald-300",
    chip: "bg-emerald-500/20 border-emerald-500/45 text-emerald-300",
  },
  welcome: {
    title: "Modo 2D · Texturas & Edição",
    description:
      "Canais RGBA separados (Unpremultiplied), Unreal ORM / Unity Mask, Tile 2×2, Pixel Grid, Recorte e Pintura rápida.",
    formats: "PNG · JPG · WebP · TGA · DDS · PSD · EXR · HDR · TIFF · KTX2",
  },
  returnLabel: "Voltar para 2D",
  navGroup: "assets",
  siblingKeys: ARROWS,
};

const viewer3D: ViewerDefinition = {
  kind: "3d",
  extensions: EXTENSIONS_3D,
  label: "Modelos 3D",
  Component: lazy(() => import("../components/View3D/View3D").then((m) => ({ default: m.View3D }))),
  loadingMessage: "Carregando visualizador 3D...",
  Icon: Box,
  accent: {
    text: "text-[#38BDF8]",
    chip: "bg-[#3B82F6]/20 border-[#3B82F6]/50 text-[#7DD3FC]",
  },
  welcome: {
    title: "Modo 3D · PBR, ORM & UV Split",
    description:
      "Full Shader PBR, auto-detecção ORM/ARM/RMA, Iluminação Studio + Sol, Clay, Wireframe, X-Ray Fresnel e Split View 3D | UV.",
    formats: "FBX · GLB · glTF · OBJ · STL · PLY · DAE · 3DS · USDZ",
  },
  returnLabel: "Voltar para 3D",
  navGroup: "assets",
  siblingKeys: ARROWS,
};

// O motor de vídeo só acompanha a versão Windows.
const isWindows = typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");

export const VIEWERS: ViewerDefinition[] = [viewer2D, viewer3D, ...(isWindows ? [videoViewer] : [])];

export const ALL_EXTENSIONS = VIEWERS.flatMap((v) => v.extensions);

export function viewerFor(kind: string | null | undefined): ViewerDefinition | undefined {
  return VIEWERS.find((v) => v.kind === kind);
}

export function viewerForPath(path: string | null | undefined): ViewerDefinition | undefined {
  const ext = path?.split(".").pop()?.toLowerCase();
  return ext ? VIEWERS.find((v) => v.extensions.includes(ext)) : undefined;
}
