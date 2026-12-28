/*
 * Diagnostic tool: loads Dark Page in headless Edge (images disabled, no visible window),
 * opens a URL, and reports what is still bright and why.
 * Usage: node scripts/diagnose-site.mjs <url> [waitMs]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const targetUrl = process.argv[2] || "https://www.indexxx.com/";
const waitMs = Number(process.argv[3] || 9000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 1;
    this.pending = new Map();
    this.events = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(new Error("ws error")));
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
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error("timeout " + method)); } }, 25000);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-diag-"));
const proc = spawn(EDGE, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-sync", "--disable-component-update",
  "--blink-settings=imagesEnabled=false", "--mute-audio",
  `--user-data-dir=${tmp}`, `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
  "--remote-debugging-port=0", "--window-size=1366,900", "about:blank"
], { stdio: "ignore", windowsHide: true });

let sw = null;
let extId = null;
try {
  const pf = path.join(tmp, "DevToolsActivePort");
  let port = 0;
  for (let i = 0; i < 100 && !port; i++) {
    if (fs.existsSync(pf)) { const l = fs.readFileSync(pf, "utf8").trim().split(/\r?\n/); if (l[0]) port = Number(l[0]); }
    if (!port) await sleep(150);
  }
  if (!port) throw new Error("no devtools port");
  const list = async () => (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  for (let i = 0; i < 60 && !sw; i++) {
    for (const t of await list()) {
      if (t.type !== "service_worker" || !t.url.endsWith("/background.js")) continue;
      const c = new Cdp(t.webSocketDebuggerUrl);
      try {
        await c.send("Runtime.enable");
        const name = await c.eval("chrome.runtime.getManifest().name");
        if (name === "Dark Page") { sw = c; extId = new URL(t.url).hostname; break; }
        c.close();
      } catch (_) { c.close(); }
    }
    if (!sw) await sleep(200);
  }
  if (!sw) throw new Error("extension SW not found");
  console.log("Extension loaded:", extId);

  // Open target tab
  const tab = await sw.eval(`chrome.tabs.create({ url: "about:blank", active: true })`);
  const tabId = tab.id;
  await sleep(300);
  let pageTarget = null;
  for (let i = 0; i < 40 && !pageTarget; i++) {
    pageTarget = (await list()).find((t) => t.type === "page" && t.url === "about:blank");
    if (!pageTarget) await sleep(100);
  }
  if (!pageTarget) throw new Error("page target not found");
  const page = new Cdp(pageTarget.webSocketDebuggerUrl);
  await page.ready;
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  const nav = await page.send("Page.navigate", { url: targetUrl });
  console.log("navigate:", JSON.stringify(nav));
  await sleep(waitMs);

  const info = await page.eval(`(() => {
    const de = document.documentElement;
    const out = {
      title: document.title,
      url: location.href,
      readyState: document.readyState,
      htmlBg: getComputedStyle(de).backgroundColor,
      htmlBgImg: getComputedStyle(de).backgroundImage,
      bodyBg: document.body ? getComputedStyle(document.body).backgroundColor : null,
      bodyBgImg: document.body ? getComputedStyle(document.body).backgroundImage : null,
      bodyColor: document.body ? getComputedStyle(document.body).color : null,
      bodyClass: document.body ? document.body.className : null,
      htmlClass: de.className,
      bodyStyleAttr: document.body ? document.body.getAttribute('style') : null,
      elementCount: document.querySelectorAll('*').length,
      bgAttrs: document.querySelectorAll('[data-darkpage-bg]').length,
      fgAttrs: document.querySelectorAll('[data-darkpage-fg]').length,
      rootOn: de.hasAttribute('data-darkpage-on'),
      styleEl: (document.getElementById('darkpage-engine-style') || {}).textContent || null,
      iframes: Array.from(document.querySelectorAll('iframe')).map(f => ({ src: f.src, id: f.id, cls: f.className, w: f.clientWidth, h: f.clientHeight })),
      shadowHosts: Array.from(document.querySelectorAll('*')).filter(e => e.shadowRoot).length,
      bodyTextSample: (document.body ? document.body.innerText : '').slice(0, 300)
    };
    return out;
  })()`);
  console.log("PAGE INFO:", JSON.stringify(info, null, 2));

  // Extension live status
  const status = await sw.eval(`chrome.tabs.sendMessage(${tabId}, { type: "dp:getStatus" }, { frameId: 0 }).then(r => r && r.status).catch(e => ({ error: String(e) }))`);
  console.log("DP STATUS:", JSON.stringify(status, null, 2));

  // Find bright visible areas still showing
  const bright = await page.eval(`(() => {
    const parse = (s) => { const m = String(s).match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r:p[0], g:p[1], b:p[2], a:p.length>3?p[3]:1 }; };
    const lum = (c) => { if (!c) return 1; const f = v => { v/=255; return v<=0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055,2.4); }; return 0.2126*f(c.r)+0.7152*f(c.g)+0.0722*f(c.b); };
    const comp = (fg, bg) => { const a = fg.a + bg.a*(1-fg.a); return { r:(fg.r*fg.a+bg.r*bg.a*(1-fg.a))/a, g:(fg.g*fg.a+bg.g*bg.a*(1-fg.a))/a, b:(fg.b*fg.a+bg.b*bg.a*(1-fg.a))/a, a }; };
    const effBg = (el) => {
      const chain = []; let cur = el;
      while (cur && cur.nodeType === 1) { const c = parse(getComputedStyle(cur).backgroundColor); if (c) chain.push(c); if (c && c.a >= 0.999) break; cur = cur.parentElement; }
      let bg = { r:255,g:255,b:255,a:1 };
      for (let i = chain.length-1; i>=0; i--) if (chain[i].a > 0) bg = comp(chain[i], bg);
      return bg;
    };
    const vw = innerWidth, vh = innerHeight;
    const rows = [];
    for (const el of document.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      const area = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      if (area < 2500) continue;
      const bg = parse(cs.backgroundColor);
      if (!bg || bg.a < 0.15) continue;
      const eff = effBg(el);
      const L = lum(eff);
      if (L > 0.22) {
        rows.push({
          tag: el.tagName, id: el.id, cls: String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).slice(0, 90),
          area: Math.round(area), bg: cs.backgroundColor, effLum: +L.toFixed(3), bgImg: (cs.backgroundImage || 'none').slice(0, 90),
          inlineBg: el.style.getPropertyValue('background-color'), inlinePrio: el.style.getPropertyPriority('background-color'),
          attr: el.getAttribute('data-darkpage-bg'), pos: cs.position, z: cs.zIndex
        });
      }
    }
    rows.sort((a,b) => b.area - a.area);
    return rows.slice(0, 35);
  })()`);
  console.log("BRIGHT VISIBLE SURFACES (top 35):");
  for (const r of bright) console.log(" ", JSON.stringify(r));

  const cssInfo = await page.eval(`(() => {
    const res = { sheets: 0, inaccessible: 0, importantBgRules: 0, bodyRules: [], htmlRules: [], bodyImg: [], samples: [] };
    for (const sh of Array.from(document.styleSheets)) {
      res.sheets++;
      let rules; try { rules = sh.cssRules; } catch (e) { res.inaccessible++; continue; }
      for (const rule of Array.from(rules || [])) {
        const t = rule.cssText || '';
        if (rule.selectorText && /(^|,|\\s)(html|body)(\\s|,|$|\\{|:)/.test(rule.selectorText) && rule.style && (rule.style.background || rule.style.backgroundColor || rule.style.backgroundImage)) {
          if (res.bodyRules.length < 12) res.bodyRules.push(t.slice(0, 300));
        }
        if (rule.style && (rule.style.getPropertyValue('background-color') || rule.style.getPropertyValue('background'))) {
          if (rule.style.getPropertyPriority('background-color') === 'important' || rule.style.getPropertyPriority('background') === 'important') {
            res.importantBgRules++;
            if (res.samples.length < 8) res.samples.push(t.slice(0, 220));
          }
        }
        if (rule.cssText && /!important/.test(rule.cssText) && /background(-image)?\\s*:[^;]*url\\(/.test(rule.cssText) && res.bodyImg.length < 8) {
          res.bodyImg.push(t.slice(0, 220));
        }
      }
    }
    return res;
  })()`);
  console.log("CSS INFO:", JSON.stringify(cssInfo, null, 2));
} catch (e) {
  console.error("DIAG ERROR:", e.stack || e.message);
} finally {
  try { sw && sw.close(); } catch (_) {}
  try { proc.kill(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} process.exit(0); }, 500);
}
