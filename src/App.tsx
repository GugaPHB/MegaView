import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertCircle, Loader2, X } from "lucide-react";
import { getLaunchFile, isTauriRuntime, openFileWithDialog } from "./lib/protocol";
import { isCloseGuardBypassed } from "./lib/windowClose";
import { useAppStore } from "./store/useAppStore";
import { TopBar } from "./components/TopBar";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { View2D } from "./components/View2D/View2D";
import { View3D } from "./components/View3D/View3D";
import { SettingsModal } from "./components/SettingsModal";
import { UnsavedChangesModal } from "./components/UnsavedChangesModal";

export function App() {
  const viewMode = useAppStore((s) => s.viewMode);
  const loading = useAppStore((s) => s.loading);
  const error = useAppStore((s) => s.error);
  const openFilePath = useAppStore((s) => s.openFilePath);
  const navigateSibling = useAppStore((s) => s.navigateSibling);
  const setError = useAppStore((s) => s.setError);

  const [draggingOver, setDraggingOver] = useState(false);

  // Boot: read CLI launch file, listen to single-instance events & Tauri native drag-drop
  useEffect(() => {
    if (!isTauriRuntime()) return;

    void getLaunchFile().then((file) => {
      if (file) void openFilePath(file);
    });

    const unlistenOpen = listen<string>("megaview://open-file", (ev) => {
      if (ev.payload) void openFilePath(ev.payload);
    });

    const unlistenDrop = getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "over") {
        setDraggingOver(true);
      } else if (event.payload.type === "leave") {
        setDraggingOver(false);
      } else if (event.payload.type === "drop") {
        setDraggingOver(false);
        const first = event.payload.paths?.[0];
        if (first) void openFilePath(first);
      }
    });

    let disposed = false;
    let unlistenCloseFn: (() => void) | null = null;
    void getCurrentWindow()
      .onCloseRequested((event) => {
        if (isCloseGuardBypassed()) return;
        const state = useAppStore.getState();
        if (state.viewMode === "2d" && state.isDirty2D) {
          event.preventDefault();
          if (!state.pendingUnsavedAction) {
            state.setPendingUnsavedAction({ kind: "close" });
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlistenCloseFn = fn;
      });

    return () => {
      disposed = true;
      unlistenCloseFn?.();
      void unlistenOpen.then((fn) => fn());
      void unlistenDrop.then((fn) => fn());
    };
  }, [openFilePath]);

  // Global shortcuts: Ctrl+O open dialog + ArrowLeft / ArrowRight folder navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useAppStore.getState().pendingUnsavedAction !== null) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void openFileWithDialog(openFilePath, setError);
        return;
      }
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === "ArrowLeft") {
        void navigateSibling(-1);
      } else if (e.key === "ArrowRight") {
        void navigateSibling(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigateSibling, openFilePath, setError]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#121418] text-[#E5E7EB] overflow-hidden relative">
      <TopBar />

      {viewMode === "welcome" && <WelcomeScreen />}
      {viewMode === "2d" && <View2D />}
      {viewMode === "3d" && <View3D />}

      <SettingsModal />
      <UnsavedChangesModal />

      {/* Drag & Drop Global Overlay */}
      {draggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 bg-[#0B0E14]/80 border-2 border-dashed border-[#38BDF8] flex items-center justify-center backdrop-blur-xs">
          <div className="px-6 py-4 rounded-2xl bg-[#1A1D24] border border-[#38BDF8]/50 text-sm font-semibold text-white shadow-2xl">
            Solte o arquivo 2D ou 3D para abrir no MegaView
          </div>
        </div>
      )}

      {/* Loading Indicator */}
      {loading && (
        <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] text-xs text-gray-200 shadow-xl">
          <Loader2 className="w-4 h-4 animate-spin text-[#38BDF8]" />
          Carregando arquivo...
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="fixed bottom-10 right-4 z-50 max-w-md flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-red-950/95 border border-red-500/40 text-xs text-red-100 shadow-2xl">
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span className="flex-1 break-words">{error}</span>
          <button
            onClick={() => setError(null)}
            className="text-red-300 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export default App;
