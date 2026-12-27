import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { setAppFullscreen } from "../../lib/fullscreen";
import { useAppStore } from "../../store/useAppStore";
import { SUBTITLE_EXTENSIONS } from "./definition";
import { formatDelay, formatSpeed, formatTime } from "./format";
import { loadPosition, savePosition, savePrefs } from "./persistence";
import { MAX_VOLUME, parseProps, resetForFile, useVideoStore, type Osd, type Panel } from "./videoStore";

interface Snapshot {
  path: string | null;
  ready: boolean;
  error: string | null;
  props: Record<string, string | null>;
}

const get = useVideoStore.getState;
const set = useVideoStore.setState;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

function reportError(err: unknown) {
  useAppStore.getState().setError(err instanceof Error ? err.message : String(err));
}

/** Fila única: teclas repetidas chegam ao motor na ordem em que foram apertadas. */
let queue: Promise<unknown> = Promise.resolve();
function send(cmd: string, args: Record<string, unknown>): Promise<void> {
  const result = queue.then(() => invoke<void>(cmd, args));
  queue = result.catch(() => undefined);
  return result;
}

const setProp = (name: string, value: string | number) =>
  send("video_set", { name, value: String(value) }).catch(reportError);
const command = (...args: Array<string | number>) =>
  send("video_command", { args: args.map(String) }).catch(reportError);

// ---------------------------------------------------------------- aviso na tela (OSD)

let osdSeq = 0;
let osdTimer = 0;
export function showOsd(text: string, action?: Osd["action"]) {
  window.clearTimeout(osdTimer);
  set({ osd: { text, action, seq: ++osdSeq } });
  osdTimer = window.setTimeout(() => set({ osd: null }), action ? 4000 : 1200);
}

// ---------------------------------------------------------------- ciclo de vida

/** Propriedades que já chegaram por evento desde a abertura: valem mais que o retrato inicial. */
let freshProps = new Set<string>();
let pendingSubtitles: string[] = [];

function applySnapshot(snap: Snapshot, initial = false) {
  const state = get();
  if (!snap.path || snap.path.toLowerCase() !== state.path?.toLowerCase()) return;
  const props = initial
    ? Object.fromEntries(Object.entries(snap.props).filter(([k]) => !freshProps.has(k)))
    : snap.props;
  if (!initial) Object.keys(props).forEach((k) => freshProps.add(k));

  if (state.failed) return;
  const becameReady = snap.ready && !state.ready;
  set({ ...parseProps(props), ready: state.ready || snap.ready });
  if (snap.error) {
    resetForFile(state.path);
    set({ failed: true, panel: null });
    useAppStore.setState({ statusLabel: null });
    reportError(snap.error);
    finishLoading();
  } else if (becameReady) {
    finishLoading();
    void flushSubtitles();
  }
}

function finishLoading() {
  useAppStore.setState({ viewportReady: true, loading: false, loadingMessage: null });
}

export function subscribe(): () => void {
  const unlisten = listen<Snapshot>("video://state", (ev) => applySnapshot(ev.payload));
  return () => void unlisten.then((fn) => fn());
}

export async function openVideo(path: string) {
  resetForFile(path);
  freshProps = new Set();
  const start = loadPosition(path);
  try {
    const snap = await invoke<Snapshot>("video_open", { path, start });
    if (get().path !== path) return;
    applySnapshot(snap, true);
    await Promise.all([
      setProp("volume", get().volume),
      setProp("mute", get().muted ? "yes" : "no"),
      setProp("sub-scale", get().subScale),
      applySubPos(),
    ]);
    if (start > 0) showOsd(`Retomado em ${formatTime(start)} · Home volta ao início`);
  } catch (err) {
    if (get().path !== path) return;
    reportError(err);
    finishLoading();
  }
}

export function rememberPosition() {
  const { path, ready, timePos, duration } = get();
  if (path && ready) savePosition(path, timePos, duration);
}

export async function closeVideo() {
  rememberPosition();
  resetForFile(null);
  set({ panel: null, osd: null });
  pendingSubtitles = [];
  await setAppFullscreen(false).catch(reportError);
  await invoke("video_close").catch(reportError);
}

export const setTopInset = (px: number) =>
  invoke("video_top_inset", { px: Math.round(px) }).catch(reportError);

// ---------------------------------------------------------------- reprodução

export async function togglePlay() {
  const { paused, ended } = get();
  if (ended) await command("seek", 0, "absolute+exact");
  await setProp("pause", paused || ended ? "no" : "yes");
}

export function seekBy(seconds: number) {
  const { timePos, duration } = get();
  const target = clamp(timePos + seconds, 0, duration || Infinity);
  set({ timePos: target });
  void command("seek", target.toFixed(3), "absolute+exact");
  showOsd(`${seconds > 0 ? "+" : "−"}${Math.abs(seconds)} s · ${formatTime(target)}`);
}

export function seekTo(time: number) {
  set({ timePos: time });
  void command("seek", time.toFixed(3), "absolute+exact");
}

const PREVIEW_EVERY_MS = 60;
const PREVIEW_SETTLE_MS = 150;
let previewAt = 0;
let settleTimer = 0;
/** Arrasto: quadros-chave (rápidos) enquanto se move e o ponto exato quando a mão para. */
export function scrubTo(time: number) {
  set({ scrub: time });
  window.clearTimeout(settleTimer);
  settleTimer = window.setTimeout(() => seekTo(time), PREVIEW_SETTLE_MS);
  if (performance.now() - previewAt < PREVIEW_EVERY_MS) return;
  previewAt = performance.now();
  void command("seek", time.toFixed(3), "absolute+keyframes");
}

export function endScrub(time: number | null) {
  window.clearTimeout(settleTimer);
  if (time !== null) seekTo(time);
  set({ scrub: null });
}

export function stepFrame(direction: 1 | -1) {
  void command(direction > 0 ? "frame-step" : "frame-back-step");
  showOsd(direction > 0 ? "Quadro seguinte" : "Quadro anterior");
}

export function setSpeed(speed: number) {
  const next = Math.round(clamp(speed, 0.25, 4) * 100) / 100;
  void setProp("speed", next);
  showOsd(`Velocidade ${formatSpeed(next)}`);
}
export const speedBy = (delta: number) => setSpeed(get().speed + delta);

export function cycleAbLoop() {
  const { loopA, loopB, timePos } = get();
  // O motor alterna início → fim → desligado usando a posição exata do quadro.
  void command("ab-loop");
  if (loopA === null) {
    showOsd(`Loop: início em ${formatTime(timePos)} · L marca o fim`);
  } else if (loopB === null) {
    showOsd(`Loop de ${formatTime(loopA)} a ${formatTime(timePos)}`);
  } else {
    showOsd("Loop desligado");
  }
}

// ---------------------------------------------------------------- volume e legendas

function persistPrefs() {
  const { volume, subScale, subPos } = get();
  savePrefs({ volume, subScale, subPos });
}

export function setVolume(volume: number) {
  const next = Math.round(clamp(volume, 0, MAX_VOLUME));
  set({ volume: next, muted: false });
  void setProp("volume", next);
  void setProp("mute", "no");
  persistPrefs();
  showOsd(`Volume ${next}%${next > 100 ? " · reforçado" : ""}`);
}
export const volumeBy = (delta: number) => setVolume(get().volume + delta);

export function toggleMute() {
  const muted = !get().muted;
  set({ muted });
  void setProp("mute", muted ? "yes" : "no");
  persistPrefs();
  showOsd(muted ? "Som desligado" : `Volume ${get().volume}%`);
}

export function setSubDelay(seconds: number) {
  const next = Math.round(seconds * 1000) / 1000;
  set({ subDelay: next });
  void setProp("sub-delay", next);
  showOsd(`Atraso da legenda ${formatDelay(next)}`);
}
export const subDelayBy = (seconds: number) => setSubDelay(get().subDelay + seconds);

export function setSubScale(scale: number) {
  const next = Math.round(clamp(scale, 0.4, 3) * 10) / 10;
  set({ subScale: next });
  void setProp("sub-scale", next);
  persistPrefs();
}

/** Fração da altura (em %) coberta pela barra de controles no momento. */
let coveredPercent = 0;
const applySubPos = () =>
  setProp("sub-pos", Math.min(get().subPos, Math.floor(100 - coveredPercent)));

/** Sobe a legenda enquanto a barra estiver na frente dela. */
export function setCoveredArea(percent: number) {
  coveredPercent = percent;
  if (get().ready) void applySubPos();
}

export function setSubPos(pos: number) {
  const next = Math.round(clamp(pos, 0, 100));
  set({ subPos: next });
  applySubPos();
  persistPrefs();
}

export const selectTrack = (type: "audio" | "sub", id: number | null) =>
  setProp(type === "audio" ? "aid" : "sid", id ?? "no");

async function flushSubtitles() {
  const files = pendingSubtitles;
  pendingSubtitles = [];
  for (const file of files) {
    try {
      await send("video_command", { args: ["sub-add", file, "select"] });
      showOsd(`Legenda: ${baseName(file)}`);
    } catch {
      reportError(`Não foi possível abrir a legenda ${baseName(file)}.`);
    }
  }
}

/** `waitForNext`: as legendas vieram junto com um vídeo que ainda vai abrir. */
export function addSubtitles(paths: string[], waitForNext = false) {
  pendingSubtitles.push(...paths);
  if (!waitForNext && get().ready) void flushSubtitles();
}

export async function pickSubtitle() {
  const file = await openFileDialog({
    multiple: false,
    title: "Escolher legenda",
    defaultPath: useAppStore.getState().activeFile?.folder,
    filters: [{ name: "Legendas", extensions: SUBTITLE_EXTENSIONS }],
  }).catch(reportError);
  if (file) addSubtitles([file]);
}

// ---------------------------------------------------------------- captura, tela e painéis

export async function captureFrame() {
  const { path, timePos } = get();
  if (!path) return;
  const stem = baseName(path).replace(/\.[^.]+$/, "");
  const stamp = formatTime(timePos, true).replace(/:/g, "-");
  try {
    const saved = await invoke<string>("video_screenshot", { fileName: `${stem} ${stamp}` });
    showOsd("Quadro salvo em Imagens\\MegaView", {
      label: "Editar no 2D",
      run: () => void useAppStore.getState().openFilePath(saved, { returnTo: path }),
    });
  } catch (err) {
    reportError(err);
  }
}

export const toggleFullscreen = () =>
  setAppFullscreen(!useAppStore.getState().fullscreen).catch(reportError);

export const togglePanel = (panel: Exclude<Panel, null>) =>
  set((s) => ({ panel: s.panel === panel ? null : panel }));

/** Esc: fecha o painel aberto; sem painel, sai da tela cheia. */
export function escape() {
  if (get().panel) set({ panel: null });
  else void setAppFullscreen(false).catch(reportError);
}
