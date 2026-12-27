import React, { useRef, useState } from "react";
import { formatTime } from "./format";
import { endScrub, scrubTo } from "./player";
import { useVideoStore } from "./videoStore";

export const SeekBar: React.FC = () => {
  const timePos = useVideoStore((s) => s.timePos);
  const duration = useVideoStore((s) => s.duration);
  const chapters = useVideoStore((s) => s.chapters);
  const loopA = useVideoStore((s) => s.loopA);
  const loopB = useVideoStore((s) => s.loopB);

  const track = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const drag = useVideoStore((s) => s.scrub);

  const timeAt = (clientX: number) => {
    const rc = track.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (clientX - rc.left) / rc.width)) * duration;
  };
  const pct = (t: number) => `${duration ? Math.min(100, (t / duration) * 100) : 0}%`;

  const shown = drag ?? timePos;
  const tip = drag ?? hover;
  const chapter = tip === null ? undefined : chapters.filter((c) => c.time <= tip).pop()?.title;

  return (
    <div
      ref={track}
      data-testid="video-seekbar"
      className="group relative h-4 flex items-center cursor-pointer touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0 || !duration) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        scrubTo(timeAt(e.clientX));
      }}
      onPointerMove={(e) => {
        const t = timeAt(e.clientX);
        setHover(t);
        if (drag !== null) scrubTo(t);
      }}
      onPointerUp={(e) => {
        if (drag !== null) endScrub(timeAt(e.clientX));
      }}
      onPointerCancel={() => endScrub(null)}
      onPointerLeave={() => setHover(null)}
    >
      <div className="relative w-full h-1 group-hover:h-1.5 transition-[height] rounded-full bg-white/25">
        <div
          className="absolute inset-y-0 left-0 rounded-full bg-[#38BDF8]"
          style={{ width: pct(shown) }}
        />
        {loopA !== null && (
          <div
            data-testid="video-ab-range"
            className="absolute inset-y-0 bg-amber-300/70"
            style={{ left: pct(loopA), width: loopB === null ? "3px" : pct(loopB - loopA) }}
          />
        )}
        {chapters
          .filter((c) => c.time > 0)
          .map((c) => (
            <div
              key={c.time}
              className="absolute inset-y-0 w-0.5 bg-[#121418]"
              style={{ left: pct(c.time) }}
            />
          ))}
        <div
          className="absolute top-1/2 w-3 h-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white opacity-0 group-hover:opacity-100"
          style={{ left: pct(shown) }}
        />
      </div>
      {tip !== null && duration > 0 && (
        <div
          className="absolute bottom-5 -translate-x-1/2 px-2 py-0.5 rounded-md bg-[#121418] text-[11px] text-white whitespace-nowrap tabular-nums pointer-events-none"
          style={{ left: `clamp(28px, ${pct(tip)}, calc(100% - 28px))` }}
        >
          {formatTime(tip, duration >= 3600)}
          {chapter && <span className="text-gray-300"> · {chapter}</span>}
        </div>
      )}
    </div>
  );
};
