import { useAppStore } from "../../store/useAppStore";
import * as player from "./player";

interface Binding {
  key: string;
  shift?: boolean;
  ctrl?: boolean;
  run: () => void;
}

interface ShortcutRow {
  keys: string;
  description: string;
  bindings: Binding[];
}

const sibling = (delta: 1 | -1) => () => void useAppStore.getState().navigateSibling(delta);

/** Lista única: gera as teclas que funcionam E o guia rápido, então os dois nunca divergem. */
export const SHORTCUTS: ShortcutRow[] = [
  {
    keys: "Espaço",
    description: "Tocar / pausar",
    bindings: [{ key: " ", run: () => void player.togglePlay() }],
  },
  {
    keys: "← →",
    description: "Voltar / avançar 5 s (Shift 1 s · Ctrl 30 s)",
    bindings: ([[{}, 5], [{ shift: true }, 1], [{ ctrl: true }, 30]] as const).flatMap(
      ([mods, seconds]) => [
        { key: "arrowleft", ...mods, run: () => player.seekBy(-seconds) },
        { key: "arrowright", ...mods, run: () => player.seekBy(seconds) },
      ]
    ),
  },
  {
    keys: ", .",
    description: "Quadro a quadro",
    bindings: [
      { key: ",", run: () => player.stepFrame(-1) },
      { key: ".", run: () => player.stepFrame(1) },
    ],
  },
  {
    keys: "↑ ↓ / scroll",
    description: "Volume (até 200%)",
    bindings: [
      { key: "arrowup", run: () => player.volumeBy(5) },
      { key: "arrowdown", run: () => player.volumeBy(-5) },
    ],
  },
  { keys: "M", description: "Silenciar", bindings: [{ key: "m", run: player.toggleMute }] },
  {
    keys: "G H",
    description: "Legenda antes / depois 50 ms (Shift 500)",
    bindings: [
      { key: "g", run: () => player.subDelayBy(-0.05) },
      { key: "h", run: () => player.subDelayBy(0.05) },
      { key: "g", shift: true, run: () => player.subDelayBy(-0.5) },
      { key: "h", shift: true, run: () => player.subDelayBy(0.5) },
    ],
  },
  {
    keys: "[ ]",
    description: "Velocidade",
    bindings: [
      { key: "[", run: () => player.speedBy(-0.25) },
      { key: "]", run: () => player.speedBy(0.25) },
    ],
  },
  {
    keys: "L",
    description: "Loop A-B (início, fim, desligar)",
    bindings: [{ key: "l", run: player.cycleAbLoop }],
  },
  {
    keys: "S",
    description: "Capturar quadro",
    bindings: [{ key: "s", run: () => void player.captureFrame() }],
  },
  {
    keys: "F / 2 cliques",
    description: "Tela cheia (Esc sai)",
    bindings: [
      { key: "f", run: () => void player.toggleFullscreen() },
      { key: "escape", run: player.escape },
    ],
  },
  {
    keys: "Home",
    description: "Voltar ao início",
    bindings: [{ key: "home", run: () => player.seekTo(0) }],
  },
  {
    keys: "PgUp PgDn",
    description: "Vídeo anterior / próximo",
    bindings: [
      { key: "pageup", run: sibling(-1) },
      { key: "pagedown", run: sibling(1) },
    ],
  },
  {
    keys: "?",
    description: "Mostrar / fechar este guia",
    bindings: [
      { key: "?", run: () => player.togglePanel("help") },
      { key: "f1", run: () => player.togglePanel("help") },
    ],
  },
];

const BINDINGS = SHORTCUTS.flatMap((s) => s.bindings);

/** Devolve true quando a tecla era do player. */
export function handleKey(e: KeyboardEvent): boolean {
  if (e.altKey && !e.ctrlKey) return false;
  const key = e.key.toLowerCase();
  // "?" depende do layout (Shift ou AltGr), então nele os modificadores não contam.
  const match = BINDINGS.find(
    (b) =>
      b.key === key &&
      (key === "?" || (Boolean(b.shift) === e.shiftKey && Boolean(b.ctrl) === (e.ctrlKey || e.metaKey)))
  );
  if (!match) return false;
  match.run();
  return true;
}
