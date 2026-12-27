const PREFS_KEY = "megaview.videoPrefs.v1";
const POSITIONS_KEY = "megaview.videoPositions.v1";
const MAX_POSITIONS = 200;
/** Não vale retomar logo no começo nem nos créditos finais. */
const MIN_RESUME_SECONDS = 30;
const MAX_RESUME_RATIO = 0.95;

export interface VideoPrefs {
  volume: number;
  subScale: number;
  subPos: number;
}

function read<T>(key: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Sem espaço: segue sem lembrar
  }
}

const DEFAULT_PREFS: VideoPrefs = { volume: 100, subScale: 1, subPos: 100 };

/** O silêncio vale só enquanto o app está aberto: um vídeo mudo no dia seguinte parece defeito. */
export function loadPrefs(): VideoPrefs {
  const { volume, subScale, subPos } = read(PREFS_KEY, DEFAULT_PREFS);
  return { volume: volume || DEFAULT_PREFS.volume, subScale, subPos };
}
export const savePrefs = (prefs: VideoPrefs) => write(PREFS_KEY, prefs);

type Positions = Record<string, { t: number; at: number }>;

export function loadPosition(path: string): number {
  return read<Positions>(POSITIONS_KEY, {})[path.toLowerCase()]?.t ?? 0;
}

export function savePosition(path: string, time: number, duration: number) {
  if (duration <= 0) return;
  const all = read<Positions>(POSITIONS_KEY, {});
  delete all[path.toLowerCase()];
  if (time >= MIN_RESUME_SECONDS && time <= duration * MAX_RESUME_RATIO) {
    all[path.toLowerCase()] = { t: Math.floor(time), at: Date.now() };
  }
  const kept = Object.entries(all)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_POSITIONS);
  write(POSITIONS_KEY, Object.fromEntries(kept));
}
