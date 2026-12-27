import { lazy, Suspense, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { AlertCircle, Loader2, X } from "lucide-react";
import { openFileWithDialog } from "./lib/openDialog";
import { isTauriRuntime, takeLaunchContext } from "./lib/protocol";
import { viewerFor, viewerForPath } from "./lib/viewerRegistry";
import { isCloseGuardBypassed } from "./lib/windowClose";
import { useAppStore } from "./store/useAppStore";
import type { LaunchBootPayload } from "./types/megaview";
import { TopBar } from "./components/TopBar";
import { WelcomeScreen } from "./components/WelcomeScreen";

const LazySettingsModal = lazy(() =>
  import("./components/SettingsModal").then((m) => ({ default: m.SettingsModal }))
);
const LazyUnsavedChangesModal = lazy(() =>
  import("./components/UnsavedChangesModal").then((m) => ({ default: m.UnsavedChangesModal }))
);

let bootLaunchPromise: Promise<LaunchBootPayload | null> | null = null;
function fetchLaunchContextOnce(): Promise<LaunchBootPayload | null> {
  if (!bootLaunchPromise) {
    bootLaunchPromise = takeLaunchContext();
  }
  return bootLaunchPromise;
}

function FullViewportLoading({ message }: { message: string }) {
  return (
    <div
      data-testid="boot-loading-overlay"
      className="absolute inset-0 z-30 bg-[#121418] flex flex-col items-center justify-center gap-4"
    >
      <div className="relative w-[68px] h-[68px] flex items-center justify-center">
        <div
          className="absolute -inset-2 rounded-full border-2 border-[#38BDF8]/15 border-t-[#38BDF8] animate-spin"
          style={{ animationDuration: "0.85s" }}
        />
        <img
          src="/icon.png"
          alt="MegaView"
          className="w-14 h-14 rounded-[14px] border border-[#2A2F3A] shadow-[0_10px_30px_rgba(0,0,0,0.45)]"
        />
      </div>
      <div className="text-base font-semibold tracking-tight text-gray-100">MegaView</div>
      <div className="text-xs text-gray-400 -mt-2 max-w-md px-4 text-center truncate">
        {message}
      </div>
    </div>
  );
}

export function App() {
  const viewMode = useAppStore((s) => s.viewMode);
  const loading = useAppStore((s) => s.loading);
  const loadingMessage = useAppStore((s) => s.loadingMessage);
  const viewportReady = useAppStore((s) => s.viewportReady);
  const error = useAppStore((s) => s.error);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const fullscreen = useAppStore((s) => s.fullscreen);
  const pendingUnsavedAction = useAppStore((s) => s.pendingUnsavedAction);
  const openFilePath = useAppStore((s) => s.openFilePath);
  const openPreloadedContext = useAppStore((s) => s.openPreloadedContext);
  const finishBootToWelcome = useAppStore((s) => s.finishBootToWelcome);
  const navigateSibling = useAppStore((s) => s.navigateSibling);
  const setError = useAppStore((s) => s.setError);

  const [draggingOver, setDraggingOver] = useState(false);

  // Boot: consume prefetched CLI launch context, listen to single-instance & native drag-drop
  useEffect(() => {
    if (!isTauriRuntime()) return;

    void fetchLaunchContextOnce()
      .then((boot) => {
        if (!boot) {
          finishBootToWelcome();
          return;
        }
        if (boot.context) {
          openPreloadedContext(boot.context);
          return;
        }
        if (boot.error) {
          finishBootToWelcome();
          setError(boot.error);
          return;
        }
        void openFilePath(boot.path);
      })
      .catch((err) => {
        finishBootToWelcome();
        setError(err instanceof Error ? err.message : String(err));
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
        const paths = event.payload.paths ?? [];
        const { viewMode: mode, openFilePath: open } = useAppStore.getState();
        if (viewerFor(mode)?.acceptDrop?.(paths)) return;
        const first = paths.find((p) => viewerForPath(p)) ?? paths[0];
        if (first) void open(first);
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
  }, [finishBootToWelcome, openFilePath, openPreloadedContext, setError]);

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
      if (viewerFor(useAppStore.getState().viewMode)?.ownsArrowKeys) return;
      if (e.key === "ArrowLeft") {
        void navigateSibling(-1);
      } else if (e.key === "ArrowRight") {
        void navigateSibling(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigateSibling, openFilePath, setError]);

  const viewer = viewerFor(viewMode);
  const showFullLoading = viewMode === "boot" || (loading && !viewportReady);

  return (
    <div
      className={`h-screen w-screen flex flex-col text-[#E5E7EB] overflow-hidden relative ${
        viewer?.transparent ? "" : "bg-[#121418]"
      }`}
    >
      {!fullscreen && <TopBar />}

      <main className="relative flex-1 min-h-0 flex flex-col">
        {viewMode === "welcome" && <WelcomeScreen />}
        {viewer && (
          <Suspense
            fallback={<FullViewportLoading message={loadingMessage || viewer.loadingMessage} />}
          >
            <viewer.Component />
          </Suspense>
        )}

        {showFullLoading && (
          <FullViewportLoading message={loadingMessage || "Inicializando MegaView..."} />
        )}
      </main>

      {settingsOpen && (
        <Suspense fallback={null}>
          <LazySettingsModal />
        </Suspense>
      )}
      {pendingUnsavedAction && (
        <Suspense fallback={null}>
          <LazyUnsavedChangesModal />
        </Suspense>
      )}

      {/* Drag & Drop Global Overlay */}
      {draggingOver && (
        <div className="pointer-events-none fixed inset-0 z-50 bg-[#0B0E14]/80 border-2 border-dashed border-[#38BDF8] flex items-center justify-center backdrop-blur-xs">
          <div className="px-6 py-4 rounded-2xl bg-[#1A1D24] border border-[#38BDF8]/50 text-sm font-semibold text-white shadow-2xl">
            Solte para abrir no MegaView
          </div>
        </div>
      )}

      {/* Subtle Loading Pill for sibling switches while viewport stays visible */}
      {loading && viewportReady && (
        <div className="pointer-events-none fixed bottom-10 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1A1D24]/95 border border-[#2A2F3A] text-xs text-gray-200 shadow-xl">
          <Loader2 className="w-4 h-4 animate-spin text-[#38BDF8]" />
          {loadingMessage || "Carregando arquivo..."}
        </div>
      )}

      {/* Error Banner */}
      {error && (
        <div className="fixed bottom-24 right-4 z-50 max-w-md flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-red-950/95 border border-red-500/40 text-xs text-red-100 shadow-2xl">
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
