import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { isTauriRuntime } from "./protocol";
import { ALL_EXTENSIONS, VIEWERS } from "./viewerRegistry";

export async function openFileWithDialog(
  onOpenPath: (path: string) => Promise<void>,
  onError: (msg: string) => void
): Promise<void> {
  if (!isTauriRuntime()) {
    onError("Abra o aplicativo instalado MegaView para selecionar arquivos locais.");
    return;
  }
  try {
    const path = await openFileDialog({
      multiple: false,
      title: "Abrir arquivo no MegaView",
      filters: [
        { name: "Todos os Suportados", extensions: ALL_EXTENSIONS },
        ...VIEWERS.map((v) => ({ name: v.label, extensions: v.extensions })),
      ],
    });
    if (path) await onOpenPath(path);
  } catch (err) {
    onError(
      `Falha ao abrir seletor de arquivos: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
