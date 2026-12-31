/*
 * Reproduces the Chromium "preload ... cross-world-for-csp resource mismatch" console warning
 * triggered by content-script style probes on hovered elements with preloaded background images.
 */
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 1x1 transparent PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Preload Fixture</title>
<link rel="stylesheet" href="/styles.css" />
<link rel="preload" as="image" href="/hero.png" />
<link rel="preload" as="image" href="/hover.png" />
<style>
  html, body { margin:0; background:#ffffff; color:#111; font-family:sans-serif; }
  .wrap { padding:20px; }
  #card { width:260px; height:160px; background-color:#f3f4f6; background-image:url("/hero.png"); background-size:cover; border:1px solid #e5e7eb; }
  #card:hover { background-color:#2563eb; color:#fff; background-image:url("/hover.png"); }
  .tile { width:200px; height:120px; margin-top:14px; background-image:url("/hero.png"); background-size:cover; }
  .tile:hover { background-color:#ef4444; }
  #plainBtn { margin-top:14px; padding:12px 18px; border:0; background-color:#eeeeee; color:#111111; font-size:15px; }
  #plainBtn:hover { background-color:#2563eb; color:#ffffff; }
</style></head><body>
  <div class="wrap">
    <div id="card" style="color:#111111">Hover card with preloaded background</div>
    <div class="tile" id="tile" style="background-color:#fafafa">Tile</div>
    <button id="plainBtn">Plain hover button</button>
  </div>
</body></html>`;

const server = http.createServer((req, res) => {
  const p = new URL(req.url, "http://127.0.0.1").pathname;
  if (p === "/preload.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(HTML);
    return;
  }
  if (p === "/styles.css") {
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
    res.end(".legacy { position-visibility: anchors-visible; color: #222; }\n.other { color: #333; }\n");
    return;
  }
  if (p === "/hero.png" || p === "/hover.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    res.end(PNG);
    return;
  }
  res.writeHead(404);
  res.end("nf");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", () => res());
      this.ws.addEventListener("error", (e) => rej(new Error("WS error " + (e.message || ""))));
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        for (const fn of this.listeners.get(msg.method) || []) fn(msg.params);
      }
    });
  }
  on(m, fn) {
    if (!this.listeners.has(m)) this.listeners.set(m, []);
    this.listeners.get(m).push(fn);
  }
  async send(method, params = {}) {
    await this.ready;
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error("CDP timeout " + method));
        }
      }, 15000);
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + " " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description));
    return r.result.value;
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "dp-repro-"));
const edgeProc = spawn(EDGE, [
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--disable-background-networking", "--disable-sync", "--disable-component-update",
  `--user-data-dir=${tmpProfile}`,
  `--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`,
  "--remote-debugging-port=0", "--window-size=1280,900", "about:blank"
], { stdio: "ignore", windowsHide: true });

function cleanup() {
  try { edgeProc.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  setTimeout(() => { try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (_) {} }, 500).unref();
}
process.on("exit", () => { try { edgeProc.kill(); } catch (_) {} });

let port = null;
const portFile = path.join(tmpProfile, "DevToolsActivePort");
for (let i = 0; i < 100; i++) {
  if (fs.existsSync(portFile)) {
    const lines = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
    if (lines.length >= 2 && lines[0]) { port = Number(lines[0]); break; }
  }
  await sleep(150);
}
if (!port) { cleanup(); throw new Error("no devtools port"); }
const httpJson = async (p, method = "GET") => (await fetch(`http://127.0.0.1:${port}${p}`, { method })).json();

let sw = null;
for (let i = 0; i < 60 && !sw; i++) {
  const list = await httpJson("/json/list");
  for (const t of list.filter((x) => x.type === "service_worker" && x.url.endsWith("/background.js"))) {
    const c = new Cdp(t.webSocketDebuggerUrl);
    try {
      await c.send("Runtime.enable");
      const name = await c.eval("chrome.runtime.getManifest().name");
      if (name === "Dark Page") { sw = c; break; }
      c.close();
    } catch (_) { c.close(); }
  }
  if (!sw) await sleep(200);
}
if (!sw) { cleanup(); throw new Error("extension SW not found"); }

const tab = await sw.eval(`chrome.tabs.create({ url: ${JSON.stringify(baseUrl + "/preload.html")}, active: true })`);
let target = null;
for (let i = 0; i < 50; i++) {
  const list = await httpJson("/json/list");
  target = list.find((t) => t.type === "page" && t.url.startsWith(baseUrl));
  if (target) break;
  await sleep(100);
}
if (!target) { cleanup(); throw new Error("page target not found"); }
const page = new Cdp(target.webSocketDebuggerUrl);
await page.ready;
const logs = [];
await page.send("Runtime.enable");
await page.send("Log.enable");
await page.send("Page.enable");
page.on("Log.entryAdded", (e) => logs.push(`[Log ${e.entry.level}/${e.entry.source}] ${e.entry.text}`));
page.on("Runtime.consoleAPICalled", (e) => {
  const text = (e.args || []).map((a) => a.value || a.description || "").join(" ");
  if (/preload|cross-world|dp-dbg|anchors-visible/i.test(text)) logs.push(`[console.${e.type}] ${text}`);
});
await sleep(1200);
await page.send("Page.bringToFront");
await sleep(200);

const rect = await page.eval(`document.getElementById('card').getBoundingClientRect().toJSON()`);
if (!process.env.NO_HOVER) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x + 40, y: rect.y + 40 });
await sleep(400);
const rect2 = await page.eval(`document.getElementById('tile').getBoundingClientRect().toJSON()`);
if (!process.env.NO_HOVER) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect2.x + 40, y: rect2.y + 40 });
await sleep(400);
if (!process.env.NO_HOVER) {
  const rect3 = await page.eval(`document.getElementById('plainBtn').getBoundingClientRect().toJSON()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect3.x + 20, y: rect3.y + 12 });
  await sleep(400);
}
await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
await sleep(400);

const status = await sw.eval(`chrome.tabs.sendMessage(${tab.id}, { type: "dp:getStatus" }, { frameId: 0 }).then(r => r && r.status).catch(e => ({ error: String(e) }))`);
console.log("STATUS:", JSON.stringify(status && { state: status.state, stats: status.stats }));
console.log("LOGS:", logs.length ? "\n" + logs.join("\n") : "(none)");

page.close();
await sw.eval(`chrome.tabs.remove(${tab.id}).catch(() => {})`);
sw.close();
cleanup();
process.exit(0);
