// Abre o MegaView real e o controla pelo depurador da WebView2. Sem dependências.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const PORT = Number(process.env.CDP_PORT || "9251");
// MEGAVIEW_APP_ID: identidade de uma compilação de teste, para rodar com o app do usuário aberto.
const appId = process.env.MEGAVIEW_APP_ID || "com.megaview.viewer";
const windowState = path.join(process.env.APPDATA ?? "", appId, "window-state.json");
const windowBackup = path.join(os.tmpdir(), `${appId}-e2e-window-state.json`);
// Perfil separado: os testes não mexem nos recentes nem nas preferências do usuário.
const profileDir = path.join(os.tmpdir(), "megaview-e2e-profile");
const run = promisify(execFile);

export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export async function launch(exe, args = [], { width = 1280, height = 768 } = {}) {
  // Cópia em arquivo: se um teste for interrompido, o próximo ainda devolve a janela do usuário.
  fs.mkdirSync(path.dirname(windowState), { recursive: true });
  if (!fs.existsSync(windowBackup) && fs.existsSync(windowState)) {
    fs.copyFileSync(windowState, windowBackup);
  }
  fs.writeFileSync(
    windowState,
    JSON.stringify({ x: 80, y: 60, width, height, maximized: false, fullscreen: false })
  );
  const t0 = performance.now();
  const proc = spawn(exe, args, {
    env: {
      ...process.env,
      WEBVIEW2_USER_DATA_FOLDER: profileDir,
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}`,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });

  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));

  let page;
  for (let i = 0; i < 300 && !page; i++) {
    assert(proc.exitCode === null, `MegaView fechou ao abrir (código ${proc.exitCode}) ${stderr.trim()}`);
    const pages = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json()).catch(() => []);
    page = pages.find((p) => p.type === "page");
    if (!page) await wait(25);
  }
  assert(page, "A WebView não respondeu");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  const pending = new Map();
  const errors = [];
  let nextId = 1;
  ws.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    } else if (msg.method === "Runtime.exceptionThrown") {
      errors.push(msg.params.exceptionDetails.exception?.description ?? "exceção");
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
    }
  };
  await new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      pending.set(nextId, resolve);
      ws.send(JSON.stringify({ id: nextId++, method, params }));
    });
  await send("Runtime.enable");

  const evaluate = async (expression) => {
    const { result } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result?.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "erro na página");
    }
    return result?.result?.value;
  };

  const app = {
    errors,
    evaluate,
    elapsed: () => Math.round(performance.now() - t0),
    text: () => evaluate("document.body.innerText"),
    has: (id) => evaluate(`Boolean(document.querySelector('[data-testid="${id}"]'))`),
    invoke: (cmd, args = {}) =>
      evaluate(`window.__TAURI_INTERNALS__.invoke(${JSON.stringify(cmd)}, ${JSON.stringify(args)})`),
    stats: () => app.invoke("video_stats"),
    emit: (event, payload) => app.invoke("plugin:event|emit", { event, payload }),
    open: (file) => app.emit("megaview://open-file", file),
    click: (id) => evaluate(`document.querySelector('[data-testid="${id}"]').click()`),

    async until(check, what, timeout = 8000) {
      const start = performance.now();
      let last;
      while (performance.now() - start < timeout) {
        last = await (typeof check === "string" ? evaluate(`Boolean(${check})`) : check()).catch(() => undefined);
        if (last) return Math.round(performance.now() - start);
        await wait(15);
      }
      throw new Error(`Tempo esgotado: ${what}`);
    },
    async key(key, { shift, ctrl } = {}) {
      const modifiers = (ctrl ? 2 : 0) | (shift ? 8 : 0);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, modifiers });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, modifiers });
    },
    async mouse(type, x, y, extra = {}) {
      await send("Input.dispatchMouseEvent", { type, x, y, ...extra });
    },
    /** Foto só da página (base64); inclui o WebGL, mas não o vídeo nativo. */
    async pageImage() {
      return (await send("Page.captureScreenshot", { format: "png" })).result.data;
    },
    /** Foto da janela inteira (a captura da página não enxerga o vídeo nativo). */
    async screenshot(file) {
      await run("python", ["-I", path.join(import.meta.dirname, "capture_window.py"), String(proc.pid), file]);
    },
    async close() {
      const exited = new Promise((r) => proc.once("exit", r));
      await evaluate(`window.__TAURI_INTERNALS__.invoke("plugin:window|close", {label: "main"})`).catch(() => {});
      const code = proc.exitCode ?? (await Promise.race([exited, wait(10000).then(() => "travou")]));
      if (code === "travou") proc.kill();
      ws.close();
      if (fs.existsSync(windowBackup)) {
        fs.copyFileSync(windowBackup, windowState);
        fs.rmSync(windowBackup);
      }
      await wait(250); // a WebView2 solta a porta do depurador
      return code;
    },
  };
  return app;
}
