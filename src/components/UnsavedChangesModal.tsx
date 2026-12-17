import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Save, SaveAll, Trash2, X } from "lucide-react";
import { forceCloseAppWindow } from "../lib/windowClose";
import { useAppStore, type PendingUnsavedAction } from "../store/useAppStore";

export const UnsavedChangesModal: React.FC = () => {
  const pendingAction = useAppStore((s) => s.pendingUnsavedAction);
  const setPendingAction = useAppStore((s) => s.setPendingUnsavedAction);
  const saveHandler2D = useAppStore((s) => s.saveHandler2D);
  const canOverwrite2D = useAppStore((s) => s.canOverwrite2D);
  const activeFile = useAppStore((s) => s.activeFile);
  const embedded2DTexture = useAppStore((s) => s.embedded2DTexture);
  const imageInfo2D = useAppStore((s) => s.imageInfo2D);
  const openFilePath = useAppStore((s) => s.openFilePath);

  const [busy, setBusy] = useState<"save" | "copy" | "discard" | null>(null);

  const handleCancel = useCallback(() => {
    if (busy) return;
    setPendingAction(null);
  }, [busy, setPendingAction]);

  useEffect(() => {
    if (!pendingAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [pendingAction, handleCancel]);

  if (!pendingAction) return null;

  const isCloseAction = pendingAction.kind === "close";
  const fileName = embedded2DTexture?.sourceName || activeFile?.name || "Imagem atual";

  const proceedAfterResolve = async (action: PendingUnsavedAction) => {
    if (action.kind === "close") {
      await forceCloseAppWindow();
      return;
    }
    setPendingAction(null);
    await openFilePath(action.path, {
      keepReturnTo3D: action.keepReturnTo3D,
      force: true,
    });
  };

  const handleSaveCurrent = async () => {
    if (busy || !saveHandler2D) return;
    setBusy("save");
    try {
      const ok = await saveHandler2D(false);
      if (ok) {
        await proceedAfterResolve(pendingAction);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSaveCopy = async () => {
    if (busy || !saveHandler2D) return;
    setBusy("copy");
    try {
      const ok = await saveHandler2D(true);
      if (ok) {
        await proceedAfterResolve(pendingAction);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleDiscard = async () => {
    if (busy) return;
    setBusy("discard");
    try {
      await proceedAfterResolve(pendingAction);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div
        data-testid="unsaved-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="unsaved-modal-title"
        className="w-full max-w-md rounded-2xl bg-[#1A1D24] border border-[#2A2F3A] shadow-2xl overflow-hidden"
      >
        <div className="h-1 bg-gradient-to-r from-amber-500/80 via-[#38BDF8]/80 to-[#3B82F6]/80" />

        <div className="px-5 py-4 border-b border-[#2A2F3A] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/35 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
            </div>
            <h2 id="unsaved-modal-title" className="text-sm font-semibold text-white truncate">
              Alterações não salvas
            </h2>
          </div>

          <button
            type="button"
            disabled={busy !== null}
            onClick={handleCancel}
            title="Cancelar"
            className="text-gray-400 hover:text-white disabled:opacity-40 cursor-pointer p-1 rounded-lg hover:bg-white/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <p className="text-gray-300 leading-relaxed">
            {isCloseAction
              ? "Você fez alterações nesta imagem que ainda não foram salvas. Deseja salvar a imagem atual ou salvar uma cópia antes de fechar?"
              : "Você fez alterações nesta imagem que ainda não foram salvas. Deseja salvar a imagem atual ou salvar uma cópia antes de abrir outro arquivo?"}
          </p>

          <div className="bg-[#121418] border border-[#262B36] rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
              <span className="text-gray-100 font-medium truncate">{fileName}</span>
            </div>
            {imageInfo2D && (
              <span className="px-2 py-0.5 rounded-md bg-[#1A1D24] border border-[#2A2F3A] text-[10px] font-mono text-gray-400 shrink-0">
                {imageInfo2D.width}×{imageInfo2D.height}
              </span>
            )}
          </div>

          {!canOverwrite2D && (
            <p className="text-[11px] text-amber-300/85 bg-amber-500/10 border border-amber-500/25 rounded-lg px-3 py-2">
              Este formato não permite sobrescrita direta. Salve uma cópia em PNG, TGA, WebP, JPG ou BMP.
            </p>
          )}

          <div className="space-y-2 pt-0.5">
            {canOverwrite2D && (
              <button
                type="button"
                data-testid="unsaved-save"
                disabled={busy !== null}
                onClick={() => void handleSaveCurrent()}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-50 text-white flex items-center justify-between gap-3 transition cursor-pointer shadow-sm"
              >
                <span className="flex items-center gap-2.5 text-left">
                  {busy === "save" ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Save className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    <span className="block font-semibold text-xs">Salvar imagem atual</span>
                    <span className="block text-[10px] text-blue-100/85">
                      Sobrescrever o arquivo original
                    </span>
                  </span>
                </span>
              </button>
            )}

            <button
              type="button"
              data-testid="unsaved-save-copy"
              disabled={busy !== null}
              onClick={() => void handleSaveCopy()}
              className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 transition cursor-pointer disabled:opacity-50 ${
                canOverwrite2D
                  ? "bg-[#1E2533] hover:bg-[#263042] border border-[#38BDF8]/40 text-[#E0F2FE]"
                  : "bg-[#3B82F6] hover:bg-[#2563EB] text-white shadow-sm"
              }`}
            >
              <span className="flex items-center gap-2.5 text-left">
                {busy === "copy" ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <SaveAll className="w-4 h-4 shrink-0" />
                )}
                <span>
                  <span className="block font-semibold text-xs">Salvar uma cópia...</span>
                  <span
                    className={`block text-[10px] ${
                      canOverwrite2D ? "text-sky-200/75" : "text-blue-100/85"
                    }`}
                  >
                    {canOverwrite2D
                      ? "Salvar com novo nome sem alterar o original"
                      : "Escolher local e salvar como PNG, TGA, WebP, JPG ou BMP"}
                  </span>
                </span>
              </span>
            </button>
          </div>
        </div>

        <div className="border-t border-[#2A2F3A] bg-[#14171D] px-5 py-3 flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            data-testid="unsaved-discard"
            disabled={busy !== null}
            onClick={() => void handleDiscard()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-red-300 hover:text-red-200 hover:bg-red-950/60 border border-transparent hover:border-red-500/35 disabled:opacity-50 transition cursor-pointer font-medium"
          >
            {busy === "discard" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            {isCloseAction ? "Descartar e fechar" : "Descartar e continuar"}
          </button>

          <button
            type="button"
            data-testid="unsaved-cancel"
            disabled={busy !== null}
            onClick={handleCancel}
            className="px-3.5 py-1.5 rounded-lg bg-[#222734] hover:bg-[#2B3242] border border-[#2F3543] text-gray-200 disabled:opacity-50 transition cursor-pointer font-medium"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
};
