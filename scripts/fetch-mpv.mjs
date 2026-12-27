// Baixa a libmpv (build LGPL) fixada por hash para src-tauri/vendor/mpv. Só roda no Windows.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ARCHIVE = "mpv-dev-lgpl-x86_64-20261222-git-af4a2cd749.7z";
const ARCHIVE_SHA256 = "3d9ce512900fa2978c2f928c2fc457ffc6f65ca40ac0fc57b377847386d75771";
const DLL_SHA256 = "e38319752b698d15a38b8afb89aeb94120e7842afced81c81f7ebbb05d224f1f";
// O zhongfly apaga builds com mais de ~30 dias; o espelho no próprio repositório é a fonte estável.
const SOURCES = [
  `https://github.com/GugaPHB/MegaView/releases/download/deps-libmpv-af4a2cd749/${ARCHIVE}`,
  `https://github.com/zhongfly/mpv-winbuild/releases/download/2026-12-22-af4a2cd749/${ARCHIVE}`,
];

if (process.platform !== "win32") process.exit(0);

const outDir = path.join(process.cwd(), "src-tauri", "vendor", "mpv");
const dll = path.join(outDir, "libmpv-2.dll");
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

if (fs.existsSync(dll) && sha256(fs.readFileSync(dll)) === DLL_SHA256) {
  console.log("[fetch-mpv] libmpv já está pronta.");
  process.exit(0);
}

fs.mkdirSync(outDir, { recursive: true });
let archive = null;
for (const url of SOURCES) {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) {
    console.warn(`[fetch-mpv] indisponível: ${url}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (sha256(buf) === ARCHIVE_SHA256) {
    archive = buf;
    break;
  }
  console.warn(`[fetch-mpv] hash não confere: ${url}`);
}
if (!archive) throw new Error("[fetch-mpv] Nenhuma fonte válida da libmpv.");

const archivePath = path.join(outDir, ARCHIVE);
fs.writeFileSync(archivePath, archive);
const sevenZip = ["C:/Program Files/7-Zip/7z.exe", "7z"].find((p) => p === "7z" || fs.existsSync(p));
execFileSync(sevenZip, ["e", "-y", `-o${outDir}`, archivePath, "libmpv-2.dll"], { stdio: "ignore" });
fs.rmSync(archivePath);
if (sha256(fs.readFileSync(dll)) !== DLL_SHA256) {
  fs.rmSync(dll);
  throw new Error("[fetch-mpv] A DLL extraída não confere com o hash esperado.");
}
console.log("[fetch-mpv] libmpv pronta em src-tauri/vendor/mpv.");
