/*
 * Inspect background-image chain elements on a live page via CDP with the
 * Dark Page extension loaded. Usage: node scripts/inspect-bg.mjs <url> <selectorText>
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { fileURLToPath } from "node:url";

const targetUrl = process.argv[2] || "https://www.workbuddy.ai/pricing/";
const needle = process.argv[3] || "Pick your";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wb-inspect-"));
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const proc = spawn(
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-sync", "--mute-audio",
    `--user-data-dir=${tmp}`,
    `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
    "--remote-debugging-port=0", "--window-size=1366,900", "about:blank"
  ],
  { stdio: "ignore", windowsHide: true }
);

function ws(url) {
  const c = new WebSocket(url);
  let id = 1;
  const pending = new Map();
  c.addEventListener("message", (ev) => {
    const m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); }
  });
  return {
    ready: new Promise((res, rej) => { c.addEventListener("open", res); c.addEventListener("error", rej); }),
    send(method, params = {}) {
      return new Promise((res) => {
        const my = id++;
        pending.set(my, res);
        c.send(JSON.stringify({ id: my, method, params }));
      });
    },
    async eval(expression) {
      const r = await this.send("Runtime.evaluate", { expression, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || "eval error");
      return r.result.value;
    },
    close() { try { c.close(); } catch (_) {} }
  };
}

try {
  const pf = path.join(tmp, "DevToolsActivePort");
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    if (fs.existsSync(pf)) port = Number(fs.readFileSync(pf, "utf8").trim().split(/\r?\n/)[0]);
    if (!port) await sleep(150);
  }
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  let sw = null;
  for (let i = 0; i < 60 && !sw; i++) {
    for (const t of await list()) {
      if (t.type !== "service_worker" || !t.url.endsWith("/background.js")) continue;
      if (!t.webSocketDebuggerUrl) continue;
      const c = ws(t.webSocketDebuggerUrl);
      try {
        await c.ready;
        const name = await c.eval("chrome.runtime.getManifest().name");
        if (name === "Dark Page") { sw = c; break; }
      } catch (_) { /* stale worker, keep scanning */ }
      c.close();
    }
    if (!sw) await sleep(200);
  }
  if (!sw) throw new Error("extension SW not found");
  const tab = await sw.eval(`chrome.tabs.create({ url: ${JSON.stringify(targetUrl)} })`);
  await sleep(15000);
  const pageTarget = (await list()).find((t) => t.type === "page" && t.url.includes(new URL(targetUrl).hostname));
  const page = ws(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  const info = await page.eval(`(() => {
    const el = Array.from(document.querySelectorAll("*")).find(e => e.childElementCount === 0 && /${needle}/.test(e.textContent));
    if (!el) return { found: false };
    const chain = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && chain.length < 14) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage && cs.backgroundImage !== "none") {
        chain.push({
          tag: cur.tagName,
          cls: String(cur.className).slice(0, 60),
          bgImage: cs.backgroundImage.slice(0, 300),
          bgSize: cs.backgroundSize,
          bgRepeat: cs.backgroundRepeat,
          bgPos: cs.backgroundPosition,
          bgColor: cs.backgroundColor,
          inlineBg: cur.style.getPropertyValue("background-color") || null,
          inlineBgImg: (cur.style.getPropertyValue("background-image") || "").slice(0, 200)
        });
      }
      cur = cur.parentElement;
    }
    return { found: true, color: getComputedStyle(el).color, urlBgChain: chain };
  })()`);
  console.log(JSON.stringify(info, null, 2));
} catch (e) {
  console.error("ERR:", e.message);
} finally {
  try { proc.kill(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} process.exit(0); }, 400);
}
