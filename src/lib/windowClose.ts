import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "./protocol";
import { useAppStore } from "../store/useAppStore";

let bypassCloseGuard = false;

/** Returns whether an approved close/discard operation is intentionally closing the window. */
export function isCloseGuardBypassed(): boolean {
  return bypassCloseGuard;
}

/** Resets the close guard bypass flag after an aborted or completed close attempt. */
export function resetCloseGuardBypass(): void {
  bypassCloseGuard = false;
}

/** Clears dirty UI flags and closes the native window while preserving window-state flush hooks. */
export async function forceCloseAppWindow(): Promise<void> {
  bypassCloseGuard = true;
  useAppStore.setState({
    pendingUnsavedAction: null,
    isDirty2D: false,
  });

  if (!isTauriRuntime()) return;

  try {
    await getCurrentWindow().close();
  } catch (err) {
    bypassCloseGuard = false;
    throw err;
  }
}
