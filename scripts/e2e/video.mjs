// E2E do módulo de vídeo no app real.
// Uso: node scripts/e2e/video.mjs <megaview.exe> <pasta de saída> [grupo...]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { assert, launch, wait } from "./harness.mjs";
import { ensureMedia, media } from "./media.mjs";

const [exe, outDir, ...only] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const shot = (name) => path.join(outDir, `${name}.png`);
const metrics = {};
const results = [];

const READY = `document.querySelector('[data-testid="video-view"]') && !document.querySelector('[data-testid="boot-loading-overlay"]') && document.querySelector('[data-testid="video-time"]')?.innerText !== "0:00 / 0:00"`;
const CONTROLS = `document.querySelector('[data-testid="video-controls"]').dataset.visible`;
const OSD = `(document.querySelector('[data-testid="video-osd"]')?.innerText ?? "")`;
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return Math.round((s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2);
};
const pixel = (file, x, y) => [
  ...execFileSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `crop=1:1:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]),
];
const similar = (a, b, tolerance = 6) => a.every((v, i) => near(v, b[i], tolerance));

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
  }
  const r = results.at(-1);
  console.log(`${r.ok ? "ok   " : "FALHA"} ${name}${r.detail ? ` — ${r.detail}` : ""}`);
}

async function withApp(args, fn) {
  const app = await launch(exe, args);
  try {
    await fn(app);
    await check("sem erros no console", () => assert(app.errors.length === 0, app.errors.join(" | ")));
  } finally {
    const code = await app.close();
    await check("fecha normalmente", () => assert(code === 0, `saída: ${code}`));
  }
}

const time = async (app) => Number((await app.stats())["time-pos"]);
const pause = async (app) => {
  await app.invoke("video_set", { name: "pause", value: "yes" });
  await wait(120);
};
const drop = (app, ...paths) =>
  app.emit("tauri://drag-drop", { paths, position: { x: 300, y: 300 } });
const switchTo = async (app, file) => {
  await app.open(media(file));
  return app.until(
    async () => {
      const s = await app.stats();
      return s.path === media(file) && s["first-frame-ms"] && (await app.evaluate(READY));
    },
    `abrir ${file}`
  );
};

const groups = {
  async abertura() {
    const cold = [];
    for (let i = 0; i < 3; i++) {
      const app = await launch(exe, [media("filme.mp4")]);
      await app.until(READY, "primeiro quadro", 15000);
      cold.push(app.elapsed());
      await app.close();
    }
    metrics.abertura_ms = cold;
    await check("primeiro quadro com o app fechado ≤ 1500 ms", () => {
      assert(median(cold) <= 1500, `mediana ${median(cold)} ms (${cold.join(", ")})`);
      return `mediana ${median(cold)} ms (${cold.join(", ")})`;
    });

    await withApp([media("filme.mp4")], async (app) => {
      await app.until(READY, "primeiro quadro", 15000);
      await check("legenda da mesma pasta, com acentos", async () => {
        await app.until(async () => (await app.stats())["sub-text"]?.includes("ação, coração, você"), "legenda");
      });
      await check("usa a placa de vídeo", async () => {
        const hw = (await app.stats())["hwdec-current"];
        assert(hw && hw !== "no", `hwdec=${hw}`);
        return hw;
      });
      await check("o mouse chega à interface, não ao vídeo nativo", async () => {
        const r = await app.evaluate(`({x:(screenX+innerWidth/2)*devicePixelRatio,y:(screenY+innerHeight/2)*devicePixelRatio})`);
        const cls = execFileSync("python", ["-I", "-c",
          "import ctypes,sys;from ctypes import wintypes as w;u=ctypes.windll.user32;u.SetProcessDPIAware();u.WindowFromPoint.argtypes=[w.POINT];u.WindowFromPoint.restype=w.HWND;h=u.WindowFromPoint(w.POINT(int(float(sys.argv[1])),int(float(sys.argv[2]))));b=ctypes.create_unicode_buffer(99);u.GetClassNameW(h,b,99);print(b.value)",
          String(r.x), String(r.y)], { encoding: "utf8" }).trim();
        assert(/chrome/i.test(cls), `janela sob o mouse: ${cls}`);
        return cls;
      });
      await app.mouse("mouseMoved", 500, 300);
      await app.mouse("mouseMoved", 520, 320);
      await wait(150);
      await app.screenshot(shot("1-controles"));
      await check("controles e cursor somem após 2 s", async () => {
        const ms = await app.until(`${CONTROLS} === "false"`, "esconder", 3500);
        assert(await app.evaluate(`getComputedStyle(document.querySelector('[data-testid="video-surface"]')).cursor === "none"`), "cursor visível");
        await wait(250);
        await app.screenshot(shot("2-video-limpo"));
        return `${ms} ms`;
      });
      await check("guia rápido abre com ? e fecha com Esc", async () => {
        await app.key("?");
        await app.until(`document.querySelector('[data-testid="video-panel-help"]')`, "guia");
        await wait(250);
        await app.screenshot(shot("3-guia"));
        await app.key("Escape");
        assert(!(await app.has("video-panel-help")), "guia continua aberto");
      });
      await check("tela cheia com F, sai com Esc", async () => {
        const before = await app.evaluate("innerHeight");
        await app.key("f");
        await app.until("innerHeight === screen.height && innerWidth === screen.width", "tela cheia");
        assert(!(await app.has("titlebar-close")), "barra superior visível");
        await wait(700);
        await app.screenshot(shot("4-tela-cheia"));
        await app.key("Escape");
        await app.until(`innerHeight === ${before}`, "voltar ao tamanho");
        assert(await app.has("titlebar-close"), "barra superior não voltou");
      });
      await check("duplo clique alterna tela cheia sem pausar", async () => {
        const click = async (n) => {
          await app.mouse("mousePressed", 600, 300, { button: "left", clickCount: n });
          await app.mouse("mouseReleased", 600, 300, { button: "left", clickCount: n });
        };
        await click(1);
        await click(2);
        await app.until("innerHeight === screen.height", "tela cheia");
        await wait(400);
        const t = await time(app);
        await wait(300);
        assert((await time(app)) > t, "o vídeo pausou");
        await app.key("f");
        await app.until("innerHeight !== screen.height", "sair");
      });
      await check("Ctrl+seta salta 30 s; botões da barra saltam 5 s", async () => {
        const seen = [];
        await app.invoke("video_set", { name: "pause", value: "yes" });
        await app.invoke("video_command", { args: ["seek", "2", "absolute+exact"] });
        await wait(300);
        for (const act of [() => app.key("ArrowRight", { ctrl: true }), () => app.click("video-btn-forward"), () => app.click("video-btn-back"), () => app.key("ArrowLeft", { ctrl: true })]) {
          await act();
          await wait(350);
          seen.push(Math.round(await time(app)));
        }
        await app.invoke("video_set", { name: "pause", value: "no" });
        assert(seen.join() === "32,37,32,2", seen.join());
        return seen.join(" → ");
      });
      await check("um clique pausa", async () => {
        await app.mouse("mousePressed", 600, 300, { button: "left", clickCount: 1 });
        await app.mouse("mouseReleased", 600, 300, { button: "left", clickCount: 1 });
        await wait(500);
        const t = await time(app);
        await wait(300);
        assert((await time(app)) === t, "continuou tocando");
      });
    });
  },

  async recursos() {
    await withApp([media("completo.mkv")], async (app) => {
      await app.until(READY, "primeiro quadro", 15000);
      await pause(app);
      await check("avançar e voltar: 5 s, Shift 1 s, Ctrl 30 s", async () => {
        const seen = [];
        for (const [key, mods, expected] of [
          ["ArrowRight", {}, 5], ["ArrowRight", { shift: true }, 6], ["ArrowLeft", {}, 1],
          ["ArrowRight", { ctrl: true }, 20], ["ArrowLeft", { ctrl: true }, 0],
        ]) {
          if (!seen.length) {
            await app.invoke("video_command", { args: ["seek", "0", "absolute+exact"] });
            await wait(250);
          }
          await app.key(key, mods);
          await wait(300);
          const t = await time(app);
          seen.push(t.toFixed(1));
          assert(near(t, expected, 0.25), `${JSON.stringify(mods)} ${key}: ${t} em vez de ${expected}`);
        }
        return seen.join(" → ");
      });
      await check("quadro a quadro, ida e volta", async () => {
        await app.key("ArrowRight");
        await wait(300);
        const frame = async () => Number((await app.stats())["estimated-frame-number"]);
        const a = await frame();
        await app.key(".");
        await wait(250);
        const b = await frame();
        await app.key(",");
        await wait(400);
        const c = await frame();
        assert(b === a + 1 && c === a, `${a} → ${b} → ${c}`);
        return `${a} → ${b} → ${c}`;
      });
      await check("troca de áudio AC3 → DTS pelo menu", async () => {
        const before = (await app.stats())["audio-codec-name"];
        await app.click("video-btn-audio");
        await wait(100);
        await app.evaluate(`document.querySelectorAll('[data-testid="video-panel-audio"] button')[1].click()`);
        await app.until(async () => (await app.stats())["audio-codec-name"] === "dts", "DTS");
        await wait(150);
        await app.screenshot(shot("5-audio"));
        await app.key("Escape");
        return `${before} → dts`;
      });
      await check("legenda embutida pelo menu", async () => {
        await app.click("video-btn-subs");
        await app.evaluate(`document.querySelectorAll('[data-testid="video-panel-subs"] button')[1].click()`);
        await app.until(async () => (await app.stats())["sub-text"]?.includes("Legenda embutida"), "legenda");
      });
      await check("legenda arrastada para o vídeo (.srt antiga, com acentos)", async () => {
        await drop(app, media("solta latin1.srt"));
        await app.until(async () => (await app.stats())["sub-text"]?.includes("ação e emoção"), "legenda solta");
        await wait(200);
        await app.screenshot(shot("6-legendas"));
      });
      await check("legenda .vtt arrastada", async () => {
        await drop(app, media("solta.vtt"));
        await app.until(async () => (await app.stats())["sub-text"]?.includes("Legenda VTT: você"), "vtt");
        await app.key("Escape");
      });
      await check("atraso da legenda: H +50, Shift+H +500, G −50 ms", async () => {
        const seen = [];
        for (const [key, shift] of [["h", false], ["H", true], ["g", false]]) {
          await app.key(key, { shift });
          await wait(80);
          seen.push((await app.evaluate(OSD)).replace("Atraso da legenda ", ""));
        }
        assert(seen.join() === "+50 ms,+550 ms,+500 ms", seen.join());
        return seen.join(" → ");
      });
      await check("atraso também pelos botões − e + do painel", async () => {
        await app.click("video-btn-subs");
        await wait(100);
        const press = (title) => app.evaluate(`document.querySelector('[data-testid="video-panel-subs"] [title^="${title}"]').click()`);
        await press("Mostrar a legenda depois");
        await wait(80);
        const a = await app.evaluate(OSD);
        await press("Mostrar a legenda antes");
        await wait(80);
        const b = await app.evaluate(OSD);
        await wait(150);
        await app.screenshot(shot("16-atraso"));
        await app.key("Escape");
        assert(a.endsWith("+550 ms") && b.endsWith("+500 ms"), `${a} | ${b}`);
      });
      await check("o atraso muda a legenda na tela", async () => {
        await app.invoke("video_command", { args: ["seek", "0.7", "absolute+exact"] });
        await wait(300);
        assert(!(await app.stats())["sub-text"], "legenda já aparecia antes da hora");
        await app.key("G", { shift: true });
        await app.until(async () => (await app.stats())["sub-text"], "legenda sem atraso");
      });
      await check("velocidade 1,25× e volta", async () => {
        await app.key("]");
        await wait(80);
        const a = await app.evaluate(OSD);
        await app.key("[");
        assert(a === "Velocidade 1,25×", a);
      });
      await check("volume por scroll, setas e M", async () => {
        await app.mouse("mouseWheel", 600, 300, { deltaX: 0, deltaY: 120 });
        await wait(100);
        const a = await app.evaluate(OSD);
        await app.key("ArrowUp");
        await wait(80);
        const b = await app.evaluate(OSD);
        for (let i = 0; i < 20; i++) await app.mouse("mouseWheel", 600, 300, { deltaX: 0, deltaY: 5 });
        await wait(100);
        const smooth = await app.evaluate(OSD);
        assert(smooth === "Volume 95%", `rolagem suave: ${smooth}`);
        await app.key("ArrowUp");
        await app.key("m");
        await wait(80);
        const c = await app.evaluate(OSD);
        await app.key("m");
        assert(a === "Volume 95%" && b === "Volume 100%" && c === "Som desligado", [a, b, c].join(" | "));
      });
      await check("volume vai até 200% e volta, com reforço e limitador", async () => {
        for (let i = 0; i < 22; i++) await app.key("ArrowUp");
        await wait(150);
        const osd = await app.evaluate(OSD);
        const up = await app.stats();
        await app.mouse("mouseMoved", 610, 310);
        await app.mouse("mouseMoved", 620, 320);
        await wait(200);
        await app.screenshot(shot("11-volume-200"));
        for (let i = 0; i < 20; i++) await app.key("ArrowDown");
        await wait(150);
        const down = await app.evaluate(OSD);
        const engine = await app.stats();
        assert(engine.volume.startsWith("100") && engine["mute"] !== "yes", `motor: ${engine.volume}`);
        assert(osd === "Volume 200% · reforçado" && down === "Volume 100%", `${osd} | ${down}`);
        assert(up.af?.includes("boost"), `filtro: ${up.af}`);
        return osd;
      });
      await check("loop A-B repete o trecho", async () => {
        await app.invoke("video_command", { args: ["seek", "8", "absolute+exact"] });
        await wait(300);
        await app.key("l");
        await app.invoke("video_command", { args: ["seek", "9", "absolute+exact"] });
        await wait(300);
        await app.key("l");
        await app.until(`document.querySelector('[data-testid="video-ab-range"]')`, "faixa do loop");
        await app.key(" ");
        const seen = [];
        for (let i = 0; i < 14; i++) {
          await wait(150);
          seen.push(await time(app));
        }
        await app.key(" ");
        assert(seen.every((t) => t > 7.8 && t < 9.2), `saiu do trecho: ${Math.max(...seen)}`);
        assert(seen.some((t, i) => i && t < seen[i - 1]), "não repetiu");
        await app.key("l");
      });
      await check("barra de progresso: arrastar com o mouse e capítulo na dica", async () => {
        const r = await app.evaluate(`(() => {const b=document.querySelector('[data-testid="video-seekbar"]').getBoundingClientRect();return {x:b.x,y:b.y+b.height/2,w:b.width}})()`);
        await app.mouse("mouseMoved", r.x + r.w * 0.2, r.y);
        await app.mouse("mousePressed", r.x + r.w * 0.2, r.y, { button: "left", buttons: 1, clickCount: 1 });
        for (let i = 3; i <= 10; i++) await app.mouse("mouseMoved", r.x + (r.w * i) / 20, r.y, { button: "left", buttons: 1 });
        await wait(450);
        await app.screenshot(shot("7-progresso"));
        assert((await app.text()).includes("Meio"), "sem nome do capítulo");
        assert(near(await time(app), 10, 0.2), `segurando em 0:10, a imagem está em ${await time(app)}`);
        const clock = await app.evaluate(`document.querySelector('[data-testid="video-time"]').innerText`);
        assert(clock.startsWith("0:10"), `relógio: ${clock}`);
        await app.mouse("mouseReleased", r.x + r.w / 2, r.y, { button: "left", clickCount: 1 });
        await wait(400);
        const t = await time(app);
        assert(near(t, 10, 0.2), `parou em ${t}`);
      });
      await check("captura o quadro em PNG e abre no editor 2D", async () => {
        await app.key("s");
        await app.until(`${OSD}.includes("Quadro salvo")`, "captura");
        await app.evaluate(`document.querySelector('[data-testid="video-osd"] button').click()`);
        await app.until(`document.querySelector("canvas") && document.body.innerText.includes("1920×1080")`, "editor 2D");
        await wait(300);
        await app.screenshot(shot("8-quadro-no-2d"));
        const file = await app.evaluate(`JSON.parse(localStorage.getItem("megaview.recentFiles.v1"))[0].path`);
        assert(/Pictures|Imagens/i.test(file) && file.includes("completo"), file);
        fs.rmSync(file);
        await app.evaluate(`[...document.querySelectorAll("button")].find((b) => b.innerText.includes("Voltar ao vídeo")).click()`);
        await app.until(READY, "voltar ao vídeo");
        return path.basename(file);
      });
    });
  },

  async desempenho() {
    await withApp([media("filme.mp4")], async (app) => {
      await app.until(READY, "primeiro quadro", 15000);
      for (const [file, label] of [["filme.mp4", "1080p60 H.264"], ["uhd.mkv", "4K60 HEVC 10-bit"], ["cinema.mkv", "4K24 HEVC 10-bit"]]) {
        if (file !== "filme.mp4") await switchTo(app, file);
        await check(`${label}: ≤ 0,1% de quadros perdidos`, async () => {
          await wait(500);
          const a = await app.stats();
          await wait(12000);
          const b = await app.stats();
          const drops = ["frame-drop-count", "decoder-frame-drop-count"].reduce((n, k) => n + Number(b[k] ?? 0) - Number(a[k] ?? 0), 0);
          const frames = Number(b["estimated-frame-number"]) - Number(a["estimated-frame-number"]);
          metrics[`perdidos ${label}`] = `${drops}/${frames}`;
          assert(frames > (file === "cinema.mkv" ? 260 : 650) && drops <= frames / 1000, `${drops} de ${frames}`);
          return `${drops} de ${frames} (${b["hwdec-current"]})`;
        });
        await check(`${label}: salto exato ≤ 150 ms`, async () => {
          const list = [];
          for (const t of [3, 15, 7, 18, 1, 12]) {
            await app.invoke("video_command", { args: ["seek", String(t), "absolute+exact"] });
            await wait(500);
            list.push(Number((await app.stats())["last-seek-ms"]));
          }
          metrics[`salto ${label}`] = list;
          assert(median(list) <= 150, `mediana ${median(list)} ms (${list.join(", ")})`);
          return `mediana ${median(list)} ms (${list.join(", ")})`;
        });
      }
      await check("trocar de vídeo ≤ 400 ms", async () => {
        const list = [];
        for (const f of ["celular.mov", "completo.mkv", "filme.mp4", "uhd.mkv", "web.webm"]) list.push(await switchTo(app, f));
        metrics.troca_ms = list;
        assert(median(list) <= 400, `mediana ${median(list)} ms (${list.join(", ")})`);
        return `mediana ${median(list)} ms (${list.join(", ")})`;
      });
    });
  },

  async formatos() {
    await withApp([media("celular.mov")], async (app) => {
      await app.until(READY, "primeiro quadro", 15000);
      for (const f of ["antigo.avi", "web.webm", "camera.m2ts", "velho.wmv", "flash.flv", "disco.mpg", "celular.m4v", "gravacao.ts", "disco2.mpeg"]) {
        await check(`abre ${path.extname(f)}`, async () => `${await switchTo(app, f)} ms, ${(await app.stats())["video-codec"]}`);
      }
      await check("cor fiel e topo do vídeo inteiro abaixo da barra", async () => {
        await switchTo(app, "cor.mp4");
        await wait(300);
        const file = shot("15-cor");
        await app.screenshot(file);
        const g = await app.evaluate(`(() => {const r=document.querySelector('[data-testid="video-view"]').getBoundingClientRect();const d=devicePixelRatio;return {top:Math.round(r.top*d),h:Math.round(r.height*d),x:Math.round(innerWidth*d/2)}})()`);
        const band = pixel(file, g.x, g.top + Math.round(g.h * 0.04));
        const below = pixel(file, g.x, g.top + Math.round(g.h * 0.2));
        assert(similar(band, [200, 0, 0]) && similar(below, [0, 200, 0]), `faixa ${band}, fundo ${below}`);
        return `faixa ${band} · fundo ${below}`;
      });
      await check("vídeo HDR usa o modo HDR do monitor e o comum não", async () => {
        const gamma = async () => (await app.stats())["video-target-params/gamma"];
        const sdr = await gamma();
        await switchTo(app, "hdr.mkv");
        await wait(700);
        const hdr = await gamma();
        await switchTo(app, "cor.mp4");
        await wait(700);
        const back = await gamma();
        assert(sdr !== "pq" && back !== "pq", `comum: ${sdr}, ${back}`);
        return `comum ${sdr} → HDR ${hdr} → comum ${back}`;
      });
      await check("PgDn passa para o próximo vídeo da pasta", async () => {
        await switchTo(app, "disco2.mpeg");
        await app.key("PageDown");
        await app.until(async () => (await app.stats()).path === media("filme.mp4"), "próximo vídeo");
      });
      await check("arquivo quebrado mostra erro e não trava", async () => {
        await app.open(media("quebrado.mp4"));
        await app.until(async () => (await app.text()).includes("Não foi possível reproduzir"), "mensagem de erro");
        assert(!(await app.has("boot-loading-overlay")), "ficou carregando");
        const volume = await app.evaluate(`document.querySelector('[data-testid="video-volume"]').title`);
        assert(volume === "Volume 100%", volume);
        assert((await app.evaluate(CONTROLS)) === "false", "controles de um vídeo que não abriu");
        assert(!(await app.text()).includes("fps"), "dados do vídeo anterior na barra");
        await wait(200);
        await app.screenshot(shot("9-erro"));
      });
      await check("retoma de onde parou", async () => {
        await switchTo(app, "longo.mp4");
        await app.invoke("video_command", { args: ["seek", "1800", "absolute+exact"] });
        await app.until(async () => (await time(app)) >= 1800, "salto");
        await wait(300);
        await switchTo(app, "celular.mov");
        await switchTo(app, "longo.mp4");
        const t = await time(app);
        assert(near(t, 1800, 4), `voltou em ${t}`);
        return `${t.toFixed(1)} s`;
      });
      await check("do vídeo para 2D: volta a ficar opaco e silencioso", async () => {
        await app.open(path.join(process.cwd(), "test-assets", "T_AlphaTest.png"));
        await app.until(`document.querySelector("canvas") && !document.querySelector('[data-testid="video-view"]')`, "2D");
        await wait(500);
        assert(!(await app.evaluate(`document.documentElement.classList.contains("mv-see-through")`)), "continua transparente");
        assert((await app.stats())["time-pos"] === undefined, "o vídeo continua carregado");
        await app.screenshot(shot("10-2d-depois-do-video"));
      });
    });
  },
};

await ensureMedia();
for (const [name, fn] of Object.entries(groups)) {
  if (only.length && !only.includes(name)) continue;
  console.log(`\n# ${name}`);
  await fn().catch((err) => check(`grupo ${name}`, () => Promise.reject(err)));
}
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(
  path.join(outDir, `relatorio-${only.join("-") || "completo"}.md`),
  [
    `# E2E do módulo de vídeo: ${results.length - failed.length}/${results.length} ok`,
    "",
    ...results.map((r) => `- ${r.ok ? "ok" : "**FALHA**"}: ${r.name}${r.detail ? ` — ${r.detail}` : ""}`),
    "",
    "Medidas: `" + JSON.stringify(metrics) + "`",
  ].join("\n")
);
console.log(`\n${results.length - failed.length}/${results.length} ok`);
process.exitCode = failed.length ? 1 : 0;
