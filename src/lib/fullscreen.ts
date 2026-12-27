import { getCurrentWindow } from "@tauri-apps/api/window";
import { isTauriRuntime } from "./protocol";
import { useAppStore } from "../store/useAppStore";

/** Tela cheia nativa. A barra superior do app some junto (ver App.tsx). */
export async function setAppFullscreen(fullscreen: boolean): Promise<void> {
  if (useAppStore.getState().fullscreen === fullscreen) return;
  useAppStore.setState({ fullscreen });
  if (isTauriRuntime()) await getCurrentWindow().setFullscreen(fullscreen);
}
