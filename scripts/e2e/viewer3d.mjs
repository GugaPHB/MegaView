// Testa o visualizador 3D no app real: preset padrão, refinamento parado, modos, presets e animação.
// Uso: node scripts/e2e/viewer3d.mjs <megaview.exe> [pasta das fotos] [modelo.glb]
import path from "node:path";
import { assert, launch, wait } from "./harness.mjs";

// LARGURA=1900 testa a barra de cima com todos os canais; o padrão testa a janela estreita.
const [exe, shots, model = "test-assets/SM_TestProp.glb"] = process.argv.slice(2);
const width = Number(process.env.LARGURA || 1280);
const app = await launch(exe, [path.resolve(model)], { width });
let failed = 0;
const test = async (name, fn) => {
  try {
    const note = await fn();
    console.log(`ok    ${name}${note ? ` (${note})` : ""}`);
  } catch (e) {
    failed++;
    console.log(`FALHA ${name}: ${e.message}`);
  }
};
const shot = (name) => shots && app.screenshot(path.resolve(shots, `${name}.png`));
const button = (text) =>
  app.evaluate(`[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === ${JSON.stringify(text)}).click()`);
// Conta desenhos da GPU por meio segundo.
const draws = async (ms = 500) => {
  await app.evaluate("window.__draws = 0");
  await wait(ms);
  return app.evaluate("window.__draws");
};
const settle = async () => {
  const start = performance.now();
  while ((await draws(250)) > 0) assert(performance.now() - start < 20000, "a GPU não ficou ociosa em 20 s");
  return Math.round(performance.now() - start - 250);
};
// Lê da tela a área central do 3D: brilho médio, saturação média e % estourada.
const colors = async () =>
  app.evaluate(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64,${await app.pageImage()}"; await img.decode();
    const r = document.querySelector("canvas").getBoundingClientRect(), k = img.width / innerWidth;
    const o = new OffscreenCanvas(200, 200), x = o.getContext("2d");
    x.drawImage(img, (r.x + r.width * 0.35) * k, (r.y + r.height * 0.3) * k, r.width * 0.3 * k, r.height * 0.45 * k, 0, 0, 200, 200);
    const d = x.getImageData(0, 0, 200, 200).data; let light = 0, sat = 0, white = 0;
    for (let i = 0; i < d.length; i += 4) {
      const hi = Math.max(d[i], d[i+1], d[i+2]), lo = Math.min(d[i], d[i+1], d[i+2]);
      light += hi; sat += hi - lo; if (lo > 250) white++;
    }
    const n = d.length / 4;
    return { light: Math.round(light / n), sat: Math.round(sat / n), white: (white / n) * 100 };
  })()`);

await app.until(`document.querySelector("canvas") && !document.querySelector('[data-testid="boot-loading-overlay"]')`, "abrir o modelo", 20000);
// Só depois de abrir: o carregamento da página apagaria o contador.
await app.evaluate(`for (const k of ["drawElements", "drawArrays"]) {
  const f = WebGL2RenderingContext.prototype[k];
  WebGL2RenderingContext.prototype[k] = function (...a) { window.__draws = (window.__draws ?? 0) + 1; return f.apply(this, a); };
}`);

await test("Neutral é a iluminação padrão", async () => {
  const active = await app.evaluate(`[...document.querySelectorAll("button span")].filter((s) => s.className.includes("font-medium") && ["Studio","Neutral","Outdoor","Rim"].includes(s.innerText)).map((s) => s.innerText).join()`);
  assert(active === "Neutral", `ativo: ${active}`);
});
await test("refina parado e depois a GPU fica ociosa", async () => {
  await button("Studio");
  await button("Neutral");
  assert((await draws(300)) > 0, "não refinou");
  const ms = await settle();
  assert((await draws(1000)) === 0, "continuou desenhando");
  await shot("3d-neutral");
  return `${ms} ms`;
});
await test("girar a câmera volta ao modo rápido e refina de novo", async () => {
  const c = await app.evaluate(`(() => { const r = document.querySelector("canvas").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await app.mouse("mousePressed", c.x, c.y, { button: "left", buttons: 1, clickCount: 1 });
  for (let i = 1; i <= 20; i++) await app.mouse("mouseMoved", c.x + i * 6, c.y, { button: "left", buttons: 1 });
  await app.mouse("mouseReleased", c.x + 120, c.y, { button: "left", clickCount: 1 });
  assert((await draws(200)) > 0, "não desenhou");
  await settle();
});
for (const preset of ["Studio", "Outdoor", "Rim", "Neutral"]) {
  await test(`preset ${preset}`, async () => {
    await button(preset);
    assert((await draws(200)) > 0, "não redesenhou");
    await settle();
    const c = await colors();
    await shot(`3d-${preset.toLowerCase()}`);
    assert(c.light > 10 && c.white < 2, JSON.stringify(c));
    return `brilho ${c.light}, cor ${c.sat}`;
  });
}
await test("luz e sombra não mudam sozinhas depois que a câmera para", async () => {
  await button("Studio");
  await button("Neutral");
  const seen = [];
  for (const start = performance.now(); performance.now() - start < 1500; ) seen.push(await colors());
  const spread = (k) => Math.max(...seen.map((c) => c[k])) - Math.min(...seen.map((c) => c[k]));
  assert(spread("light") <= 1 && spread("sat") <= 1, `variou brilho ${spread("light")}, cor ${spread("sat")}`);
  return `${seen.length} fotos`;
});
await test("X-Ray mantém as texturas e desligar devolve a imagem", async () => {
  const before = await colors();
  await button("X-Ray");
  await settle();
  const xray = await colors();
  await shot("3d-xray-texturas");
  await button("X-Ray");
  await settle();
  const after = await colors();
  assert(xray.light < before.light && xray.sat > before.sat * 0.3, `antes ${JSON.stringify(before)}, X-Ray ${JSON.stringify(xray)}`);
  assert(Math.abs(after.light - before.light) <= 1 && Math.abs(after.sat - before.sat) <= 1, "não voltou ao normal");
  return `cor ${before.sat} → ${xray.sat} → ${after.sat}`;
});
await test("todos os canais na barra de cima, sem repetir embaixo nem no inspetor", async () => {
  const bar = await app.evaluate(`(() => {
    const el = document.querySelector('[data-testid="shading-modes"]');
    return {
      labels: [...el.querySelectorAll("button, option:not([disabled])")].map((x) => x.textContent.trim()),
      buttons: el.querySelectorAll("button").length,
      overflow: document.querySelector("header").scrollWidth - innerWidth,
      again: [...document.querySelectorAll("button, option")].filter((x) => x.textContent.trim() === "Roughness").length,
    };
  })()`);
  assert(bar.labels.length === 11 && bar.again === 1 && bar.overflow <= 1, JSON.stringify(bar));
  assert(!(await app.text()).includes("Canais Rápidos"), "a faixa antiga continua");
  await shot("3d-barra");
  return `${bar.buttons} botões + ${11 - bar.buttons} no menu`;
});
await test("teclas 1 a 8 e menu Mais trocam o canal", async () => {
  const status = () => app.evaluate(`document.querySelector("footer").innerText`);
  for (const [key, label] of [["4", "Normal"], ["5", "Roughness"], ["7", "AO"], ["8", "UV Checker"]]) {
    await app.key(key);
    // A primeira troca de um modelo pesado prepara os materiais e pode demorar.
    await app.until(async () => (await status()).includes(label), `tecla ${key} abrir ${label}`, 3000);
  }
  await app.evaluate(`(() => { const s = document.querySelector('[data-testid="shading-more"]');
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "normal_geom");
    s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await wait(80);
  assert((await status()).includes("Normal Geom"), "o menu não trocou o canal");
  await settle();
  await shot("3d-menu-mais");
  await app.key("1");
});
for (const mode of ["Unlit", "Clay", "Full PBR", "Wire", "X-Ray"]) {
  await test(`modo ${mode}`, async () => {
    const key = { "Full PBR": "1", Unlit: "2", Clay: "3" }[mode];
    if (key) await app.key(key); // em janela estreita não há botão
    else await button(mode);
    await settle();
    await shot(`3d-${mode.toLowerCase().replace(" ", "-")}`);
  });
}
if (await app.has("anim-play-btn")) {
  await test("animação toca sem refinar e refina ao pausar", async () => {
    if ((await draws(300)) === 0) await app.click("anim-play-btn");
    await wait(300);
    assert((await draws(300)) > 0, "não animou");
    await app.click("anim-play-btn");
    await settle();
  });
}
await test("sem erros no console", async () => assert(app.errors.length === 0, app.errors.slice(0, 3).join(" | ")));
const code = await app.close();
console.log(failed ? `${failed} falha(s)` : "tudo certo", `| saída ${code}`);
process.exit(failed ? 1 : 0);
