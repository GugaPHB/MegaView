import React, { useEffect, useState } from "react";
import { CheckCircle2, ExternalLink, Keyboard, ShieldCheck, Trash2, X } from "lucide-react";
import {
  getShellIntegration,
  isTauriRuntime,
  openWindowsDefaultApps,
  registerFileAssociations,
  unregisterFileAssociations,
} from "../lib/protocol";
import { ALL_EXTENSIONS, VIEWERS } from "../lib/viewerRegistry";
import { useAppStore } from "../store/useAppStore";
import type { ShellStatus } from "../types/megaview";

export const SettingsModal: React.FC = () => {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const setSettingsOpen = useAppStore((s) => s.setSettingsOpen);

  const [status, setStatus] = useState<ShellStatus | null>(null);
  const [selectedExts, setSelectedExts] = useState<string[]>(ALL_EXTENSIONS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!settingsOpen || !isTauriRuntime()) return;
    getShellIntegration()
      .then((s) => {
        setStatus(s);
        if (s.registeredExtensions.length > 0) {
          setSelectedExts(s.registeredExtensions);
        }
      })
      .catch(() => {});
  }, [settingsOpen]);

  if (!settingsOpen) return null;

  const toggleExt = (ext: string) => {
    setSelectedExts((prev) =>
      prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext]
    );
  };

  const toggleGroup = (group: string[]) =>
    setSelectedExts((prev) => {
      const others = prev.filter((e) => !group.includes(e));
      return group.every((e) => prev.includes(e)) ? others : [...others, ...group];
    });
  const hasRegistered = (group: string[]) =>
    group.some((e) => status?.registeredExtensions.includes(e));

  const handleRegister = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await registerFileAssociations(selectedExts);
      setStatus(next);
      setMsg("Associações registradas no Windows (HKCU) com sucesso!");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUnregister = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const next = await unregisterFileAssociations();
      setStatus(next);
      setMsg("Registros do MegaView removidos do Windows.");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
      <div className="w-full max-w-xl max-h-[85vh] flex flex-col rounded-2xl bg-[#1A1D24] border border-[#2A2F3A] shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#2A2F3A] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Configurações &amp; Atalhos</h2>
          <button
            onClick={() => setSettingsOpen(false)}
            className="text-gray-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5 text-xs">
          {/* Windows Shell Integration */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-semibold text-gray-200">
                <ShieldCheck className="w-4 h-4 text-[#38BDF8]" />
                Integração com Windows ("Abrir com" · HKCU sem Admin)
              </div>
              {status?.registered && (
                <span className="flex items-center gap-1 text-[11px] text-emerald-400">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Registrado
                </span>
              )}
            </div>

            <div className="space-y-2 rounded-xl bg-[#121418] border border-[#262B36] p-3">
              {VIEWERS.map((viewer) => (
                <div key={viewer.kind} className="space-y-2 not-first:pt-2">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-medium text-gray-400">{viewer.label}</span>
                    {status?.registered && !hasRegistered(viewer.extensions) && (
                      <span className="text-amber-300">ainda não registrados no Windows</span>
                    )}
                    <button
                      onClick={() => toggleGroup(viewer.extensions)}
                      className="ml-auto text-[#7DD3FC] hover:text-white cursor-pointer"
                    >
                      {viewer.extensions.every((e) => selectedExts.includes(e))
                        ? "Desmarcar todos"
                        : "Marcar todos"}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {viewer.extensions.map((ext) => (
                      <button
                        key={ext}
                        onClick={() => toggleExt(ext)}
                        className={`px-2 py-0.5 rounded text-[11px] font-mono uppercase border cursor-pointer ${
                          selectedExts.includes(ext)
                            ? viewer.accent.chip
                            : "bg-[#1A1D24] border-[#2A2F3A] text-gray-500"
                        }`}
                      >
                        .{ext}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={busy || !status?.supported}
                onClick={() => void handleRegister()}
                className="px-3.5 py-2 rounded-lg bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white font-medium cursor-pointer"
              >
                Registrar no Windows
              </button>
              <button
                disabled={!status?.supported}
                onClick={() => void openWindowsDefaultApps()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#222631] hover:bg-[#2B3140] border border-[#2F3543] text-gray-200 cursor-pointer"
                title="Abrir Configurações -> Aplicativos Padrão do Windows para definir o MegaView como padrão"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#38BDF8]" />
                Abrir Aplicativos Padrão do Windows
              </button>
              {status?.registered && (
                <button
                  disabled={busy}
                  onClick={() => void handleUnregister()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#252A35] hover:bg-red-900/50 text-gray-300 hover:text-red-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remover Registros
                </button>
              )}
            </div>

            {msg && <p className="text-[11px] text-emerald-300">{msg}</p>}
          </section>

          {/* Shortcuts Reference */}
          <section className="space-y-2.5 pt-2 border-t border-[#2A2F3A]">
            <div className="flex items-center gap-2 font-semibold text-gray-200">
              <Keyboard className="w-4 h-4 text-amber-400" />
              Atalhos de Teclado
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-[11px] text-gray-300">
              <div className="flex justify-between">
                <span>2D/3D: Arquivo Anterior / Próximo</span>
                <kbd className="font-mono text-gray-400">← / →</kbd>
              </div>
              <div className="flex justify-between">
                <span>2D/3D: Enquadrar / Ajustar (Fit)</span>
                <kbd className="font-mono text-gray-400">F</kbd>
              </div>
              <div className="flex justify-between">
                <span>2D: Ligar/Desligar R / G / B / A</span>
                <kbd className="font-mono text-gray-400">R / G / B / A</kbd>
              </div>
              <div className="flex justify-between">
                <span>2D: Isolar Canal R/G/B/A · Reset</span>
                <kbd className="font-mono text-gray-400">1–4 · 0</kbd>
              </div>
              <div className="flex justify-between">
                <span>2D: Modo Edição / Salvar</span>
                <kbd className="font-mono text-gray-400">E · Ctrl+S</kbd>
              </div>
              <div className="flex justify-between">
                <span>3D: Full PBR / Unlit / Clay</span>
                <kbd className="font-mono text-gray-400">1 / 2 / 3</kbd>
              </div>
              <div className="flex justify-between">
                <span>3D: Wireframe / X-Ray</span>
                <kbd className="font-mono text-gray-400">W / X</kbd>
              </div>
              <div className="flex justify-between">
                <span>3D: Split View (3D | UV)</span>
                <kbd className="font-mono text-gray-400">U</kbd>
              </div>
              <div className="flex justify-between">
                <span>3D: Girar Luz / Sol</span>
                <kbd className="font-mono text-gray-400">Shift + Botão Dir.</kbd>
              </div>
              <div className="flex justify-between">
                <span>3D: Faixa de Canais Rápidos</span>
                <kbd className="font-mono text-gray-400">C</kbd>
              </div>
              {VIEWERS.some((v) => v.kind === "video") && (
                <div className="flex justify-between">
                  <span>Vídeo: Todos os Atalhos do Player</span>
                  <kbd className="font-mono text-gray-400">?</kbd>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
