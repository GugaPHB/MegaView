import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import type { DecodedTextureData, FileContext, LaunchBootPayload, ShellStatus } from "../types/megaview";

export const EXTENSIONS_2D = [
  "png",
  "jpg",
  "jpeg",
  "webp",
  "tga",
  "bmp",
  "tif",
  "tiff",
  "gif",
  "ico",
  "qoi",
  "psd",
  "dds",
  "exr",
  "hdr",
  "ktx2",
];

export const EXTENSIONS_3D = [
  "glb",
  "gltf",
  "fbx",
  "obj",
  "stl",
  "ply",
  "dae",
  "3ds",
  "usdz",
];

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Build a URL handled by our Rust `megaview://` protocol handler.
 * On Windows WebView2 Tauri maps custom scheme `megaview` to `http://megaview.localhost/...`.
 */
export function megaviewUrl(route: "raw" | "decode", filePath: string): string {
  const encoded = encodeURIComponent(filePath);
  if (isTauriRuntime()) {
    // Use convertFileSrc to resolve the exact platform origin (`http://megaview.localhost` on Windows)
    const probe = convertFileSrc("__probe__", "megaview");
    const origin = probe.replace(/\/__probe__.*$/, "");
    return `${origin}/${route}?path=${encoded}`;
  }
  return `http://megaview.localhost/${route}?path=${encoded}`;
}

export async function getLaunchFile(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("get_launch_file");
}

export async function takeLaunchContext(): Promise<LaunchBootPayload | null> {
  if (!isTauriRuntime()) return null;
  return invoke<LaunchBootPayload | null>("take_launch_context");
}

export async function inspectFile(path: string): Promise<FileContext> {
  return invoke<FileContext>("inspect_file", { path });
}

export async function resolveSiblingPath(
  baseFile: string,
  relativeRef: string
): Promise<string | null> {
  return invoke<string | null>("resolve_sibling_path", { baseFile, relativeRef });
}

export async function fetchDecodedImage(filePath: string): Promise<DecodedTextureData> {
  const url = megaviewUrl("decode", filePath);
  const res = await fetch(url);
  if (!res.ok) {
    const errText = await res.text().catch(() => `HTTP ${res.status}`);
    throw new Error(errText || `Falha ao decodificar ${filePath}`);
  }
  const width = Number(res.headers.get("X-Width") || "0");
  const height = Number(res.headers.get("X-Height") || "0");
  const formatLabel = res.headers.get("X-Format") || "IMG";
  const bitDepth = Number(res.headers.get("X-Bit-Depth") || "8");
  const hasAlpha = res.headers.get("X-Has-Alpha") === "1";
  const pixelFormat = (res.headers.get("X-Pixel-Format") || "rgba8") as "rgba8" | "rgba32f";
  const colorSpace = (res.headers.get("X-Color-Space") || "srgb") as "srgb" | "linear";
  const originalChannels = Number(res.headers.get("X-Original-Channels") || "4");

  const buffer = await res.arrayBuffer();
  const data = pixelFormat === "rgba32f" ? new Float32Array(buffer) : new Uint8Array(buffer);
  const name = filePath.split(/[\\/]/).pop() || filePath;

  return {
    width,
    height,
    formatLabel,
    bitDepth,
    hasAlpha,
    pixelFormat,
    colorSpace,
    originalChannels,
    data,
    sourceName: name,
    sourcePath: filePath,
  };
}

export async function saveEditedImage(
  savePath: string,
  width: number,
  height: number,
  rgbaBytes: Uint8Array,
  format?: string
): Promise<string> {
  const ext = format || savePath.split(".").pop()?.toLowerCase() || "png";
  const body = new Uint8Array(rgbaBytes.buffer, rgbaBytes.byteOffset, rgbaBytes.byteLength).slice();
  return invoke<string>("save_edited_image", body, {
    headers: {
      "x-save-path": encodeURIComponent(savePath),
      "x-width": String(width),
      "x-height": String(height),
      "x-format": ext,
    },
  });
}

export async function getShellIntegration(): Promise<ShellStatus> {
  return invoke<ShellStatus>("get_shell_integration");
}

export async function registerFileAssociations(extensions: string[]): Promise<ShellStatus> {
  return invoke<ShellStatus>("register_file_associations", { extensions });
}

export async function unregisterFileAssociations(): Promise<ShellStatus> {
  return invoke<ShellStatus>("unregister_file_associations");
}

export async function openWindowsDefaultApps(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_windows_default_apps");
}

export async function openFileWithDialog(
  onOpenPath: (path: string) => Promise<void>,
  onError: (msg: string) => void
): Promise<void> {
  if (!isTauriRuntime()) {
    onError("Abra o aplicativo instalado MegaView para selecionar arquivos locais.");
    return;
  }
  try {
    const selected = await openFileDialog({
      multiple: false,
      title: "Abrir Imagem 2D ou Modelo 3D",
      filters: [
        {
          name: "Todos os Suportados (2D & 3D)",
          extensions: [...EXTENSIONS_2D, ...EXTENSIONS_3D],
        },
        { name: "Imagens & Texturas 2D", extensions: EXTENSIONS_2D },
        { name: "Modelos 3D", extensions: EXTENSIONS_3D },
      ],
    });
    const path = typeof selected === "string" ? selected : Array.isArray(selected) ? selected[0] : null;
    if (path) {
      await onOpenPath(path);
    }
  } catch (err) {
    onError(
      `Falha ao abrir seletor de arquivos: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}
