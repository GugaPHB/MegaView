import React from "react";
import { Box, Clock, FolderOpen, Image as ImageIcon } from "lucide-react";
import { openFileWithDialog } from "../lib/protocol";
import { useAppStore } from "../store/useAppStore";

export const WelcomeScreen: React.FC = () => {
  const recentFiles = useAppStore((s) => s.recentFiles);
  const openFilePath = useAppStore((s) => s.openFilePath);
  const setError = useAppStore((s) => s.setError);

  const handleOpen = async () => {
    await openFileWithDialog(openFilePath, setError);
  };

  return (
    <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#121418] overflow-y-auto">
      <div className="w-full max-w-2xl space-y-6">
        {/* Drop Hero Card */}
        <div className="rounded-2xl border-2 border-dashed border-[#2A2F3A] bg-[#171A21]/70 p-10 flex flex-col items-center text-center gap-4 shadow-2xl">
          <img
            src="/icon.png"
            alt="MegaView"
            className="w-16 h-16 rounded-2xl border border-[#2F3748] shadow-lg"
          />
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">MegaView</h1>
            <p className="mt-1 text-sm text-gray-400">
              Arraste qualquer textura 2D ou modelo 3D para cá, ou escolha um arquivo do computador.
            </p>
          </div>

          <button
            onClick={() => void handleOpen()}
            className="mt-1 flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold shadow-lg transition cursor-pointer"
          >
            <FolderOpen className="w-4 h-4" />
            Abrir Arquivo (2D / 3D)
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full pt-4 text-left">
            <div className="p-3.5 rounded-xl bg-[#121418] border border-[#262B36]">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300 mb-1.5">
                <ImageIcon className="w-4 h-4" />
                Modo 2D · Texturas &amp; Edição
              </div>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Canais RGBA separados (Unpremultiplied), Unreal ORM / Unity Mask, Tile 2×2, Pixel Grid, Recorte e Pintura rápida.
              </p>
              <div className="mt-2 text-[10px] font-mono text-gray-500">
                PNG · JPG · WebP · TGA · DDS · PSD · EXR · HDR · TIFF · KTX2
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-[#121418] border border-[#262B36]">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#38BDF8] mb-1.5">
                <Box className="w-4 h-4" />
                Modo 3D · PBR, ORM &amp; UV Split
              </div>
              <p className="text-[11px] text-gray-400 leading-relaxed">
                Full Shader PBR, auto-detecção ORM/ARM/RMA, Iluminação Studio + Sol, Clay, Wireframe, X-Ray Fresnel e Split View 3D | UV.
              </p>
              <div className="mt-2 text-[10px] font-mono text-gray-500">
                FBX · GLB · glTF · OBJ · STL · PLY · DAE · 3DS · USDZ
              </div>
            </div>
          </div>
        </div>

        {/* Recent Files */}
        {recentFiles.length > 0 && (
          <div className="rounded-xl bg-[#171A21] border border-[#2A2F3A] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-gray-400 mb-3">
              <Clock className="w-3.5 h-3.5" />
              ARQUIVOS RECENTES
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {recentFiles.map((item) => (
                <button
                  key={item.path}
                  onClick={() => void openFilePath(item.path)}
                  className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[#121418] hover:bg-[#1E232D] border border-[#262B36] text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {item.kind === "2d" ? (
                      <ImageIcon className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <Box className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-gray-200 truncate">{item.name}</div>
                      <div className="text-[10px] text-gray-500 truncate">{item.path}</div>
                    </div>
                  </div>
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-[#1E222B] text-gray-400 shrink-0">
                    {item.ext}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
