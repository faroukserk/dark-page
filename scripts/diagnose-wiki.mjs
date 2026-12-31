/*
 * Deep diagnostics for a single-page app (Wiki.js): waits for the app to render,
 * records console errors, network failures, Dark Page diagnostics, key computed
 * styles and screenshots. Usage: node scripts/diagnose-wiki.mjs [url]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const args = process.argv.slice(2);
const OFF = args.includes("--off");
const LIGHT = args.includes("--light");
const VUETIFY_LIGHT = args.includes("--vuetify-light");
const targetUrl = args.find((a) => !a.startsWith("--")) || "https://wiki.pika-os.com/";
const TAG = (OFF ? "off" : "on") + (LIGHT ? "-light" : "") + (VUETIFY_LIGHT ? "-vlight" : "");
const SHOTS = path.join(ROOT, "tests", "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.pending = new Map();
    this.events = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", () => rej(new Error("ws error")));
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString());
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message));
        else p.resolve(m.result);
      } else if (m.method) {
        for (const fn of this.events.get(m.method) || []) fn(m.params);
      }
    });
  }
  on(ev, fn) {
    if (!this.events.has(ev)) this.events.set(ev, []);
    this.events.get(ev).push(fn);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout " + method)); }
      }, 30000);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("eval: " + ((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-wiki-"));
const proc = spawn(EDGE, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-sync", "--disable-component-update",
  "--mute-audio",
  `--user-data-dir=${tmp}`, `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
  "--remote-debugging-port=0", "--window-size=1366,1000", "about:blank"
], { stdio: "ignore", windowsHide: true });

function cleanup() {
  try { proc.kill(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} }, 500).unref();
}
process.on("exit", () => { try { proc.kill(); } catch (_) {} });

let sw = null;
try {
  const pf = path.join(tmp, "DevToolsActivePort");
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    if (fs.existsSync(pf)) { const l = fs.readFileSync(pf, "utf8").trim().split(/\r?\n/); if (l[0]) port = Number(l[0]); }
    if (!port) await sleep(150);
  }
  if (!port) throw new Error("no devtools port");
  const httpJson = async (p, method = "GET") => (await fetch(`http://127.0.0.1:${port}${p}`, { method })).json();
  for (let i = 0; i < 60 && !sw; i++) {
    const list = await httpJson("/json/list");
    for (const t of list.filter((x) => x.type === "service_worker" && x.url.endsWith("/background.js"))) {
      const c = new Cdp(t.webSocketDebuggerUrl);
      try {
        await c.send("Runtime.enable");
        if ((await c.eval("chrome.runtime.getManifest().name")) === "Dark Page") { sw = c; break; }
        c.close();
      } catch (_) { c.close(); }
    }
    if (!sw) await sleep(200);
  }
  if (!sw) throw new Error("extension SW not found");
  if (OFF) {
    await sw.eval(`chrome.storage.local.set({ darkpageSettings: { globalEnabled: false, defaultMode: "auto", theme: "graphite", darkness: 65, textGuard: true, iconGuard: true, backgroundImages: "smart", sites: {} } }).then(() => true)`);
    await sleep(200);
  }

  const startUrl = VUETIFY_LIGHT ? "about:blank" : targetUrl;
  const tab = await sw.eval(`chrome.tabs.create({ url: ${JSON.stringify(startUrl)}, active: true })`);
  let target = null;
  for (let i = 0; i < 60; i++) {
    const list = await httpJson("/json/list");
    target = list.find((t) => t.type === "page" && !t.url.startsWith("chrome-extension"));
    if (target) break;
    await sleep(100);
  }
  const page = new Cdp(target.webSocketDebuggerUrl);
  await page.ready;
  const logs = [];
  const failed = [];
  await page.send("Runtime.enable");
  await page.send("Log.enable");
  await page.send("Network.enable");
  await page.send("Page.enable");
  page.on("Log.entryAdded", (e) => logs.push(`[${e.entry.level}/${e.entry.source}] ${e.entry.text}`.slice(0, 400)));
  page.on("Runtime.consoleAPICalled", (e) => {
    if (e.type === "error" || e.type === "warning") {
      const text = (e.args || []).map((a) => a.value || a.description || "").join(" ");
      logs.push(`[console.${e.type}] ${text}`.slice(0, 400));
    }
  });
  page.on("Network.loadingFailed", (e) => failed.push(`${e.errorText} ${e.type}`));
  page.on("Network.responseReceived", (e) => {
    if (e.response.status >= 400) failed.push(`${e.response.status} ${e.response.url}`.slice(0, 200));
  });

  if (VUETIFY_LIGHT) {
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
        try {
          Object.defineProperty(window, "siteConfig", {
            configurable: true,
            set(v) { try { v.darkMode = false; } catch (_) {} Object.defineProperty(window, "siteConfig", { value: v, writable: true, configurable: true }); },
            get() { return undefined; }
          });
        } catch (_) {}
      })();`
    });
    await page.send("Page.navigate", { url: targetUrl });
    await sleep(1500);
  }

  if (LIGHT) {
    await sleep(2500);
    await page.eval(`(() => { try { localStorage.setItem("user/appearance", "light"); } catch (_) {} location.reload(); return true; })()`);
    await sleep(2500);
  }
  // Wait for the SPA to render real content
  const start = Date.now();
  let textLen = 0;
  while (Date.now() - start < 30000) {
    try {
      textLen = await page.eval(`(document.getElementById('root') ? document.getElementById('root').innerText.length : 0)`);
    } catch (_) {}
    if (textLen > 400) break;
    await sleep(500);
  }
  await sleep(2500);

  const info = await page.eval(`(() => {
    const de = document.documentElement, body = document.body;
    const pick = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { sel, cls: String(el.className).slice(0, 120), bg: cs.backgroundColor, bgImg: cs.backgroundImage.slice(0, 80), color: cs.color, rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] };
    };
    return {
      title: document.title, url: location.href, readyState: document.readyState,
      htmlClass: de.className, htmlData: JSON.stringify(de.dataset),
      htmlStyle: de.getAttribute("style"),
      bodyClass: body.className, bodyStyle: body.getAttribute("style"),
      rootTextLen: document.getElementById('root') ? document.getElementById('root').innerText.length : -1,
      textSample: (document.body.innerText || "").slice(0, 200),
      elements: document.querySelectorAll("*").length,
      vApp: pick(".v-application"), vContent: pick(".v-content"), vMain: pick("main"),
      vToolbar: pick(".v-toolbar"), vCard: pick(".v-card"), vCardText: pick(".v-card__text"),
      vFooter: pick(".v-footer"), vListItem: pick(".v-list-item"),
      themeLight: !!document.querySelector(".theme--light"), themeDark: !!document.querySelector(".theme--dark"),
      dpHtmlInline: de.getAttribute("style")
    };
  })()`);

  const status = await sw.eval(`chrome.tabs.sendMessage(${tab.id}, { type: "dp:getStatus" }, { frameId: 0 }).then(r => r && r.status).catch(e => ({ error: String(e) }))`);
  const diag = await sw.eval(`chrome.tabs.sendMessage(${tab.id}, { type: "dp:diagnose" }, { frameId: 0 }).then(r => r && r.report).catch(e => ({ error: String(e) }))`);

  const audit = await page.eval(`(() => {
    const parse = (str) => { const m = String(str).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(",").map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
    const comp = (fg, bg) => { const a = fg.a + bg.a * (1 - fg.a); if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 }; return { r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a, g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a, b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a, a }; };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const effBg = (el) => { const chain = []; let cur = el; while (cur && cur.nodeType === 1) { const cs = getComputedStyle(cur); const bg = parse(cs.backgroundColor); if (bg && bg.a > 0) chain.push(bg); if (bg && bg.a >= 0.999) break; cur = cur.parentElement; } let out = { r: 255, g: 255, b: 255, a: 1 }; for (let i = chain.length - 1; i >= 0; i--) out = comp(chain[i], out); return out; };
    const sel = (el) => { let s = el.tagName.toLowerCase(); if (el.id) s += "#" + el.id; const cls = typeof el.className === "string" ? el.className.trim() : ""; if (cls) s += "." + cls.split(/\s+/).slice(0, 4).join("."); return s; };
    const low = [];
    for (const el of document.querySelectorAll("h1,h2,h3,h4,p,li,a,span,div,td,th,code,pre,strong,em,button")) {
      const direct = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.nodeValue && /\\S/.test(n.nodeValue));
      if (!direct) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const fg = parse(cs.color); if (!fg) continue;
      const bg = effBg(el);
      const fgC = fg.a < 0.999 ? comp(fg, bg) : fg;
      const l1 = lum(fgC), l2 = lum(bg);
      const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      if (contrast < 3 || fg.a < 0.5) low.push({ sel: sel(el), text: el.textContent.trim().slice(0, 40), color: cs.color, bg: "rgb(" + [bg.r, bg.g, bg.b].map(Math.round).join(",") + ")", contrast: +contrast.toFixed(2), rect: [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] });
      if (low.length >= 25) break;
    }
    return { lowContrast: low };
  })()`);

  const lsInfo = await page.eval(`({
    keys: Object.keys(localStorage),
    appbar: Array.from(document.querySelectorAll(".v-app-bar button, .v-app-bar a, header button, header a")).map((b) => ({ tag: b.tagName, aria: b.getAttribute("aria-label"), cls: String(b.className).slice(0, 70), html: b.outerHTML.slice(0, 220) })).slice(0, 12)
  })`);
  console.log("=== LS/BUTTONS ===");
  console.log(JSON.stringify(lsInfo, null, 2));
  console.log("=== INFO ===");
  console.log(JSON.stringify(info, null, 2));
  console.log("=== DP STATUS ===");
  console.log(JSON.stringify(status && { state: status.state, nativeInfo: status.nativeInfo, stats: status.stats }, null, 2));
  console.log("=== DIAG brightSurfaces ===");
  console.log(JSON.stringify(diag && diag.brightSurfaces ? diag.brightSurfaces.slice(0, 15) : diag, null, 2));
  const chain = await page.eval(`(() => {
    const el = document.querySelector(".v-main .contents p") || document.querySelector(".v-main p");
    if (!el) return { err: "no p" };
    const out = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      out.push({ tag: cur.tagName, cls: String(cur.className).slice(0, 70), bg: cs.backgroundColor, bgImg: cs.backgroundImage.slice(0, 90), color: cs.color, opacity: cs.opacity, inline: cur.getAttribute("style"), attrs: Array.from(cur.attributes).filter(a => a.name.startsWith("data-darkpage")).map(a => a.name) });
      cur = cur.parentElement;
    }
    return out;
  })()`);
  console.log("=== P CHAIN ===");
  console.log(JSON.stringify(chain, null, 2));
  console.log("=== LOW CONTRAST TEXT (contrast<3) ===");
  console.log(JSON.stringify(audit && audit.lowContrast, null, 2));
  console.log("=== FAILED/HTTP>=400 ===");
  console.log(failed.slice(0, 20).join("\n") || "(none)");
  console.log("=== CONSOLE ===");
  console.log(logs.slice(0, 25).join("\n") || "(none)");

  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS, `wiki-${TAG}.png`), Buffer.from(shot.data, "base64"));
  console.log(`screenshot -> tests/screenshots/wiki-${TAG}.png`);

  page.close();
  await sw.eval(`chrome.tabs.remove(${tab.id}).catch(() => {})`);
} catch (e) {
  console.error("DIAG ERROR:", e.message);
} finally {
  if (sw) sw.close();
  cleanup();
}
process.exit(0);
