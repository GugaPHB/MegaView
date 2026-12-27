import { create } from "zustand";
import { loadPrefs } from "./persistence";

export interface Track {
  id: number;
  type: "video" | "audio" | "sub";
  title?: string;
  lang?: string;
  codec?: string;
  selected?: boolean;
  external?: boolean;
  "external-filename"?: string;
  "demux-channel-count"?: number;
}

export interface Chapter {
  title?: string;
  time: number;
}

export const MAX_VOLUME = 200;

export type Panel = "subs" | "audio" | "speed" | "help" | null;

export interface Osd {
  text: string;
  action?: { label: string; run: () => void };
  seq: number;
}

export interface VideoState {
  path: string | null;
  ready: boolean;
  /** O arquivo não pôde ser reproduzido. */
  failed: boolean;
  /** Posição sob o dedo durante o arrasto da barra. */
  scrub: number | null;
  timePos: number;
  duration: number;
  paused: boolean;
  /** 0 a MAX_VOLUME. Volume e mudo pertencem à interface; acima de 100 o motor usa um filtro de reforço. */
  volume: number;
  muted: boolean;
  speed: number;
  subDelay: number;
  subScale: number;
  /** Posição escolhida (100 = rodapé). A enviada ao motor sobe enquanto a barra está visível. */
  subPos: number;
  tracks: Track[];
  chapters: Chapter[];
  loopA: number | null;
  loopB: number | null;
  ended: boolean;
  width: number;
  height: number;
  fps: number;
  panel: Panel;
  osd: Osd | null;
}

const FILE_DEFAULTS = {
  ready: false,
  failed: false,
  scrub: null,
  timePos: 0,
  duration: 0,
  paused: true,
  speed: 1,
  subDelay: 0,
  tracks: [] as Track[],
  chapters: [] as Chapter[],
  loopA: null,
  loopB: null,
  ended: false,
  width: 0,
  height: 0,
  fps: 0,
};

export const useVideoStore = create<VideoState>(() => ({
  path: null,
  ...loadPrefs(),
  muted: false,
  panel: null,
  osd: null,
  ...FILE_DEFAULTS,
}));

export function resetForFile(path: string | null) {
  useVideoStore.setState({ ...FILE_DEFAULTS, path });
}

type Raw = string | null;
const num = (fallback: number) => (v: Raw) => {
  const n = v === null ? NaN : Number(v);
  return Number.isFinite(n) ? n : fallback;
};
const flag = (v: Raw) => v === "yes";
const list = <T,>(v: Raw): T[] => {
  try {
    const parsed = JSON.parse(v ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const optionalTime = (v: Raw) => (v === null || v === "no" ? null : num(0)(v));

/** Traduz cada propriedade do motor para um campo do estado. */
const PARSERS: Record<string, (v: Raw) => Partial<VideoState>> = {
  "time-pos": (v) => (v === null ? {} : { timePos: Math.max(0, num(0)(v)) }),
  duration: (v) => ({ duration: num(0)(v) }),
  pause: (v) => ({ paused: flag(v) }),
  speed: (v) => ({ speed: num(1)(v) }),
  "sub-delay": (v) => ({ subDelay: num(0)(v) }),
  "sub-scale": (v) => ({ subScale: num(1)(v) }),
  "track-list": (v) => ({ tracks: list<Track>(v) }),
  "chapter-list": (v) => ({ chapters: list<Chapter>(v) }),
  "ab-loop-a": (v) => ({ loopA: optionalTime(v) }),
  "ab-loop-b": (v) => ({ loopB: optionalTime(v) }),
  "eof-reached": (v) => ({ ended: flag(v) }),
  width: (v) => ({ width: num(0)(v) }),
  height: (v) => ({ height: num(0)(v) }),
  "container-fps": (v) => ({ fps: num(0)(v) }),
};

export function parseProps(props: Record<string, Raw>): Partial<VideoState> {
  return Object.assign({}, ...Object.entries(props).map(([k, v]) => PARSERS[k]?.(v) ?? {}));
}
