import React from "react";
import { Check, FolderOpen, Minus, Plus, RotateCcw } from "lucide-react";
import { formatDelay, formatSpeed } from "./format";
import * as player from "./player";
import { SHORTCUTS } from "./shortcuts";
import { useVideoStore, type Track } from "./videoStore";

const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

const LANGUAGES = new Intl.DisplayNames(["pt-BR"], { type: "language" });
function languageName(code: string): string {
  try {
    return LANGUAGES.of(code) ?? code;
  } catch {
    return code;
  }
}

function trackLabel(track: Track, index: number): string {
  const name = track.title || (track.lang && languageName(track.lang)) || `Faixa ${index + 1}`;
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const CODEC_LABELS: Record<string, string> = { subrip: "SRT", webvtt: "VTT", hdmv_pgs_subtitle: "PGS" };

function trackDetail(track: Track): string {
  const channels = track["demux-channel-count"];
  return [
    track.external ? "externa" : track.title && track.lang ? languageName(track.lang) : null,
    track.codec && (CODEC_LABELS[track.codec] ?? track.codec.toUpperCase()),
    channels ? ({ 1: "mono", 2: "estéreo", 6: "5.1", 8: "7.1" }[channels] ?? `${channels} canais`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const Shell: React.FC<{ id: string; className?: string; children: React.ReactNode }> = ({
  id,
  className = "w-72",
  children,
}) => (
  <div
    data-testid={`video-panel-${id}`}
    className={`absolute right-0 bottom-full mb-2 max-h-[min(60vh,420px)] overflow-y-auto rounded-xl bg-[#171A21]/95 border border-[#2A2F3A] p-2 text-xs text-gray-200 ${className}`}
  >
    {children}
  </div>
);

const Option: React.FC<{
  selected: boolean;
  onClick: () => void;
  detail?: string;
  children: React.ReactNode;
}> = ({ selected, onClick, detail, children }) => (
  <button
    onClick={onClick}
    className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-left cursor-pointer hover:bg-white/10 ${
      selected ? "text-white" : "text-gray-300"
    }`}
  >
    <Check className={`w-3.5 h-3.5 shrink-0 text-[#38BDF8] ${selected ? "" : "invisible"}`} />
    <span className="truncate">{children}</span>
    {detail && <span className="ml-auto pl-2 shrink-0 text-[11px] text-gray-400">{detail}</span>}
  </button>
);

const Stepper: React.FC<{
  label: string;
  value: string;
  onStep: (direction: 1 | -1) => void;
  onReset?: () => void;
  hints?: [string, string];
}> = ({ label, value, onStep, onReset, hints = [`Diminuir: ${label}`, `Aumentar: ${label}`] }) => {
  const button = "p-1.5 rounded-md hover:bg-white/10 text-gray-300 hover:text-white cursor-pointer";
  return (
    <div className="flex items-center gap-1 px-2 py-0.5">
      <span className="mr-auto text-gray-300">{label}</span>
      {onReset && (
        <button className={button} onClick={onReset} title={`Restaurar: ${label}`}>
          <RotateCcw className="w-3 h-3" />
        </button>
      )}
      <button className={button} onClick={() => onStep(-1)} title={hints[0]}>
        <Minus className="w-3.5 h-3.5" />
      </button>
      <span className="w-16 text-center text-white tabular-nums">{value}</span>
      <button className={button} onClick={() => onStep(1)} title={hints[1]}>
        <Plus className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};

const Divider = () => <div className="my-1.5 h-px bg-[#2A2F3A]" />;

const TrackList: React.FC<{ type: "audio" | "sub"; emptyLabel: string; offLabel?: string }> = ({
  type,
  emptyLabel,
  offLabel,
}) => {
  const tracks = useVideoStore((s) => s.tracks).filter((t) => t.type === type);
  if (tracks.length === 0) return <p className="px-2 py-1.5 text-gray-400">{emptyLabel}</p>;
  return (
    <>
      {offLabel && (
        <Option
          selected={!tracks.some((t) => t.selected)}
          onClick={() => void player.selectTrack(type, null)}
        >
          {offLabel}
        </Option>
      )}
      {tracks.map((t, i) => (
        <Option
          key={t.id}
          selected={Boolean(t.selected)}
          detail={trackDetail(t)}
          onClick={() => void player.selectTrack(type, t.id)}
        >
          {trackLabel(t, i)}
        </Option>
      ))}
    </>
  );
};

export const SubtitlesPanel: React.FC = () => {
  const { subDelay, subScale, subPos } = useVideoStore();
  return (
    <Shell id="subs">
      <TrackList type="sub" offLabel="Desligada" emptyLabel="Este vídeo não tem legenda." />
      <button
        onClick={() => void player.pickSubtitle()}
        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[#7DD3FC] hover:bg-white/10 cursor-pointer"
      >
        <FolderOpen className="w-3.5 h-3.5 shrink-0" />
        Abrir legenda… <span className="ml-auto text-[11px] text-gray-400">ou arraste para o vídeo</span>
      </button>
      <Divider />
      <Stepper
        label={subDelay < 0 ? "Atraso · antes" : subDelay > 0 ? "Atraso · depois" : "Atraso"}
        hints={["Mostrar a legenda antes (G)", "Mostrar a legenda depois (H)"]}
        value={formatDelay(subDelay)}
        onStep={(d) => player.subDelayBy(d * 0.05)}
        onReset={subDelay !== 0 ? () => player.setSubDelay(0) : undefined}
      />
      <Stepper
        label="Tamanho"
        value={`${Math.round(subScale * 100)}%`}
        onStep={(d) => player.setSubScale(subScale + d * 0.1)}
        onReset={subScale !== 1 ? () => player.setSubScale(1) : undefined}
      />
      <Stepper
        label="Subir do rodapé"
        value={`${100 - subPos}%`}
        onStep={(d) => player.setSubPos(subPos - d * 5)}
        onReset={subPos !== 100 ? () => player.setSubPos(100) : undefined}
      />
    </Shell>
  );
};

export const AudioPanel: React.FC = () => (
  <Shell id="audio">
    <TrackList type="audio" emptyLabel="Este vídeo não tem áudio." />
  </Shell>
);

export const SpeedPanel: React.FC = () => {
  const speed = useVideoStore((s) => s.speed);
  return (
    <Shell id="speed" className="w-32">
      {SPEEDS.map((v) => (
        <Option key={v} selected={Math.abs(speed - v) < 0.001} onClick={() => player.setSpeed(v)}>
          {formatSpeed(v)}
        </Option>
      ))}
    </Shell>
  );
};

export const HelpPanel: React.FC = () => (
  <Shell id="help" className="w-[340px]">
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-1.5 py-1">
      {SHORTCUTS.map((s) => (
        <React.Fragment key={s.keys}>
          <dt className="font-semibold text-white whitespace-nowrap">{s.keys}</dt>
          <dd className="text-gray-300">{s.description}</dd>
        </React.Fragment>
      ))}
    </dl>
  </Shell>
);
