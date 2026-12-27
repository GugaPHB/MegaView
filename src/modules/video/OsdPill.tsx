import React from "react";
import { useVideoStore } from "./videoStore";

export const OsdPill: React.FC = () => {
  const osd = useVideoStore((s) => s.osd);
  if (!osd) return null;
  return (
    <div
      data-testid="video-osd"
      className="absolute top-4 left-4 flex items-center gap-3 px-3 py-1.5 rounded-lg bg-[#121418]/85 text-[13px] font-medium text-white tabular-nums"
    >
      {osd.text}
      {osd.action && (
        <button
          onClick={osd.action.run}
          className="text-[#7DD3FC] hover:text-white cursor-pointer"
        >
          {osd.action.label}
        </button>
      )}
    </div>
  );
};
