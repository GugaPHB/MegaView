import React from "react";
import {
  AudioLines,
  Camera,
  Captions,
  CircleQuestionMark,
  FastForward,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  Rewind,
  RotateCcw,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useAppStore } from "../../store/useAppStore";
import { formatSpeed, formatTime } from "./format";
import { AudioPanel, HelpPanel, SpeedPanel, SubtitlesPanel } from "./panels";
import * as player from "./player";
import { SeekBar } from "./SeekBar";
import { MAX_VOLUME, useVideoStore } from "./videoStore";

const PANELS = { subs: SubtitlesPanel, audio: AudioPanel, speed: SpeedPanel, help: HelpPanel };

const BarButton: React.FC<{
  id: string;
  title: string;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ id, title, active, onClick, children }) => (
  <button
    data-testid={`video-btn-${id}`}
    title={title}
    aria-label={title}
    aria-pressed={active}
    onClick={onClick}
    className={`h-8 min-w-8 px-1.5 flex items-center justify-center rounded-lg cursor-pointer hover:bg-white/15 ${
      active ? "text-[#38BDF8]" : "text-gray-100"
    }`}
  >
    {children}
  </button>
);

/** O traço marca 100%; dali em diante o som é reforçado e o controle fica âmbar. */
const VolumeSlider: React.FC = () => {
  const volume = useVideoStore((s) => (s.muted ? 0 : s.volume));
  const boosted = volume > 100;
  return (
    <div className="relative w-28 h-8 flex items-center">
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-0.5 h-2.5 rounded bg-gray-400" />
      <input
        type="range"
        data-testid="video-volume"
        min={0}
        max={MAX_VOLUME}
        value={volume}
        onChange={(e) => player.setVolume(Number(e.target.value))}
        onPointerUp={(e) => e.currentTarget.blur()}
        title={`Volume ${volume}%`}
        aria-label="Volume"
        className={`mv-slider relative w-full cursor-pointer ${boosted ? "mv-boost" : ""}`}
        style={{
          background: `linear-gradient(to right, ${boosted ? "#FBBF24" : "#38BDF8"} ${(volume / MAX_VOLUME) * 100}%, rgb(255 255 255 / 0.25) 0)`,
        }}
      />
    </div>
  );
};

const icon = "w-[18px] h-[18px]";

export const ControlBar: React.FC = () => {
  const s = useVideoStore();
  const fullscreen = useAppStore((a) => a.fullscreen);
  const Panel = s.panel && PANELS[s.panel];
  const VolumeIcon = s.muted || s.volume === 0 ? VolumeX : s.volume < 50 ? Volume1 : Volume2;
  const PlayIcon = s.ended ? RotateCcw : s.paused ? Play : Pause;
  const hasSubtitle = s.tracks.some((t) => t.type === "sub" && t.selected);
  const long = s.duration >= 3600;

  return (
    <div className="relative rounded-xl bg-[#121418]/85 px-3 pt-1 pb-1.5">
      {Panel && <Panel />}
      <SeekBar />
      <div className="flex items-center gap-0.5">
        <BarButton
          id="play"
          title={s.ended ? "Rever (Espaço)" : s.paused ? "Tocar (Espaço)" : "Pausar (Espaço)"}
          onClick={() => void player.togglePlay()}
        >
          <PlayIcon className={icon} />
        </BarButton>
        <BarButton id="back" title="Voltar 5 s (←)" onClick={() => player.seekBy(-5)}>
          <Rewind className={icon} />
        </BarButton>
        <BarButton id="forward" title="Avançar 5 s (→)" onClick={() => player.seekBy(5)}>
          <FastForward className={icon} />
        </BarButton>
        <BarButton
          id="mute"
          title={s.muted ? "Ligar o som (M)" : "Silenciar (M)"}
          onClick={player.toggleMute}
        >
          <VolumeIcon className={icon} />
        </BarButton>
        <VolumeSlider />
        <span
          className={`w-10 text-right text-xs tabular-nums ${!s.muted && s.volume > 100 ? "text-amber-300" : "text-gray-300"}`}
        >
          {s.muted ? 0 : s.volume}%
        </span>
        <span data-testid="video-time" className="ml-3 text-xs text-gray-100 tabular-nums">
          {formatTime(s.scrub ?? s.timePos, long)}
          <span className="text-gray-400"> / {formatTime(s.duration, long)}</span>
        </span>

        <div className="flex-1" />

        {s.loopA !== null && (
          <BarButton id="loop" title="Loop A-B (L)" active onClick={player.cycleAbLoop}>
            <Repeat className={icon} />
          </BarButton>
        )}
        <BarButton
          id="speed"
          title="Velocidade ([ e ])"
          active={s.speed !== 1}
          onClick={() => player.togglePanel("speed")}
        >
          <span className="text-xs font-semibold tabular-nums">{formatSpeed(s.speed)}</span>
        </BarButton>
        <BarButton
          id="subs"
          title="Legendas"
          active={hasSubtitle}
          onClick={() => player.togglePanel("subs")}
        >
          <Captions className={icon} />
        </BarButton>
        <BarButton id="audio" title="Faixas de áudio" onClick={() => player.togglePanel("audio")}>
          <AudioLines className={icon} />
        </BarButton>
        <BarButton id="capture" title="Capturar quadro (S)" onClick={() => void player.captureFrame()}>
          <Camera className={icon} />
        </BarButton>
        <BarButton id="help" title="Atalhos (?)" onClick={() => player.togglePanel("help")}>
          <CircleQuestionMark className={icon} />
        </BarButton>
        <BarButton
          id="fullscreen"
          title={fullscreen ? "Sair da tela cheia (Esc)" : "Tela cheia (F)"}
          onClick={() => void player.toggleFullscreen()}
        >
          {fullscreen ? <Minimize className={icon} /> : <Maximize className={icon} />}
        </BarButton>
      </div>
    </div>
  );
};
