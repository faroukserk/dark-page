import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mode = process.argv[2] || "headless-ua";
const url = process.argv[3] || "https://www.indexxx.com/";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dp-cf-"));
const args = [
  "--no-first-run", "--no-default-browser-check",
  "--lang=en-US", "--accept-lang=en-US,en",
  "--blink-settings=imagesEnabled=false", "--mute-audio",
  `--user-data-dir=${tmp}`, "--remote-debugging-port=0", "--window-size=1366,900",
  "--disable-features=msEdgeSidebarV2,msHubApps"
];
if (mode === "headless-ua") args.unshift("--headless=new", "--disable-gpu", `--user-agent=${UA}`);
else if (mode === "headless") args.unshift("--headless=new", "--disable-gpu");
else { args.push("--window-position=-32000,-32000"); if (mode === "offscreen-ua") args.push(`--user-agent=${UA}`); }

const proc = spawn("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", [...args, "about:blank"], { stdio: "ignore", windowsHide: true });

try {
  const pf = path.join(tmp, "DevToolsActivePort");
  let port = 0;
  for (let i = 0; i < 120 && !port; i++) {
    if (fs.existsSync(pf)) { const l = fs.readFileSync(pf, "utf8").trim().split(/\r?\n/); if (l[0]) port = Number(l[0]); }
    if (!port) await sleep(150);
  }
  const t = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: "PUT" })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 1;
  const pend = new Map();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res) => { const i = id++; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Runtime.enable");
  await send("Page.enable");
  for (const sec of [6, 10, 15, 20, 25]) {
    await sleep(5000);
    const r = await send("Runtime.evaluate", {
      expression: "JSON.stringify({title:document.title,url:location.href,ua:navigator.userAgent,text:(document.body?document.body.innerText:'').slice(0,160),len:document.documentElement.outerHTML.length})",
      returnByValue: true
    });
    console.log(sec + "s:", r.result && r.result.result ? r.result.result.value : JSON.stringify(r).slice(0, 300));
    try {
      const val = JSON.parse(r.result.result.value);
      if (val.title && !/just a moment/i.test(val.title)) break;
    } catch (_) {}
  }
  ws.close();
} catch (e) {
  console.error("ERR", e.message);
}
proc.kill();
setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {} process.exit(0); }, 500);
