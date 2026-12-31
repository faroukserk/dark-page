/*
 * Build per-browser deliverables for a Dark Page release.
 * Usage: node scripts/package.mjs 1.1.4
 *
 * Produces, for version X.Y.Z:
 *   Dark-Page-X.Y.Z/                     unpacked runtime folder
 *   Dark-Page-X.Y.Z.zip                  universal Chromium ZIP
 *   Dark-Page-X.Y.Z-<Browser>.zip        per-browser unpacked ZIP + INSTALL.txt
 *   Dark-Page-X.Y.Z-<Browser>.crx        signed CRX3 (keys in .keys/, gitignored)
 *   Dark-Page-X.Y.Z-Firefox.xpi          Firefox WebExtension with gecko.id
 * Also refreshes the local unpacked folder Dark-Page-v1.1.1/ in place, which is
 * the path loaded by Chrome's developer profile.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(VERSION || "")) {
  console.error("Usage: node scripts/package.mjs <version>, e.g. 1.1.4");
  process.exit(1);
}
const TAG = "v" + VERSION;
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const RUNTIME_FILES = [
  "manifest.json",
  "background.js",
  "icons/icon16.png",
  "icons/icon32.png",
  "icons/icon48.png",
  "icons/icon128.png",
  "src/core.js",
  "src/content.js",
  "src/popup.html",
  "src/popup.css",
  "src/popup.js",
  "src/options.html",
  "src/options.css",
  "src/options.js"
];

const BROWSERS = [
  { name: "Chrome", min: "Chrome 120+", ext: "chrome://extensions" },
  { name: "Edge", min: "Edge 120+", ext: "edge://extensions" },
  { name: "Brave", min: "Brave 1.60+", ext: "brave://extensions" },
  { name: "Opera", min: "Opera 106+", ext: "opera://extensions" },
  { name: "Vivaldi", min: "Vivaldi 6.5+", ext: "vivaldi://extensions" }
];

function installText(browser) {
  return (
    `Dark Page ${VERSION} - ${browser.name} edition\n` +
    "=".repeat("Dark Page ".length + VERSION.length + 3 + browser.name.length + 8) + "\n\n" +
    `Requires: ${browser.min}\n\n` +
    "Install:\n" +
    "1. Extract this ZIP to a folder.\n" +
    `2. Open ${browser.ext}\n` +
    "3. Enable Developer mode, then click Load unpacked.\n" +
    "4. Select the extracted folder (the one containing manifest.json).\n\n" +
    "Do not load the .zip file directly and do not select the parent folder.\n" +
    "To update later: click Reload on the Dark Page extension card, then refresh your tabs.\n\n" +
    "Full guide: https://github.com/faroukserk/dark-page#readme\n" +
    "Author: Farouk Serkini (https://ko-fi.com/faroukserkini)\n"
  );
}

// Bump root manifest version.
const manifestPath = path.join(ROOT, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
manifest.version = VERSION;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

// Create clean unpacked folder.
const folder = path.join(ROOT, `Dark-Page-v${VERSION}`);
fs.rmSync(folder, { recursive: true, force: true });
for (const rel of RUNTIME_FILES) {
  const dst = path.join(folder, rel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(path.join(ROOT, rel), dst);
}

// Refresh the Chrome-loaded local unpacked folder in place (preserves its extension ID).
const localChrome = path.join(ROOT, "Dark-Page-v1.1.1");
if (fs.existsSync(localChrome)) {
  for (const rel of RUNTIME_FILES) {
    const dst = path.join(localChrome, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), dst);
  }
  console.log("Refreshed local unpacked folder:", localChrome);
}

function makeZip(zipPath, entries) {
  const script =
    "import sys,zipfile,json\n" +
    "dest=sys.argv[1]; items=json.loads(sys.argv[2])\n" +
    "with zipfile.ZipFile(dest,'w',zipfile.ZIP_DEFLATED) as z:\n" +
    "  for it in items:\n" +
    "    if it.get('src'): z.write(it['src'], it['name'])\n" +
    "    else: z.writestr(it['name'], it['data'])\n";
  const items = entries.map((e) =>
    e.data != null ? { name: e.name, data: e.data } : { src: e.src, name: e.name }
  );
  const r = spawnSync("python", ["-c", script, zipPath, JSON.stringify(items)], {
    cwd: ROOT,
    encoding: "utf8"
  });
  if (r.status !== 0) throw new Error("zip failed: " + zipPath + "\n" + r.stderr);
}

const baseEntries = () => RUNTIME_FILES.map((rel) => ({ src: path.join(folder, rel), name: rel }));

// Universal Chromium ZIP.
makeZip(path.join(ROOT, `Dark-Page-v${VERSION}.zip`), baseEntries());

// Per-browser unpacked ZIPs + signed CRX3.
for (const b of BROWSERS) {
  const zipPath = path.join(ROOT, `Dark-Page-v${VERSION}-${b.name}.zip`);
  makeZip(zipPath, [...baseEntries(), { name: "INSTALL.txt", data: installText(b) }]);

  const packDir = path.join(ROOT, `.pack-${b.name}`);
  fs.rmSync(packDir, { recursive: true, force: true });
  for (const rel of RUNTIME_FILES) {
    const dst = path.join(packDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(ROOT, rel), dst);
  }
  const key = path.join(ROOT, ".keys", `${b.name}.pem`);
  if (fs.existsSync(key)) {
    const r = spawnSync(
      EDGE,
      ["--headless=new", "--disable-gpu", "--no-first-run", `--pack-extension=${packDir}`, `--pack-extension-key=${key}`],
      { cwd: ROOT, encoding: "utf8", timeout: 60000 }
    );
    const produced = packDir + ".crx";
    if (r.status !== 0 || !fs.existsSync(produced)) {
      console.error(`CRX packing failed for ${b.name}:`, r.stderr || r.stdout);
    } else {
      fs.renameSync(produced, path.join(ROOT, `Dark-Page-v${VERSION}-${b.name}.crx`));
      console.log("Packed CRX:", b.name);
    }
  }
  fs.rmSync(packDir, { recursive: true, force: true });
}

// Firefox XPI.
const ffManifest = JSON.parse(JSON.stringify(manifest));
ffManifest.browser_specific_settings = {
  gecko: { id: "dark-page@faroukserkini", strict_min_version: "109.0" }
};
makeZip(path.join(ROOT, `Dark-Page-v${VERSION}-Firefox.xpi`), [
  ...baseEntries().filter((e) => e.name !== "manifest.json"),
  { name: "manifest.json", data: JSON.stringify(ffManifest, null, 2) + "\n" }
]);

console.log(`Done: ${TAG} packages built.`);
