// Compara o tempo de abertura do 2D e do 3D entre dois executáveis, alternando as rodadas.
// Uso: node scripts/e2e/startup-compare.mjs <antigo.exe> <novo.exe> [rodadas]
import path from "node:path";
import { launch } from "./harness.mjs";

const [before, after, rounds = "5"] = process.argv.slice(2);
const files = {
  "2D (PNG)": "test-assets/T_AlphaTest.png",
  "3D (FBX)": "test-assets/FBX_UnrealPack/Meshes/SM_Armor.fbx",
};
const READY = `document.querySelector("canvas") && !document.querySelector('[data-testid="boot-loading-overlay"]')`;
const times = {};
// A primeira volta só aquece o cache do disco.
for (let i = -1; i < Number(rounds); i++) {
  for (const [label, file] of Object.entries(files)) {
    for (const [version, exe] of [["antes", before], ["depois", after]]) {
      const app = await launch(exe, [path.resolve(file)]);
      await app.until(READY, label, 15000);
      if (i >= 0) ((times[label] ??= {})[version] ??= []).push(app.elapsed());
      await app.close();
    }
  }
}
const median = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)];
for (const [label, t] of Object.entries(times)) {
  const [a, b] = [median(t.antes), median(t.depois)];
  console.log(`${label}: ${a} → ${b} ms (${(((b - a) / a) * 100).toFixed(1)}%) | antes ${t.antes} | depois ${t.depois}`);
}
