import { lazy } from "react";
import { Clapperboard } from "lucide-react";
import type { ViewerDefinition } from "../../lib/viewerRegistry";

export const VIDEO_EXTENSIONS = [
  "mkv", "mp4", "mov", "avi", "webm", "ts", "m2ts", "wmv", "flv", "mpg", "mpeg", "m4v",
];
export const SUBTITLE_EXTENSIONS = ["srt", "ass", "ssa", "vtt"];

const hasExt = (list: string[]) => (path: string) =>
  list.includes(path.split(".").pop()?.toLowerCase() ?? "");

export const videoViewer: ViewerDefinition = {
  kind: "video",
  extensions: VIDEO_EXTENSIONS,
  label: "Vídeos",
  Component: lazy(() => import("./VideoView").then((m) => ({ default: m.VideoView }))),
  loadingMessage: "Carregando reprodutor de vídeo...",
  Icon: Clapperboard,
  accent: {
    text: "text-violet-300",
    chip: "bg-violet-500/20 border-violet-500/50 text-violet-300",
  },
  welcome: {
    title: "Modo Vídeo · Player & Legendas",
    description:
      "Aceleração por GPU, legendas com ajuste de atraso, quadro a quadro, loop A-B e captura de quadro para o editor 2D.",
    formats: "MKV · MP4 · MOV · AVI · WebM · TS · WMV · FLV · MPG",
  },
  returnLabel: "Voltar ao vídeo",
  navGroup: "video",
  siblingKeys: { prev: "PgUp", next: "PgDn" },
  ownsArrowKeys: true,
  transparent: true,
  acceptDrop: (paths) => {
    const subtitles = paths.filter(hasExt(SUBTITLE_EXTENSIONS));
    if (subtitles.length === 0) return false;
    const withVideo = paths.some(hasExt(VIDEO_EXTENSIONS));
    void import("./player").then((p) => p.addSubtitles(subtitles, withVideo));
    return !withVideo;
  },
};
