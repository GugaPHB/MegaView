import React, { useEffect, useRef, useState } from "react";
import { useAppStore } from "../../store/useAppStore";
import { ControlBar } from "./ControlBar";
import { OsdPill } from "./OsdPill";
import * as player from "./player";
import { handleKey } from "./shortcuts";
import { useVideoStore } from "./videoStore";

const HIDE_AFTER_MS = 2000;
const DOUBLE_CLICK_MS = 230;
const SAVE_POSITION_MS = 5000;
const WHEEL_NOTCH = 100;

/** Mostra os controles ao mexer o mouse e os esconde após 2 s, salvo com painel aberto ou mouse neles. */
function useAutoHide(pinned: boolean) {
  const [visible, setVisible] = useState(true);
  const timer = useRef(0);
  const last = useRef({ x: -1, y: -1 });

  const poke = () => {
    setVisible(true);
    window.clearTimeout(timer.current);
    if (!pinned) timer.current = window.setTimeout(() => setVisible(false), HIDE_AFTER_MS);
  };
  useEffect(() => {
    poke();
    return () => window.clearTimeout(timer.current);
  }, [pinned]);

  const onMouseMove = (e: React.MouseEvent) => {
    // O navegador repete mousemove parado quando o cursor muda; só conta movimento real.
    if (e.screenX === last.current.x && e.screenY === last.current.y) return;
    last.current = { x: e.screenX, y: e.screenY };
    poke();
  };
  return { visible: visible || pinned, onMouseMove };
}

export const VideoView: React.FC = () => {
  const activeFile = useAppStore((s) => s.activeFile);
  const fullscreen = useAppStore((s) => s.fullscreen);
  const panel = useVideoStore((s) => s.panel);
  const width = useVideoStore((s) => s.width);
  const height = useVideoStore((s) => s.height);
  const fps = useVideoStore((s) => s.fps);
  const failed = useVideoStore((s) => s.failed);

  const [overControls, setOverControls] = useState(false);
  const { visible, onMouseMove } = useAutoHide(overControls || panel !== null);
  const clickTimer = useRef(0);
  const wheel = useRef(0);
  const root = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);

  // A interface fica transparente só enquanto este modo está montado.
  useEffect(() => {
    document.documentElement.classList.add("mv-see-through");
    const unsubscribe = player.subscribe();
    const saver = window.setInterval(player.rememberPosition, SAVE_POSITION_MS);
    window.addEventListener("beforeunload", player.rememberPosition);
    return () => {
      document.documentElement.classList.remove("mv-see-through");
      unsubscribe();
      window.clearInterval(saver);
      window.removeEventListener("beforeunload", player.rememberPosition);
      window.clearTimeout(clickTimer.current);
      void player.closeVideo();
    };
  }, []);

  const path = activeFile?.kind === "video" ? activeFile.path : null;
  useEffect(() => {
    if (!path) return;
    void player.openVideo(path);
    return player.rememberPosition;
    // activeFile (e não só o caminho): reabrir o mesmo arquivo recomeça o carregamento
  }, [activeFile, path]);

  // A área nativa começa onde esta tela começa, em pixels físicos (inclui o tamanho de texto do Windows).
  useEffect(() => {
    const sync = () =>
      void player.setTopInset((root.current?.getBoundingClientRect().top ?? 0) * devicePixelRatio);
    sync();
    window.addEventListener("resize", sync);
    return () => window.removeEventListener("resize", sync);
  }, [fullscreen]);

  useEffect(() => {
    const total = root.current?.clientHeight ?? 0;
    const bar = visible && total ? (controls.current?.offsetHeight ?? 0) : 0;
    player.setCoveredArea(bar ? (bar / total) * 100 : 0);
  }, [visible, fullscreen]);

  useEffect(() => {
    if (!width) return;
    const rate = fps ? ` · ${Number(fps.toFixed(2)).toString().replace(".", ",")} fps` : "";
    useAppStore.setState({ statusLabel: `${width}×${height}${rate}` });
  }, [width, height, fps]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useAppStore.getState().settingsOpen) return;
      if (handleKey(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // Rolagem suave manda muitos eventos pequenos: soma até completar um "dente" de roda comum.
  const onWheel = (e: React.WheelEvent) => {
    if (Math.sign(e.deltaY) !== Math.sign(wheel.current)) wheel.current = 0;
    wheel.current += e.deltaY;
    const notches = Math.trunc(wheel.current / WHEEL_NOTCH);
    if (notches === 0) return;
    wheel.current -= notches * WHEEL_NOTCH;
    player.volumeBy(-5 * notches);
  };

  // Um clique pausa, dois abrem a tela cheia: espera o segundo antes de decidir.
  const onSurfaceClick = () => {
    window.clearTimeout(clickTimer.current);
    if (panel) {
      useVideoStore.setState({ panel: null });
      return;
    }
    clickTimer.current = window.setTimeout(() => void player.togglePlay(), DOUBLE_CLICK_MS);
  };
  const onSurfaceDoubleClick = () => {
    window.clearTimeout(clickTimer.current);
    void player.toggleFullscreen();
  };

  return (
    <div
      ref={root}
      data-testid="video-view"
      className={`relative flex-1 min-h-0 overflow-hidden ${visible ? "" : "cursor-none"}`}
      onMouseMove={onMouseMove}
    >
      <div
        data-testid="video-surface"
        className="absolute inset-0"
        onClick={onSurfaceClick}
        onDoubleClick={onSurfaceDoubleClick}
        onWheel={onWheel}
      />
      <OsdPill />
      <div
        ref={controls}
        data-testid="video-controls"
        data-visible={visible && !failed}
        className={`absolute inset-x-0 bottom-0 px-3 pb-3 transition-opacity duration-200 ${
          visible && !failed ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        <div
          onMouseEnter={() => setOverControls(true)}
          onMouseLeave={() => setOverControls(false)}
          // Sem foco nos botões: senão o Espaço aciona o último clicado em vez de pausar.
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
          }}
        >
          <ControlBar />
        </div>
      </div>
    </div>
  );
};
