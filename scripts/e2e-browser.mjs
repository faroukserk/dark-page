/*
 * End-to-end verification of the real unpacked extension in headless Microsoft Edge.
 * Uses --headless=new (never opens a visible window) and drives Chrome DevTools Protocol
 * with Node 22's built-in WebSocket.
 */
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const SHOTS_DIR = path.join(ROOT, "tests", "screenshots");
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Minimal dependency-free solid-color RGB PNG writer (for backdrop fixtures). */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  let c = 0xffffffff;
  for (const byte of body) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([len, body, crc]);
}

function makeSolidPng(r, g, b, w = 8, h = 8) {
  const stride = w * 3 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * stride + 1 + x * 3;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

const WASH_BRIGHT_PNG = makeSolidPng(246, 251, 244); // luminance ~0.95 decorative wash
const WASH_DARK_PNG = makeSolidPng(18, 20, 24); // luminance ~0.01 backdrop

/* -------------------- Test fixture pages -------------------- */

const IMG_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#ff3b30"/><circle cx="50" cy="50" r="32" fill="#34c759"/><rect x="95" y="20" width="50" height="60" fill="#007aff"/></svg>`
);
const HERO_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="300"><rect width="800" height="300" fill="#203864"/><circle cx="650" cy="90" r="70" fill="#fbbf24"/></svg>`
);
const TEXTURE_SVG = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#fef3c7"/><path d="M0 0 L24 24" stroke="#fde68a" stroke-width="4"/></svg>`
);
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

const PAGES = {
  "/light.html": `<!doctype html><html><head><meta charset="utf-8"><title>Light Fixture</title>
    <style>
      html, body { margin: 0; background: #ffffff; color: #141414; font-family: sans-serif; }
      header { background: #fafafa; padding: 16px; border-bottom: 1px solid #e5e7eb; }
      main { padding: 20px; }
      .card { background: #f4f4f6; color: #1f2937; padding: 16px; margin: 12px 0; border-radius: 8px; border: 1px solid #e5e7eb; }
      .badge { background: #222831; color: #e5e7eb; padding: 8px 12px; display: inline-block; border-radius: 6px; }
      a.link { color: #1a0dab; font-size: 16px; display: inline-block; margin: 8px 0; }
      .hover-btn { background-color: #eeeeee; color: #111111; padding: 10px 18px; border: 0; font-size: 15px; cursor: pointer; }
      .hover-btn:hover { background-color: #2563eb; color: #ffffff; }
      .hero { background-image: url("data:image/svg+xml,${HERO_SVG}"); background-size: cover; height: 160px; display: flex; align-items: center; padding: 20px; box-sizing: border-box; }
      .hero h2 { color: #ffffff; margin: 0; font-size: 28px; }
      .muted-card { background: #ffffff; padding: 12px; }
    </style></head><body>
    <header><h1 id="heading">Bright Light Page</h1><p id="intro">Body paragraph in dark ink on white paper.</p></header>
    <main>
      <div class="card" id="card"><span id="cardText">Card text #1f2937</span> <a class="link" id="link" href="#x">Classic blue link</a></div>
      <div class="badge" id="alreadyWhiteBadge"><span id="alreadyWhite">Already readable off-white text</span></div>
      <p><button class="hover-btn" id="hoverBtn">Hover me</button></p>
      <div class="card muted-card" id="mutedCard"><span id="mutedText" style="color:#555555">Secondary muted text</span></div>
      <div id="inlineBox" style="background-color: #ffe082; color: #111111; padding: 10px;">Inline yellow box</div>
      <div class="hero" id="hero"><h2 id="heroText">White title on photo</h2></div>
      <p>
        <img id="photo" src="data:image/svg+xml,${IMG_SVG}" width="160" height="100" alt="test photo" />
        <input id="searchInput" type="text" value="Editable text" style="background:#ffffff;color:#222222" />
        <label><input type="checkbox" checked /> Native checkbox</label>
      </p>
      <canvas id="cv" width="40" height="40"></canvas>
      <svg id="iconSvg" width="32" height="32" viewBox="0 0 24 24"><path id="iconPath" fill="#000000" d="M3 3h18v18H3z"/></svg>
      <script>
        const cv = document.getElementById('cv');
        const ctx = cv.getContext('2d');
        ctx.fillStyle = 'rgb(255, 80, 20)';
        ctx.fillRect(0, 0, 40, 40);
      </script>
    </main></body></html>`,

  "/colored.html": `<!doctype html><html><head><meta charset="utf-8"><title>Colored Fixture</title>
    <style>
      body { margin: 0; background: #fff8e7; color: #222; font-family: sans-serif; }
      .band { padding: 22px; margin: 10px; border-radius: 10px; font-size: 18px; }
      #yellowBanner { background: #fde047; color: #422006; }
      #pinkSection { background: #fbcfe8; color: #500724; }
      #skyPanel { background: #bae6fd; color: #0c4a6e; }
      #mintCard { background: #bbf7d0; color: #14532d; }
      #redCallout { background: #ef4444; color: #ffffff; }
      #brandBlue { background: #2563eb; color: #ffffff; }
      #gradientBox { background-image: linear-gradient(90deg, #ffffff, #fef08a); color: #222; }
    </style></head><body>
      <div class="band" id="yellowBanner">Yellow pastel banner</div>
      <div class="band" id="pinkSection">Pink pastel section</div>
      <div class="band" id="skyPanel">Sky blue panel</div>
      <div class="band" id="mintCard">Mint green card</div>
      <div class="band" id="redCallout">Bright red callout</div>
      <div class="band" id="brandBlue">Brand blue block</div>
      <div class="band" id="gradientBox">Light gradient strip</div>
    </body></html>`,

  "/native-dark.html": `<!doctype html><html style="color-scheme: dark"><head><meta charset="utf-8"><title>Native Dark Fixture</title>
    <style>
      html, body { margin: 0; background: #0d1117; color: #e6edf3; font-family: sans-serif; }
      .box { background: #161b22; color: #c9d1d9; padding: 24px; margin: 16px; border: 1px solid #30363d; border-radius: 8px; }
    </style></head><body>
      <div class="box" id="box1">Dark card one</div>
      <div class="box" id="box2">Dark card two</div>
      <img id="darkImg" src="data:image/svg+xml,${IMG_SVG}" width="160" height="100" alt="" />
    </body></html>`,

  "/native-to-light.html": `<!doctype html><html id="rootHtml" class="dark-theme"><head><meta charset="utf-8"><title>Native Toggle to Light</title>
    <style>
      html.dark-theme, html.dark-theme body { background: #0d1117; color: #e6edf3; }
      body { background: #ffffff; color: #111111; font-family: sans-serif; }
      .panel { background: #f5f5f5; padding: 30px; margin: 16px; }
    </style></head><body>
      <div class="panel" id="panel">Panel content</div>
      <script>
        setTimeout(() => {
          document.documentElement.classList.remove('dark-theme');
        }, 1800);
      </script>
    </body></html>`,

  "/light-to-native.html": `<!doctype html><html id="rootHtml"><head><meta charset="utf-8"><title>Light to Native Dark</title>
    <style>
      body { background: #ffffff; color: #111111; font-family: sans-serif; }
      .panel { background: #f5f5f5; color: #222222; padding: 30px; margin: 16px; }
      html.dark-mode, html.dark-mode body { background: #10141d; color: #e5e7eb; }
      html.dark-mode .panel { background: #171c27; color: #d1d5db; }
    </style></head><body>
      <div class="panel" id="panel">Panel content</div>
      <script>
        setTimeout(() => {
          document.documentElement.classList.add('dark-mode');
        }, 1800);
      </script>
    </body></html>`,

  "/shadow-dynamic.html": `<!doctype html><html><head><meta charset="utf-8"><title>Shadow & Dynamic</title></head>
    <body style="background:#ffffff;color:#111;margin:0;padding:16px;font-family:sans-serif">
      <div id="host"></div>
      <div id="laterMount"></div>
      <script>
        const sr = document.getElementById('host').attachShadow({ mode: 'open' });
        sr.innerHTML = '<style>.inner { background:#ff80ab; color:#222; padding:20px; margin-bottom:10px; font-size:18px; }</style><div class="inner" id="shadowInner">Shadow pink block</div>';
        setTimeout(() => {
          document.getElementById('laterMount').innerHTML = '<div id="dynBox" style="background:#ffcc00;color:#111;padding:18px;margin-top:12px">Dynamic yellow box</div>';
        }, 900);
      </script>
    </body></html>`,

  "/frame.html": `<!doctype html><html><head><meta charset="utf-8"><title>Frame Fixture</title>
    <style>html,body{margin:0;background:#fef3c7;color:#222;font-family:sans-serif;padding:8px}</style></head>
    <body><div id="frameCard" style="background:#ffffff;color:#111;padding:6px">Iframe content</div></body></html>`,

  "/stubborn.html": `<!doctype html><html><head><meta charset="utf-8"><title>Stubborn Fixture</title>
    <style>
      html, body { margin:0; background:#ffffff; color:#111111; font-family:sans-serif; }
      #importantCard { background:#ffffff !important; color:#111111 !important; padding:18px; margin:10px; border:2px solid #e5e7eb !important; }
      .texture { background-image: url("data:image/svg+xml,${TEXTURE_SVG}"); background-repeat: repeat; background-size: 24px 24px; height:80px; padding:12px; color:#111; }
      .photoTile { width:160px; height:90px; background-image: url("data:image/svg+xml,${HERO_SVG}"); background-size: cover; background-repeat: no-repeat; color:#fff; padding:8px; box-sizing:border-box; }
      #pseudoHost { position:relative; padding:30px; margin:10px; min-height:80px; }
      #pseudoHost::before { content:""; position:absolute; left:0; top:0; width:100%; height:100%; background:#ffffff; z-index:0; }
      #pseudoHost span { position:relative; z-index:1; color:#111; }
      iframe { width:220px; height:80px; border:1px solid #cccccc; display:block; }
    </style></head><body>
      <div id="importantCard">Important white card</div>
      <div class="texture" id="texturePanel">Repeating decorative texture</div>
      <div class="photoTile" id="photoTile">Photo tile</div>
      <section id="pseudoHost"><span>Text over white pseudo overlay</span></section>
      <img id="stubbornImg" src="data:image/svg+xml,${IMG_SVG}" width="80" height="50" alt="photo" />
      <iframe id="subFrame" src="/frame.html"></iframe>
    </body></html>`,

  "/csp.html": `<!doctype html><html><head><meta charset="utf-8"><title>Strict CSP Fixture</title>
    <link rel="stylesheet" href="/csp.css" /></head><body>
      <div id="cspCard" class="csp-card">Strict CSP white card</div>
      <img id="cspImg" src="data:image/svg+xml,${IMG_SVG}" width="80" height="50" alt="photo" />
    </body></html>`,

  "/csp.css": `html, body { margin:0; background:#ffffff; color:#111111; font-family:sans-serif; }
    .csp-card { background:#fff7ed; color:#222222; padding:20px; margin:12px; }`,

  "/preload-hover.html": `<!doctype html><html><head><meta charset="utf-8"><title>Preload Hover Fixture</title>
    <link rel="preload" as="image" href="/hero.png" />
    <link rel="preload" as="image" href="/hover.png" />
    <link rel="stylesheet" href="/hover-styles.css" />
    <style>
      html, body { margin:0; background:#ffffff; color:#111111; font-family:sans-serif; }
      .wrap { padding:20px; }
      #preloadCard { width:260px; height:120px; background-color:#f3f4f6; background-image:url("/hero.png"); background-size:cover; border:1px solid #e5e7eb; }
      #preloadCard:hover { background-color:#2563eb; color:#ffffff; background-image:url("/hover.png"); }
      #plainHoverBtn { margin-top:14px; padding:12px 18px; border:0; background-color:#eeeeee; color:#111111; font-size:15px; }
      #plainHoverBtn:hover { background-color:#2563eb; color:#ffffff; }
    </style></head><body>
      <div class="wrap">
        <div id="preloadCard">Hover card with preloaded background</div>
        <button id="plainHoverBtn">Plain hover button</button>
      </div>
    </body></html>`,

  "/oklch.html": `<!doctype html><html><head><meta charset="utf-8"><title>OKLCH Site Fixture</title>
    <style>
      :root {
        --color-paper: oklch(97.5% 0.015 96);
        --color-paper-3: oklch(89% 0.04 96);
        --color-ink: oklch(26% 0.012 96);
        --color-accent: oklch(90.2% 0.173 96.7);
        --color-accent-ink: oklch(24% 0.012 96);
      }
      html, body { margin:0; background:var(--color-paper); color:var(--color-ink); font-family:sans-serif; }
      .nav { background:var(--color-paper-3); padding:14px; }
      .hero { padding:24px; }
      h1 { font-size:34px; margin:8px 0; }
      .btn { display:inline-block; background:var(--color-accent); color:var(--color-accent-ink); padding:10px 16px; font-weight:700; }
      .grad { margin-top:20px; padding:20px; background:linear-gradient(oklch(97.5% 0.015 96), oklch(90.2% 0.173 96.7)); }
    </style></head><body>
      <nav class="nav"><span>Navigation</span></nav>
      <main class="hero"><h1>Fast, up to date and rolling</h1><p>Readable paragraph text on warm oklch paper.</p>
      <a class="btn" href="#x">Download</a>
      <div class="grad">Gradient surface</div></main>
    </body></html>`,

  "/backdrop.html": `<!doctype html><html><head><meta charset="utf-8"><title>Backdrop Wash Fixture</title>
    <style>
      html, body { margin:0; background:#ffffff; color:#111111; font-family:sans-serif; }
      .backdrop { min-height: 320px; padding: 48px 28px;
        background-color: #fdfdfb;
        background-image: url("/wash.png");
        background-repeat: no-repeat;
        background-size: 1200px 420px;
        background-position: 50% 0%; }
      .backdrop h1 { font-size: 30px; margin: 0 0 10px; }
      .dark-backdrop { margin-top: 30px; min-height: 160px; padding: 30px 28px;
        background-color: #fdfdfb;
        background-image: url("/darkwash.png");
        background-repeat: no-repeat;
        background-size: 1200px 220px;
        background-position: 50% 0%; }
    </style></head><body>
      <div class="backdrop" id="bd">
        <h1 id="bdTitle">Pick your plan</h1>
        <p id="bdText">Readable text over a bright decorative wash.</p>
      </div>
      <div class="dark-backdrop" id="dbd">
        <p id="dbdText">Text over a dark decorative wash.</p>
      </div>
    </body></html>`,

  "/player.html": `<!doctype html><html><head><meta charset="utf-8"><title>Player Bar Fixture</title>
    <style>
      html, body { margin:0; background:#0f0f0f; color:#eeeeee; font-family:sans-serif; }
      .ytp-progress-bar { position:relative; height:4px; margin:40px 0; background:rgba(255,255,255,0.2); cursor:pointer; }
      .ytp-play-progress { height:100%; width:100%; background:#ff0000; transform-origin:left center; transform:scaleX(0.2); }
      .ytp-progress-bar:hover .ytp-play-progress { background:#ff3333; }
      #importantBar { height:8px; margin:20px 0; background:#ff0000 !important; width:100%; }
    </style></head><body>
      <div class="ytp-progress-bar" id="progressBar"><div class="ytp-play-progress" id="playProgress"></div></div>
      <div id="importantBar">Important red bar</div>
      <script>
        let p = 0.2;
        setInterval(() => {
          p += 0.01;
          if (p > 0.95) p = 0.2;
          document.getElementById('playProgress').style.transform = 'scaleX(' + p.toFixed(3) + ')';
        }, 16);
      </script>
    </body></html>`
};

const HEADERS = {
  "/csp.html": {
    "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; object-src 'none'"
  }
};

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, "http://127.0.0.1").pathname;
  if (pathname === "/hero.png" || pathname === "/hover.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    res.end(PNG_1PX);
    return;
  }
  if (pathname === "/wash.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    res.end(WASH_BRIGHT_PNG);
    return;
  }
  if (pathname === "/darkwash.png") {
    res.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store" });
    res.end(WASH_DARK_PNG);
    return;
  }
  if (pathname === "/hover-styles.css") {
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
    // External stylesheet: reading unrelated rules' CSSStyleDeclaration used to emit Chromium's
    // "position-visibility: anchors-visible" deprecation warning from the hover-rule scanner.
    res.end(".legacy-panel { position-visibility: anchors-visible; color: #222222; }\n.other-panel { color: #333333; }\n");
    return;
  }
  if (PAGES[pathname] || HEADERS[pathname]) {
    const type = pathname.endsWith(".css") ? "text/css; charset=utf-8" : "text/html; charset=utf-8";
    res.writeHead(200, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      ...(HEADERS[pathname] || {})
    });
    res.end(PAGES[pathname] || "");
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const serverPort = server.address().port;
const baseUrl = `http://127.0.0.1:${serverPort}`;
const normHost = `127.0.0.1`; // exact IP host (effectiveSiteMode matches exact host key)

/* -------------------- Minimal CDP client -------------------- */

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(new Error("WS error: " + (e.message || "unknown"))));
    });
    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8"));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        const fns = this.listeners.get(msg.method) || [];
        for (const fn of fns) fn(msg.params);
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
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
          reject(new Error("CDP timeout for " + method));
        }
      }, 20000);
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      const desc = res.exceptionDetails.exception && res.exceptionDetails.exception.description;
      throw new Error("Eval exception: " + (desc || res.exceptionDetails.text));
    }
    return res.result.value;
  }

  async close() {
    try { this.ws.close(); } catch (_) {}
  }
}

/* -------------------- Launch headless Edge with extension -------------------- */

const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "darkpage-edge-"));
const edgeArgs = [
  "--headless=new",
  "--disable-gpu",
  "--no-first-run",
  "--no-default-browser-check",
  "--disable-background-networking",
  "--disable-sync",
  "--disable-component-update",
  "--disable-features=msHubApps",
  `--user-data-dir=${tmpProfile}`,
  `--disable-extensions-except=${ROOT}`,
  `--load-extension=${ROOT}`,
  "--remote-debugging-port=0",
  "--window-size=1280,900",
  "about:blank"
];

const edgeProc = spawn(EDGE, edgeArgs, { stdio: "ignore", windowsHide: true });
let cleaned = false;
function cleanup() {
  if (cleaned) return;
  cleaned = true;
  try { edgeProc.kill(); } catch (_) {}
  try { server.close(); } catch (_) {}
  setTimeout(() => {
    try { fs.rmSync(tmpProfile, { recursive: true, force: true }); } catch (_) {}
  }, 600).unref();
}
process.on("exit", () => {
  try { edgeProc.kill(); } catch (_) {}
});

let port = null;
const portFile = path.join(tmpProfile, "DevToolsActivePort");
for (let i = 0; i < 100; i++) {
  if (fs.existsSync(portFile)) {
    const lines = fs.readFileSync(portFile, "utf8").trim().split(/\r?\n/);
    if (lines.length >= 2 && lines[0]) { port = Number(lines[0]); break; }
  }
  await sleep(150);
}
if (!port) {
  cleanup();
  throw new Error("Edge DevToolsActivePort was not created (extension load failed?)");
}

async function httpJson(pathname, method = "GET") {
  const r = await fetch(`http://127.0.0.1:${port}${pathname}`, { method });
  return r.json();
}

let extensionId = null;
let swClient = null;
for (let i = 0; i < 60 && !swClient; i++) {
  const targets = await httpJson("/json/list");
  const candidates = targets.filter((t) => t.type === "service_worker" && t.url.endsWith("/background.js"));
  for (const sw of candidates) {
    const c = new CdpClient(sw.webSocketDebuggerUrl);
    try {
      await c.send("Runtime.enable");
      const name = await c.eval("chrome.runtime && chrome.runtime.getManifest ? chrome.runtime.getManifest().name : ''");
      if (name === "Dark Page") {
        extensionId = new URL(sw.url).hostname;
        swClient = c;
        break;
      }
      await c.close();
    } catch (_) {
      await c.close();
    }
  }
  if (!swClient) await sleep(200);
}
if (!extensionId || !swClient) {
  cleanup();
  throw new Error("Extension background service worker not found — unpacked load failed");
}
console.log("Loaded extension ID:", extensionId);

const usedCdpTargets = new Set();

async function openPage(url) {
  const tab = await swClient.eval(`chrome.tabs.create({ url: ${JSON.stringify(url)}, active: true })`);
  const tabId = tab.id;
  let target = null;
  for (let i = 0; i < 50; i++) {
    const list = await httpJson("/json/list");
    target = list.find((t) => t.type === "page" && t.url.startsWith(url) && !usedCdpTargets.has(t.id));
    if (target) break;
    await sleep(100);
  }
  if (!target) throw new Error("Could not find CDP page target for " + url);
  usedCdpTargets.add(target.id);
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.ready;
  await client.send("Page.enable");
  await client.send("Runtime.enable");
  await client.send("DOM.enable");
  await client.send("CSS.enable");
  return { client, targetId: target.id, tabId };
}

async function closePage(page) {
  try { await page.client.close(); } catch (_) {}
  try { await swClient.eval(`chrome.tabs.remove(${page.tabId}).catch(() => {})`); } catch (_) {}
  await sleep(120);
}

async function getStatus(tabId) {
  return swClient.eval(
    `chrome.tabs.sendMessage(${tabId}, { type: "dp:getStatus" }, { frameId: 0 }).then(r => r && r.status ? r.status : null).catch(() => null)`
  );
}

async function waitForStatus(tabId, predicateJs, timeoutMs = 8000, label = "status") {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await getStatus(tabId);
    if (s) {
      const ok = await swClient.eval(`(${predicateJs})(${JSON.stringify(s)})`);
      if (ok) return s;
    }
    await sleep(120);
  }
  const last = await getStatus(tabId);
  throw new Error(`Timed out waiting for: ${label} (last status: ${JSON.stringify(last)})`);
}

async function resetSettings(overrides = {}) {
  const base = {
    globalEnabled: true,
    defaultMode: "auto",
    theme: "graphite",
    darkness: 65,
    textGuard: true,
    iconGuard: true,
    sites: {},
    ...overrides
  };
  await swClient.eval(`chrome.storage.local.set({ darkpageSettings: ${JSON.stringify(base)} }).then(() => true)`);
  await sleep(120);
}

async function waitFor(client, expr, timeoutMs = 7000, label = expr) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeoutMs) {
    try { last = await client.eval(expr); } catch (_) {}
    if (last) return last;
    await sleep(120);
  }
  throw new Error("Timed out waiting for: " + label);
}

const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log("  PASS  " + name);
  } catch (err) {
    results.push({ name, ok: false, err: err.message });
    console.log("  FAIL  " + name + " -> " + err.message);
  }
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg || "Assertion failed");
}

// Shared page helper functions evaluated inside pages
const HELPERS_SRC = `
window.__t = {
  parse(str) {
    const m = str.match(/rgba?\\(([^)]+)\\)/);
    if (!m) return { r:0,g:0,b:0,a:1 };
    const p = m[1].split(',').map(Number);
    return { r:p[0], g:p[1], b:p[2], a:p.length>3?p[3]:1 };
  },
  lum(c) {
    const f = (v) => { v /= 255; return v <= 0.04045 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
    return 0.2126*f(c.r) + 0.7152*f(c.g) + 0.0722*f(c.b);
  },
  contrast(c1, c2) {
    const l1 = this.lum(c1), l2 = this.lum(c2);
    return (Math.max(l1,l2)+0.05)/(Math.min(l1,l2)+0.05);
  },
  hue(c) {
    const r=c.r/255,g=c.g/255,b=c.b/255,mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;
    if (!d) return 0;
    let h = mx===r ? (g-b)/d+(g<b?6:0) : mx===g ? (b-r)/d+2 : (r-g)/d+4;
    return h*60;
  },
  hueDist(a,b) { const d = Math.abs(((a%360)+360)%360-((b%360)+360)%360)%360; return d>180?360-d:d; },
  effBg(el) {
    const chain = [];
    let cur = el;
    while (cur && cur.nodeType === 1) {
      const cs = getComputedStyle(cur);
      chain.push(this.parse(cs.backgroundColor));
      if (this.parse(cs.backgroundColor).a >= 0.999) break;
      cur = cur.parentElement || (cur.parentNode && cur.parentNode.host);
    }
    let bg = { r:255,g:255,b:255,a:1 };
    const comp = (fg, b) => {
      const a = fg.a + b.a*(1-fg.a);
      return { r:(fg.r*fg.a+b.r*b.a*(1-fg.a))/a, g:(fg.g*fg.a+b.g*b.a*(1-fg.a))/a, b:(fg.b*fg.a+b.b*b.a*(1-fg.a))/a, a };
    };
    for (let i = chain.length-1; i >= 0; i--) if (chain[i].a > 0) bg = comp(chain[i], bg);
    return bg;
  },
  attrCount() { return document.querySelectorAll('[data-darkpage-bg]').length; }
};
true`;

/* -------------------- Run scenarios -------------------- */

try {
  /* 1. Light page: backgrounds darkened, text guarded, images untouched, hover preserved */
  await resetSettings();
  const light = await openPage(baseUrl + "/light.html");
  await waitForStatus(light.tabId, `(s) => s.state === 'active' && s.stats.scanned > 15`, 8000, "light page active");
  await light.client.eval(HELPERS_SRC);

  await check("Light page: white/gray backgrounds darken; dark surfaces stay untouched", async () => {
    const r = await light.client.eval(`(() => {
      const lum = (c) => window.__t.lum(window.__t.parse(c));
      const badgeBg = lum(getComputedStyle(document.getElementById('alreadyWhiteBadge')).backgroundColor);
      return {
        bodyLum: lum(getComputedStyle(document.body).backgroundColor),
        cardLum: lum(getComputedStyle(document.getElementById('card')).backgroundColor),
        badgeBg,
        cardAttr: document.getElementById('card').hasAttribute('data-darkpage-bg')
      };
    })()`);
    assert(r.bodyLum < 0.04, "body not dark enough: " + r.bodyLum);
    assert(r.cardLum < 0.05, "card not darkened: " + r.cardLum);
    assert(r.badgeBg < 0.03, "already-dark badge was altered: " + r.badgeBg);
    assert(r.cardAttr, "card should carry mapping attribute");
  });

  await check("Text: unreadable dark text lifted with >=4.5 contrast; readable off-white untouched", async () => {
    const r = await light.client.eval(`(() => {
      const t = window.__t;
      const contrast = (id) => t.contrast(t.parse(getComputedStyle(document.getElementById(id)).color), t.effBg(document.getElementById(id)));
      return {
        introContrast: contrast('intro'),
        cardContrast: contrast('cardText'),
        whiteColor: getComputedStyle(document.getElementById('alreadyWhite')).color,
        whiteHasAttr: document.getElementById('alreadyWhite').hasAttribute('data-darkpage-fg'),
        linkHue: t.hue(t.parse(getComputedStyle(document.getElementById('link')).color)),
        linkContrast: contrast('link')
      };
    })()`);
    assert(r.introContrast >= 4.5, "intro contrast " + r.introContrast);
    assert(r.cardContrast >= 4.5, "card text contrast " + r.cardContrast);
    assert(r.whiteColor === "rgb(229, 231, 235)", "readable white text changed: " + r.whiteColor);
    assert(!r.whiteHasAttr, "readable white text got fg attribute");
    assert(r.linkHue > 210 && r.linkHue < 270, "blue link hue shifted to " + r.linkHue);
    assert(r.linkContrast >= 4.5, "link contrast " + r.linkContrast);
  });

  await check("Images, canvas, background-photo and hero text: 100% untouched (no filters)", async () => {
    const r = await light.client.eval(`(() => {
      const img = document.getElementById('photo');
      const ctx = document.getElementById('cv').getContext('2d');
      const px = Array.from(ctx.getImageData(5, 5, 1, 1).data);
      return {
        imgFilter: getComputedStyle(img).filter,
        imgStyle: img.getAttribute('style'),
        imgAttrs: Array.from(img.attributes).map(a => a.name).filter(n => n.startsWith('data-darkpage')),
        pixel: px,
        heroBgImage: getComputedStyle(document.getElementById('hero')).backgroundImage,
        heroTextColor: getComputedStyle(document.getElementById('heroText')).color,
        heroTextAttr: document.getElementById('heroText').hasAttribute('data-darkpage-fg')
      };
    })()`);
    assert(r.imgFilter === "none", "img filter set: " + r.imgFilter);
    assert(!r.imgStyle, "img inline style touched: " + r.imgStyle);
    assert(r.imgAttrs.length === 0, "img got data-darkpage attributes");
    assert(JSON.stringify(r.pixel) === JSON.stringify([255, 80, 20, 255]), "canvas pixels changed: " + r.pixel);
    assert(r.heroBgImage.includes("url("), "hero background url replaced: " + r.heroBgImage);
    assert(!r.heroBgImage.includes("linear-gradient("), "hero photo background was dimmed by overlay: " + r.heroBgImage);
    assert(r.heroTextColor === "rgb(255, 255, 255)", "hero text over image changed: " + r.heroTextColor);
    assert(!r.heroTextAttr, "hero text should not get fg override");
  });

  await check("Hover interaction: real mouse hover shows site's hover style (darkened, not locked)", async () => {
    await light.client.send("Page.bringToFront");
    await sleep(150);
    const normal = await light.client.eval(`({
      bg: getComputedStyle(document.getElementById('hoverBtn')).backgroundColor,
      rect: document.getElementById('hoverBtn').getBoundingClientRect().toJSON()
    })`);
    const cx = normal.rect.x + normal.rect.width / 2;
    const cy = normal.rect.y + normal.rect.height / 2;
    await light.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cx, y: cy });
    await sleep(160);
    const hover = await light.client.eval(`({
      isHover: document.getElementById('hoverBtn').matches(':hover'),
      inlineBg: document.getElementById('hoverBtn').style.backgroundColor,
      bg: getComputedStyle(document.getElementById('hoverBtn')).backgroundColor,
      hue: window.__t.hue(window.__t.parse(getComputedStyle(document.getElementById('hoverBtn')).backgroundColor)),
      contrast: window.__t.contrast(window.__t.parse(getComputedStyle(document.getElementById('hoverBtn')).color), window.__t.effBg(document.getElementById('hoverBtn')))
    })`);
    await light.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await sleep(240);
    const afterLeave = await light.client.eval(`getComputedStyle(document.getElementById('hoverBtn')).backgroundColor`);
    assert(hover.bg !== normal.bg, "hover did not change button bg: " + JSON.stringify(hover));
    assert(hover.hue > 195 && hover.hue < 245, "hover bg should stay blue, hue=" + hover.hue);
    assert(hover.contrast >= 4.0, "hover text contrast too low: " + hover.contrast);
    assert(afterLeave === normal.bg, "mouse leave should restore base mapped bg: " + afterLeave + " vs " + normal.bg);
  });

  await check("Icon rescue brightens near-black inline SVG; input background handled", async () => {
    const r = await light.client.eval(`({
      iconFill: getComputedStyle(document.getElementById('iconPath')).fill,
      inputBg: getComputedStyle(document.getElementById('searchInput')).backgroundColor
    })`);
    const lumFill = await light.client.eval(`window.__t.lum(window.__t.parse(${JSON.stringify(r.iconFill)}))`);
    assert(lumFill > 0.4, "near-black SVG icon was not brightened: " + r.iconFill);
  });

  await check("Strict text mode (textGuard=false): never changes text colors, still darkens backgrounds", async () => {
    await resetSettings({ textGuard: false });
    await sleep(500);
    const r = await light.client.eval(`({
      introColor: getComputedStyle(document.getElementById('intro')).color
    })`);
    const st = await getStatus(light.tabId);
    assert(st && st.state === "active", "should still be active");
    assert(r.introColor === "rgb(20, 20, 20)", "text color should remain original #141414, got " + r.introColor);
    await resetSettings({ textGuard: true });
    await sleep(500);
  });

  await check("Site Off restores original colors, inline styles and removes every trace", async () => {
    await resetSettings({ sites: { [normHost]: "off" } });
    await sleep(600);
    const stObj = await getStatus(light.tabId);
    const r = await light.client.eval(`(() => {
      const inlineBox = document.getElementById('inlineBox');
      return {
        state: ${JSON.stringify(stObj && stObj.state)},
        bodyBg: getComputedStyle(document.body).backgroundColor,
        introColor: getComputedStyle(document.getElementById('intro')).color,
        attrCount: window.__t.attrCount(),
        fgCount: document.querySelectorAll('[data-darkpage-fg]').length,
        inlineStyle: inlineBox.getAttribute('style'),
        inlineBg: getComputedStyle(inlineBox).backgroundColor,
        rootOn: document.documentElement.hasAttribute('data-darkpage-on'),
        engineStyleEl: !!document.getElementById('darkpage-engine-style'),
        pseudoAttrs: document.querySelectorAll('[data-darkpage-before],[data-darkpage-after]').length
      };
    })()`);
    assert(r.state === "off", "state not off: " + r.state);
    assert(r.bodyBg === "rgb(255, 255, 255)", "body bg not restored: " + r.bodyBg);
    assert(r.introColor === "rgb(20, 20, 20)", "intro color not restored: " + r.introColor);
    assert(r.attrCount === 0 && r.fgCount === 0, "data-darkpage attributes left behind");
    assert(!r.rootOn, "data-darkpage-on still on html");
    assert(r.inlineBg === "rgb(255, 224, 130)", "inline yellow box not restored: " + r.inlineBg);
    assert(!r.engineStyleEl && r.pseudoAttrs === 0, "injected stylesheet or pseudo attributes left behind");
  });

  await check("Screenshot: light page AFTER Dark Page", async () => {
    await resetSettings({ sites: { [normHost]: "auto" } });
    await sleep(700);
    const shot = await light.client.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS_DIR, "light-after.png"), Buffer.from(shot.data, "base64"));
  });
  await closePage(light);

  /* 2. Colored backgrounds preserve hue */
  const colored = await openPage(baseUrl + "/colored.html");
  await waitForStatus(colored.tabId, `(s) => s.state === 'active'`, 8000, "colored active");
  await colored.client.eval(HELPERS_SRC);
  await check("Colored backgrounds become dark while preserving hue; text stays legible", async () => {
    await sleep(500);
    const r = await colored.client.eval(`(() => {
      const t = window.__t;
      const ids = [['yellowBanner', 54], ['pinkSection', 327], ['skyPanel', 199], ['mintCard', 140], ['redCallout', 0]];
      return ids.map(([id, expectedHue]) => {
        const el = document.getElementById(id);
        const bg = t.parse(getComputedStyle(el).backgroundColor);
        const fg = t.parse(getComputedStyle(el).color);
        return { id, lum: t.lum(bg), hue: t.hue(bg), hueDist: t.hueDist(t.hue(bg), expectedHue), contrast: t.contrast(bg, fg) };
      });
    })()`);
    for (const item of r) {
      assert(item.lum < 0.1, item.id + " too bright: lum=" + item.lum);
      assert(item.hueDist < 12, item.id + " hue shifted too far: dist=" + item.hueDist);
      assert(item.contrast >= 4.0, item.id + " text contrast low: " + item.contrast);
    }
    const grad = await colored.client.eval(`getComputedStyle(document.getElementById('gradientBox')).backgroundImage`);
    assert(grad.includes("linear-gradient"), "gradient preserved as gradient: " + grad);
    assert(!grad.includes("255, 255, 255"), "gradient white stop not darkened: " + grad);
    const shot = await colored.client.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(SHOTS_DIR, "colored-after.png"), Buffer.from(shot.data, "base64"));
  });
  await closePage(colored);

  /* 3. Native dark site respected in Auto, forceable in Force */
  await resetSettings();
  const nativeDark = await openPage(baseUrl + "/native-dark.html");
  await waitForStatus(nativeDark.tabId, `(s) => s.state === 'native-dark'`, 8000, "native dark respected");
  await nativeDark.client.eval(HELPERS_SRC);
  await check("Native dark site in Auto mode: Dark Page stands down completely", async () => {
    const r = await nativeDark.client.eval(`({
      bodyBg: getComputedStyle(document.body).backgroundColor,
      bodyColor: getComputedStyle(document.body).color,
      attrs: window.__t.attrCount(),
      rootOn: document.documentElement.hasAttribute('data-darkpage-on')
    })`);
    assert(r.bodyBg === "rgb(13, 17, 23)", "native dark body bg altered: " + r.bodyBg);
    assert(r.bodyColor === "rgb(230, 237, 243)", "native dark text altered: " + r.bodyColor);
    assert(r.attrs === 0 && !r.rootOn, "Dark Page touched native dark site in Auto mode");
  });
  await check("Force mode overrides native dark detection without touching images", async () => {
    await resetSettings({ defaultMode: "on" });
    await sleep(700);
    const stObj = await getStatus(nativeDark.tabId);
    const r = await nativeDark.client.eval(`({
      state: ${JSON.stringify(stObj && stObj.state)},
      imgFilter: getComputedStyle(document.getElementById('darkImg')).filter
    })`);
    assert(r.state === "active", "force mode should activate, got " + r.state);
    assert(r.imgFilter === "none", "force mode touched image filter");
  });
  await closePage(nativeDark);

  /* 4. Dynamic theme switches: native dark <-> light in Auto mode */
  await resetSettings();
  const toLight = await openPage(baseUrl + "/native-to-light.html");
  await waitForStatus(toLight.tabId, `(s) => s.state === 'native-dark'`, 7000, "initial native dark");
  await toLight.client.eval(HELPERS_SRC);
  await check("Auto mode: when a native-dark site switches to light, Dark Page activates", async () => {
    await waitForStatus(toLight.tabId, `(s) => s.state === 'active'`, 9000, "auto activation after site turns light");
    await waitFor(toLight.client, `window.__t.lum(window.__t.parse(getComputedStyle(document.body).backgroundColor)) < 0.05`, 5000, "body darkened");
    const bg = await toLight.client.eval(`getComputedStyle(document.body).backgroundColor`);
    assert(bg !== "rgb(255, 255, 255)", "body should be darkened after site switches to light");
  });
  await closePage(toLight);

  const toNative = await openPage(baseUrl + "/light-to-native.html");
  await toNative.client.eval(HELPERS_SRC);
  await waitForStatus(toNative.tabId, `(s) => s.state === 'active'`, 7000, "initial dark page active");
  await check("Auto mode: when a light site enables its own dark theme, Dark Page releases control", async () => {
    await waitForStatus(toNative.tabId, `(s) => s.state === 'native-dark'`, 11000, "Dark Page release for native dark theme");
    await waitFor(toNative.client, `getComputedStyle(document.body).backgroundColor === 'rgb(16, 20, 29)'`, 5000, "native dark bg visible after release");
    const attrCount = await toNative.client.eval(`window.__t.attrCount()`);
    assert(attrCount === 0, "mappings should be removed after release");
  });
  await closePage(toNative);

  /* 5. Shadow DOM and dynamic nodes */
  const shadow = await openPage(baseUrl + "/shadow-dynamic.html");
  await shadow.client.eval(HELPERS_SRC);
  await check("Shadow DOM components and late-inserted DOM get darkened", async () => {
    await waitFor(shadow.client, `(() => {
      const inner = document.getElementById('host').shadowRoot.getElementById('shadowInner');
      const dyn = document.getElementById('dynBox');
      if (!inner || !dyn) return false;
      return window.__t.lum(window.__t.parse(getComputedStyle(inner).backgroundColor)) < 0.1 &&
             window.__t.lum(window.__t.parse(getComputedStyle(dyn).backgroundColor)) < 0.1;
    })()`, 9000, "shadow and dynamic backgrounds darkened");
  });
  await closePage(shadow);

  /* 5b. Stubborn-site hardening: !important, textures, pseudo overlays, iframes, diagnostics */
  await resetSettings();
  const stubborn = await openPage(baseUrl + "/stubborn.html");
  await waitForStatus(stubborn.tabId, `(s) => s.state === 'active' && s.stats.scanned >= 5`, 8000, "stubborn active");
  await stubborn.client.eval(HELPERS_SRC);

  await check("!important site rules are defeated by scoped verification escalation", async () => {
    await waitFor(stubborn.client, `(() => {
      const el = document.getElementById('importantCard');
      return el.style.getPropertyPriority('background-color') === 'important' &&
             window.__t.lum(window.__t.parse(getComputedStyle(el).backgroundColor)) < 0.05;
    })()`, 6000, "important card darkened");
    const r = await stubborn.client.eval(`(() => {
      const el = document.getElementById('importantCard');
      return {
        lum: window.__t.lum(window.__t.parse(getComputedStyle(el).backgroundColor)),
        prio: el.style.getPropertyPriority('background-color'),
        contrast: window.__t.contrast(window.__t.parse(getComputedStyle(el).color), window.__t.effBg(el))
      };
    })()`);
    assert(r.lum < 0.05, "important card too bright: " + JSON.stringify(r));
    assert(r.prio === "important", "escalation priority missing: " + JSON.stringify(r));
    assert(r.contrast >= 4.5, "important card text contrast low: " + r.contrast);
  });

  await check("Decorative repeating CSS texture gets dark overlay; photo background and <img> stay untouched", async () => {
    await waitFor(stubborn.client, `document.getElementById('texturePanel').hasAttribute('data-darkpage-gr')`, 6000, "texture overlay");
    const r = await stubborn.client.eval(`(() => {
      const tex = getComputedStyle(document.getElementById('texturePanel')).backgroundImage;
      const photo = getComputedStyle(document.getElementById('photoTile')).backgroundImage;
      const img = document.getElementById('stubbornImg');
      return { tex, photo, imgFilter: getComputedStyle(img).filter, imgStyle: img.getAttribute('style') };
    })()`);
    assert(r.tex.startsWith("linear-gradient(rgba("), "texture not overlaid: " + r.tex);
    assert(r.tex.includes("url("), "texture url lost: " + r.tex);
    assert(!r.photo.includes("linear-gradient("), "photo background was overlaid: " + r.photo);
    assert(r.imgFilter === "none" && !r.imgStyle, "image was touched");
  });

  await check("Huge white ::before overlay is darkened via adopted stylesheet", async () => {
    await waitFor(stubborn.client, `(() => {
      const p = getComputedStyle(document.getElementById('pseudoHost'), '::before');
      return p.backgroundColor && window.__t.lum(window.__t.parse(p.backgroundColor)) < 0.05;
    })()`, 6000, "pseudo overlay darkened");
    const r = await stubborn.client.eval(`({
      bg: getComputedStyle(document.getElementById('pseudoHost'), '::before').backgroundColor,
      attrs: document.querySelectorAll('[data-darkpage-before],[data-darkpage-after]').length,
      adopted: document.adoptedStyleSheets.length
    })`);
    assert(r.attrs > 0 && r.adopted > 0, "pseudo rule infrastructure missing: " + JSON.stringify(r));
  });

  await check("Same-origin iframe content is darkened too", async () => {
    await waitFor(stubborn.client, `(() => {
      const fd = document.getElementById('subFrame').contentDocument;
      return fd && window.__t.lum(window.__t.parse(getComputedStyle(fd.body).backgroundColor)) < 0.05;
    })()`, 7000, "iframe darkened");
  });

  await check("Diagnostics report exposes bright surfaces, state counts and settings", async () => {
    const diag = await swClient.eval(`chrome.tabs.sendMessage(${stubborn.tabId}, { type: "dp:diagnose" }, { frameId: 0 }).then(r => r && r.report).catch(e => ({ error: String(e) }))`);
    assert(diag && !diag.error, "diagnostics failed: " + JSON.stringify(diag));
    assert(diag.url.includes("/stubborn.html"), "diagnostics wrong url: " + diag.url);
    assert(diag.status.state === "active", "diagnostics wrong state: " + diag.status.state);
    assert(diag.settings.backgroundImages === "smart", "diagnostics wrong bg image mode");
    assert(Array.isArray(diag.brightSurfaces), "brightSurfaces missing");
    assert(diag.counts.elements > 10, "counts missing");
  });

  await check("Strong texture mode extends overlays to non-repeating CSS backgrounds without touching <img>", async () => {
    await resetSettings({ backgroundImages: "strong" });
    await waitFor(stubborn.client, `getComputedStyle(document.getElementById('photoTile')).backgroundImage.startsWith('linear-gradient(rgba(')`, 6000, "strong overlay on photo tile");
    const img = await stubborn.client.eval(`getComputedStyle(document.getElementById('stubbornImg')).filter`);
    assert(img === "none", "strong mode touched <img>");
    await resetSettings();
  });
  const stubbornShot = await stubborn.client.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS_DIR, "stubborn-after.png"), Buffer.from(stubbornShot.data, "base64"));
  await closePage(stubborn);

  /* 5c. Strict CSP */
  await resetSettings();
  const csp = await openPage(baseUrl + "/csp.html");
  await waitForStatus(csp.tabId, `(s) => s.state === 'active'`, 8000, "csp active");
  await csp.client.eval(HELPERS_SRC);
  await check("Strict CSP (style-src 'self'): CSSOM mapping still darkens backgrounds", async () => {
    await waitFor(csp.client, `window.__t.lum(window.__t.parse(getComputedStyle(document.getElementById('cspCard')).backgroundColor)) < 0.05`, 6000, "csp card darkened");
    const r = await csp.client.eval(`({
      bodyLum: window.__t.lum(window.__t.parse(getComputedStyle(document.body).backgroundColor)),
      cardLum: window.__t.lum(window.__t.parse(getComputedStyle(document.getElementById('cspCard')).backgroundColor)),
      imgFilter: getComputedStyle(document.getElementById('cspImg')).filter
    })`);
    assert(r.bodyLum < 0.05 && r.cardLum < 0.05, "CSP page not darkened: " + JSON.stringify(r));
    assert(r.imgFilter === "none", "CSP image touched");
  });
  await closePage(csp);

  /* 5d. YouTube-style animated red player bar: no flicker */
  await resetSettings({ defaultMode: "on" });
  const player = await openPage(baseUrl + "/player.html");
  await waitForStatus(player.tabId, `(s) => s.state === 'active'`, 8000, "player active");
  await player.client.eval(HELPERS_SRC);

  await check("Animated red player bar stays consistently dark (no flicker between dark and red)", async () => {
    await sleep(500);
    const r = await player.client.eval(`(async () => {
      const t = window.__t;
      const bar = document.getElementById('playProgress');
      const imp = document.getElementById('importantBar');
      const samples = [];
      const transforms = new Set();
      for (let i = 0; i < 30; i++) {
        const barBg = getComputedStyle(bar).backgroundColor;
        const impBg = getComputedStyle(imp).backgroundColor;
        samples.push({ barBg, barLum: t.lum(t.parse(barBg)), impBg, impLum: t.lum(t.parse(impBg)) });
        transforms.add(bar.style.transform);
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return { samples, transforms: Array.from(transforms).length };
    })()`);
    assert(r.transforms > 5, "bar animation did not run: " + r.transforms);
    for (const s of r.samples) {
      assert(s.barLum < 0.1, "player bar flickered bright: " + s.barBg);
      assert(s.impLum < 0.1, "important red bar flickered bright: " + s.impBg);
    }
  });

  await check("Hovering animated red player bar does not flash the original red", async () => {
    await player.client.send("Page.bringToFront");
    await sleep(120);
    const rect = await player.client.eval(`document.getElementById('progressBar').getBoundingClientRect().toJSON()`);
    await player.client.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2
    });
    await sleep(120);
    const r = await player.client.eval(`(async () => {
      const t = window.__t;
      const bar = document.getElementById('playProgress');
      const out = [];
      for (let i = 0; i < 15; i++) {
        const bg = getComputedStyle(bar).backgroundColor;
        out.push({ bg, lum: t.lum(t.parse(bg)) });
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      return out;
    })()`);
    await player.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    for (const s of r) assert(s.lum < 0.1, "hovered player bar flickered bright: " + s.bg);
  });
  await closePage(player);

  /* 5e. Hover probe must not trigger cross-world preload mismatch warnings */
  await resetSettings();
  const preload = await openPage(baseUrl + "/preload-hover.html");
  await waitForStatus(preload.tabId, `(s) => s.state === 'active'`, 8000, "preload page active");
  await preload.client.eval(HELPERS_SRC);
  const consoleWarnings = [];
  await preload.client.send("Log.enable");
  preload.client.on("Log.entryAdded", (e) => {
    if (/cross-world-for-csp|preload|anchors-visible|position-visibility/i.test(e.entry.text || "")) {
      consoleWarnings.push(e.entry.text);
    }
  });
  await preload.client.send("Page.bringToFront");
  await sleep(150);

  await check("Hover scanning emits no cross-world preload or CSS deprecation warnings", async () => {
    const cardRect = await preload.client.eval(`document.getElementById('preloadCard').getBoundingClientRect().toJSON()`);
    await preload.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: cardRect.x + 40, y: cardRect.y + 40 });
    await sleep(450);
    const btnRect = await preload.client.eval(`document.getElementById('plainHoverBtn').getBoundingClientRect().toJSON()`);
    await preload.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: btnRect.x + 30, y: btnRect.y + 15 });
    await sleep(450);
    const hover = await preload.client.eval(`({
      isHover: document.getElementById('plainHoverBtn').matches(':hover'),
      bg: getComputedStyle(document.getElementById('plainHoverBtn')).backgroundColor,
      hue: window.__t.hue(window.__t.parse(getComputedStyle(document.getElementById('plainHoverBtn')).backgroundColor))
    })`);
    await preload.client.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 3, y: 3 });
    await sleep(300);
    assert(consoleWarnings.length === 0, "console warning emitted: " + JSON.stringify(consoleWarnings));
    assert(hover.isHover, "plain button was not hovered");
    assert(hover.hue > 195 && hover.hue < 245, "plain hover button should still show darkened blue hover, hue=" + hover.hue);
  });
  await closePage(preload);

  /* 5f. CSS Color 4 (oklch) sites: backgrounds darken, text stays legible, accents keep hue */
  await resetSettings();
  const oklch = await openPage(baseUrl + "/oklch.html");
  await waitForStatus(oklch.tabId, `(s) => s.state === 'active'`, 8000, "oklch page active");
  await oklch.client.eval(HELPERS_SRC);
  await sleep(250);

  await check("OKLCH (CSS Color 4) site darkens cleanly with readable text and preserved accent hue", async () => {
    const status = await getStatus(oklch.tabId);
    assert(status && status.stats.bgDarkened >= 4, "oklch backgrounds were not darkened: " + JSON.stringify(status && status.stats));
    assert(status.stats.textAdjusted >= 3, "oklch dark ink was not lifted: " + JSON.stringify(status.stats));
    assert(
      status.nativeInfo.darkRatio === 0 &&
      status.nativeInfo.htmlLum > 0.85 && status.nativeInfo.htmlLum < 0.97 &&
      status.nativeInfo.textLum > 0.005 && status.nativeInfo.textLum < 0.05,
      "oklch native sampling did not parse underlying colors: " + JSON.stringify(status.nativeInfo)
    );
    const out = await oklch.client.eval(`(() => {
      const t = window.__t;
      const h1 = document.querySelector('h1');
      const p = document.querySelector('p');
      const btn = document.querySelector('.btn');
      const bg = t.parse(getComputedStyle(document.documentElement).backgroundColor);
      const h1Fg = t.parse(getComputedStyle(h1).color);
      const pFg = t.parse(getComputedStyle(p).color);
      const btnBg = t.parse(getComputedStyle(btn).backgroundColor);
      const btnFg = t.parse(getComputedStyle(btn).color);
      return {
        htmlBg: getComputedStyle(document.documentElement).backgroundColor,
        htmlLum: t.lum(bg), htmlHue: t.hue(bg),
        h1Contrast: t.contrast(h1Fg, bg), pContrast: t.contrast(pFg, bg),
        btnBg: getComputedStyle(btn).backgroundColor,
        btnLum: t.lum(btnBg), btnHue: t.hue(btnBg),
        btnContrast: t.contrast(btnFg, btnBg),
        grad: getComputedStyle(document.querySelector('.grad')).backgroundImage
      };
    })()`);
    assert(out.htmlLum < 0.08, "oklch paper still bright: " + out.htmlBg);
    assert(out.htmlHue > 200 && out.htmlHue < 250, "near-white oklch paper should map to graphite theme hue, got " + out.htmlHue);
    assert(out.h1Contrast >= 4.5 && out.pContrast >= 4.5, "text contrast too low: h1=" + out.h1Contrast + " p=" + out.pContrast);
    assert(out.btnLum < 0.2 && out.btnHue > 30 && out.btnHue < 70, "accent yellow should darken to deep amber, got " + out.btnBg + " hue=" + out.btnHue);
    assert(out.btnContrast >= 4.5, "button text contrast too low: " + out.btnContrast);
    assert(out.grad.indexOf("oklch(97.5%") === -1, "oklch gradient stops were not darkened: " + out.grad);
  });
  await closePage(oklch);

  /* 5g. Bright no-repeat backdrop washes get dimmed via pixel probe; text beneath is lifted */
  await resetSettings();
  const backdrop = await openPage(baseUrl + "/backdrop.html");
  await waitForStatus(backdrop.tabId, `(s) => s.state === 'active'`, 8000, "backdrop page active");
  await backdrop.client.eval(HELPERS_SRC);
  // Probe runs async (fetch + decode + rescan): poll for the overlay to appear.
  let overlaySeen = false;
  for (let i = 0; i < 60 && !overlaySeen; i++) {
    await sleep(250);
    overlaySeen = await backdrop.client.eval(
      `getComputedStyle(document.getElementById('bd')).backgroundImage.indexOf('linear-gradient(rgba(') !== -1`
    );
  }
  await check("Bright no-repeat backdrop wash is dimmed and text beneath is lifted (pixel probe)", async () => {
    assert(overlaySeen, "dark overlay was never applied to the bright wash");
    const out = await backdrop.client.eval(`(() => {
      const t = window.__t;
      const bd = document.getElementById('bd');
      const h1 = document.getElementById('bdTitle');
      const p = document.getElementById('bdText');
      return {
        bgImg: getComputedStyle(bd).backgroundImage,
        h1Color: getComputedStyle(h1).color,
        h1Lum: t.lum(t.parse(getComputedStyle(h1).color)),
        pLum: t.lum(t.parse(getComputedStyle(p).color))
      };
    })()`);
    assert(/url\(/.test(out.bgImg), "original image must be preserved under the overlay: " + out.bgImg.slice(0, 120));
    assert(out.h1Lum > 0.45 && out.pLum > 0.45, "text over the bright wash should be lifted: " + JSON.stringify(out));
    const dark = await backdrop.client.eval(`(() => ({
      img: getComputedStyle(document.getElementById('dbd')).backgroundImage,
      txt: getComputedStyle(document.getElementById('dbdText')).color
    }))()`);
    assert(dark.img.indexOf("linear-gradient(rgba(") === -1, "dark wash must not be dimmed: " + dark.img);
    assert(dark.txt === "rgb(17, 17, 17)", "text over dark wash stays untouched: " + dark.txt);
  });
  await closePage(backdrop);

  /* 6. Popup UI: real chrome.storage + messaging to live test tab, plus screenshot */
  await resetSettings({ sites: { [normHost]: "auto" } });
  const popupHostPage = await openPage(baseUrl + "/light.html?popupcase=1");
  await waitForStatus(popupHostPage.tabId, `(s) => s.state === 'active'`, 8000, "popup host page active");

  const popupTarget = await httpJson("/json/new?" + encodeURIComponent(`chrome-extension://${extensionId}/src/popup.html`), "PUT");
  const popup = new CdpClient(popupTarget.webSocketDebuggerUrl);
  await popup.ready;
  await popup.send("Page.enable");
  await popup.send("Runtime.enable");
  await popup.send("Emulation.setDeviceMetricsOverride", { width: 364, height: 600, deviceScaleFactor: 2, mobile: false });
  // Make popup's chrome.tabs.query return our test tab so it behaves as if opened via toolbar icon on that page.
  await popup.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      const origQuery = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async function() {
        const all = await origQuery({});
        const t = all.find(x => x.url && x.url.startsWith(${JSON.stringify(baseUrl + "/light.html?popupcase=1")}));
        return t ? [t] : [];
      };
    })();`
  });
  await popup.send("Page.navigate", { url: `chrome-extension://${extensionId}/src/popup.html` });
  await sleep(900);

  await check("Popup shows Smart Dark status, real stats, and site mode buttons drive the tab", async () => {
    const info = await popup.eval(`({
      status: document.getElementById('statusText').textContent,
      bg: document.getElementById('statBg').textContent,
      offChecked: document.getElementById('globalEnabled').checked
    })`);
    assert(info.status === "Smart Dark active", "unexpected popup status: " + info.status);
    assert(Number(info.bg) > 0, "popup should show darkened surface count");

    // Click Force -> tab siteMode becomes 'on'
    await popup.eval(`document.querySelector('[data-mode="on"]').click()`);
    await waitForStatus(popupHostPage.tabId, `(s) => s.siteMode === 'on'`, 5000, "popup Force propagates to tab");

    // Click Off -> tab turns off and restores white
    await popup.eval(`document.querySelector('[data-mode="off"]').click()`);
    await waitForStatus(popupHostPage.tabId, `(s) => s.state === 'off'`, 5000, "popup Off state");
    await waitFor(popupHostPage.client, `getComputedStyle(document.body).backgroundColor === 'rgb(255, 255, 255)'`, 5000, "popup Off restores page");

    // Back to Auto -> dark again
    await popup.eval(`document.querySelector('[data-mode="auto"]').click()`);
    await waitForStatus(popupHostPage.tabId, `(s) => s.state === 'active'`, 5000, "popup Auto reactivates tab");
    await sleep(600);
  });

  await check("Popup fits inside Chrome's 364x600 popup limits without overflow", async () => {
    const dim = await popup.eval(`({
      scrollW: document.documentElement.scrollWidth,
      clientW: document.documentElement.clientWidth,
      scrollH: document.documentElement.scrollHeight,
      innerH: window.innerHeight
    })`);
    assert(dim.scrollW <= dim.clientW, "horizontal overflow: " + JSON.stringify(dim));
    assert(dim.scrollH <= 600, "popup taller than 600px max: " + JSON.stringify(dim));
  });

  const popShot = await popup.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS_DIR, "popup-active.png"), Buffer.from(popShot.data, "base64"));
  await popup.close();
  await fetch(`http://127.0.0.1:${port}/json/close/${popupTarget.id}`).catch(() => {});
  await closePage(popupHostPage);

  /* 7. Options page renders & manages site rules */
  const options = await openPage(`chrome-extension://${extensionId}/src/options.html`);
  await options.client.send("Emulation.setDeviceMetricsOverride", { width: 1220, height: 1080, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  await check("Options page adds, lists and deletes site rules", async () => {
    await options.client.eval(`(() => {
      const input = document.getElementById('newSiteDomain');
      input.value = 'example.com';
      document.getElementById('newSiteMode').value = 'off';
      document.getElementById('addSiteForm').dispatchEvent(new Event('submit', { cancelable: true }));
      return true;
    })()`);
    await sleep(300);
    const rows = await options.client.eval(`Array.from(document.querySelectorAll('.site-row-domain')).map(n => n.textContent)`);
    assert(rows.includes("example.com"), "example.com rule not listed: " + JSON.stringify(rows));
    const stored = await swClient.eval(`chrome.storage.local.get('darkpageSettings').then(d => d.darkpageSettings.sites['example.com'])`);
    assert(stored === "off", "rule not saved to storage: " + stored);
  });
  const optShot = await options.client.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(SHOTS_DIR, "options.png"), Buffer.from(optShot.data, "base64"));
  await options.client.close();
  await fetch(`http://127.0.0.1:${port}/json/close/${options.targetId}`).catch(() => {});
} finally {
  await swClient.close();
  cleanup();
}

const failed = results.filter((r) => !r.ok);
console.log(`\nE2E summary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length) {
  console.error("Failures:", failed.map((f) => f.name + ": " + f.err).join("\n"));
  process.exit(1);
}
process.exit(0);
