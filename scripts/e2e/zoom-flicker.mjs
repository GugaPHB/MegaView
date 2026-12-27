// Zoom com a roda do mouse e pausas curtas: mede quanto a imagem muda sozinha em cada pausa.
// Uso: node scripts/e2e/zoom-flicker.mjs <megaview.exe> <modelo>
import path from "node:path";
import { assert, launch, wait } from "./harness.mjs";

const [exe, model] = process.argv.slice(2);
const app = await launch(exe, [path.resolve(model)]);
await app.until(`document.querySelector("canvas") && !document.querySelector('[data-testid="boot-loading-overlay"]')`, "abrir o modelo", 20000);
await wait(1500);
// Guarda cada quadro mostrado, reduzido, e compara o 1º quadro parado da pausa com o último.
await app.evaluate(`(() => {
  const c = document.querySelector("canvas"), o = new OffscreenCanvas(320, 240), x = o.getContext("2d", { willReadFrequently: true });
  window.__frames = [];
  const gl = c.getContext("webgl2"), draw = gl.drawElements.bind(gl), arrays = gl.drawArrays.bind(gl);
  let dirty = false;
  gl.drawElements = (...a) => { dirty = true; draw(...a); };
  gl.drawArrays = (...a) => { dirty = true; arrays(...a); };
  const tick = () => {
    if (dirty) { dirty = false; x.drawImage(c, 0, 0, 320, 240); window.__frames.push({ t: performance.now(), d: x.getImageData(0, 0, 320, 240).data }); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`);
const center = await app.evaluate(`(() => { const r = document.querySelector("canvas").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
let worst = 0;
for (const delta of [-120, -120, -120, 120, 120, 120]) {
  await app.evaluate("window.__frames = []");
  await app.mouse("mouseWheel", center.x, center.y, { deltaX: 0, deltaY: delta });
  await wait(900);
  // A roda move a câmera por poucos quadros; o que mudar 100 ms depois dela já é a imagem mudando sozinha.
  const pct = await app.evaluate(`(() => {
    const f = window.__frames, still = f.filter((q) => q.t > f[0].t + 100);
    if (still.length < 2) return 0;
    const a = still[0].d, b = still.at(-1).d; let n = 0;
    for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i]-b[i]), Math.abs(a[i+1]-b[i+1]), Math.abs(a[i+2]-b[i+2])) > 12) n++;
    return n / (a.length / 4) * 100;
  })()`);
  worst = Math.max(worst, pct);
  console.log(`zoom ${delta < 0 ? "+" : "-"}: ${pct.toFixed(2)}% da tela mudou sozinha`);
}
await app.close();
console.log(`pior: ${worst.toFixed(2)}%`);
assert(worst < 0.5, "a imagem muda sozinha depois do zoom");
