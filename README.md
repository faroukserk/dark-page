# Dark Page

Smart dark mode for the web. Dark Page turns bright and colored backgrounds dark while leaving already-dark sites alone — and it **never inverts or dims your images**.

Most "dark mode" userscripts simply apply `filter: invert(1)` to the whole page. That flips photos into negatives, washes out video, and mangles colors. Dark Page takes a different approach: it reads computed background colors and rewrites only the surfaces that need darkening, preserving hue and protecting media.

**Current version: 1.1.5** | **Manifest V3** | **License: MIT**

---

## Download (version 1.1.5)

Two formats are provided per browser:

- **Installable package** (`.crx` for Chromium browsers, `.xpi` for Firefox) — a signed, ready-to-load extension archive.
- **Unpacked ZIP** (`.zip`) — the extension folder plus `INSTALL.txt`, for **Load unpacked** or uploading to a browser's extension store.

All assets are on the [v1.1.5 Releases page](https://github.com/faroukserk/dark-page/releases/tag/v1.1.5). Older versions: [v1.1.4](https://github.com/faroukserk/dark-page/releases/tag/v1.1.4), [v1.1.3](https://github.com/faroukserk/dark-page/releases/tag/v1.1.3), [v1.1.2](https://github.com/faroukserk/dark-page/releases/tag/v1.1.2), [v1.1.1](https://github.com/faroukserk/dark-page/releases/tag/v1.1.1), [v1.1.0](https://github.com/faroukserk/dark-page/releases/tag/v1.1.0), [v1.0.0 ZIP](https://github.com/faroukserk/dark-page/blob/main/Dark-Page-v1.0.0.zip). Source code: [Download ZIP](https://github.com/faroukserk/dark-page/archive/refs/heads/main.zip).

### Installable packages (v1.1.5)

| Browser | Installable package | Format |
| --- | --- | --- |
| **Google Chrome** | [Dark-Page-v1.1.5-Chrome.crx](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Chrome.crx) | Signed CRX3 |
| **Microsoft Edge** | [Dark-Page-v1.1.5-Edge.crx](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Edge.crx) | Signed CRX3 |
| **Brave** | [Dark-Page-v1.1.5-Brave.crx](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Brave.crx) | Signed CRX3 |
| **Opera** | [Dark-Page-v1.1.5-Opera.crx](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Opera.crx) | Signed CRX3 |
| **Vivaldi** | [Dark-Page-v1.1.5-Vivaldi.crx](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Vivaldi.crx) | Signed CRX3 |
| **Mozilla Firefox** | [Dark-Page-v1.1.5-Firefox.xpi](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Firefox.xpi) | WebExtension XPI |

### Unpacked / store-submission ZIPs (v1.1.5)

| Browser | Download | Version |
| --- | --- | --- |
| **Google Chrome** | [Dark-Page-v1.1.5-Chrome.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Chrome.zip) | 1.1.5 |
| **Microsoft Edge** | [Dark-Page-v1.1.5-Edge.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Edge.zip) | 1.1.5 |
| **Brave** | [Dark-Page-v1.1.5-Brave.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Brave.zip) | 1.1.5 |
| **Opera** | [Dark-Page-v1.1.5-Opera.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Opera.zip) | 1.1.5 |
| **Vivaldi** | [Dark-Page-v1.1.5-Vivaldi.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Vivaldi.zip) | 1.1.5 |
| Any Chromium browser | [Dark-Page-v1.1.5.zip](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5.zip) (universal) | 1.1.5 |

Each ZIP contains an unpacked extension at its root (`manifest.json`, `background.js`, `icons/`, `src/`, `INSTALL.txt`). Extract it and load the extracted folder — do **not** load the `.zip` file itself or the repository root (which also contains tests and scripts).

---

## Browser support & installation

Dark Page is a Manifest V3 extension. It is not published in any browser store yet, so install it as a sideloaded extension:

| Browser | Minimum version | Installable file | Recommended install steps |
| --- | --- | --- | --- |
| **Google Chrome** | 120+ | [Chrome CRX](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Chrome.crx) / [ZIP](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Chrome.zip) | Chrome blocks drag-and-drop of non-Store `.crx` files for most users, so use the ZIP: extract, open `chrome://extensions`, enable **Developer mode** (top right), click **Load unpacked**, select the extracted folder. The `.crx` is for enterprise/policy deployment. |
| **Microsoft Edge** | 120+ | [Edge CRX](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Edge.crx) / [ZIP](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Edge.zip) | Open `edge://extensions`, enable **Developer mode** (left sidebar), and drag the `.crx` onto the page; or extract the ZIP and click **Load unpacked**. |
| **Brave** | 1.60+ | [Brave CRX](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Brave.crx) / [ZIP](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Brave.zip) | Extract the ZIP, open `brave://extensions`, enable **Developer mode**, click **Load unpacked**, select the extracted folder. The `.crx` is available for policy/CRX-sideload setups. |
| **Opera** | 106+ | [Opera CRX](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Opera.crx) / [ZIP](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Opera.zip) | Extract the ZIP, open `opera://extensions`, enable **Developer mode**, click **Load unpacked**, select the extracted folder. |
| **Vivaldi** | 6.5+ | [Vivaldi CRX](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Vivaldi.crx) / [ZIP](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Vivaldi.zip) | Extract the ZIP, open `vivaldi://extensions`, enable **Developer mode**, click **Load unpacked**, select the extracted folder. |
| **Mozilla Firefox** | 109+ | [Firefox XPI](https://github.com/faroukserk/dark-page/releases/download/v1.1.5/Dark-Page-v1.1.5-Firefox.xpi) | Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on**, and pick the `.xpi`. The add-on stays until Firefox restarts; permanent installation requires AMO signing. |

**Firefox caveat:** Firefox does not implement Chromium's `match_origin_as_fallback` manifest key, and Firefox builds are not yet covered by the automated E2E suite. The XPI is provided for testing; please report any Firefox-specific issues.

After updating: click **Reload** on the extension card in your browser's extensions page, then refresh the affected tab. To publish a store version, submit the matching `.zip` (Chrome Web Store, Edge Add-ons, etc.) or the signed `.xpi` (Firefox AMO).

---

## Features

### Smart darkening, not inversion

- **Zero CSS filters.** No `filter: invert()`, no `hue-rotate()`, no `brightness()` hacks, no global opacity tricks.
- **Direct background recoloring.** Computed background colors are darkened directly; already-dark surfaces are left untouched. Full CSS Color 4 support (`oklch`, `oklab`, `lch`, `lab`, `color()`, `color-mix()`) means modern token-based design systems work too.
- **Hue-preserving colored backgrounds.** A pastel yellow banner becomes a deep amber surface, sky blue becomes deep navy, bright red becomes deep crimson — colors stay recognizable instead of turning into their complements.
- **Theme presets & darkness slider.** Graphite, Midnight, Sepia, and Slate tones with a 0-100 darkness control.

### Native dark detection

In **Auto** mode, Dark Page samples the visible viewport and checks effective background luminance, body/html luminance, text luminance, and `color-scheme: dark`. Sites that already have a dark theme are respected and Dark Page stands down completely, leaving their CSS untouched. If the site later switches from dark to light (or vice versa), Dark Page reacts automatically.

### Image and media protection

- `<img>`, `<picture>`, `<video>`, `<audio>`, `<canvas>`, `<svg>` media, and native form controls are never recolored or filtered.
- `background-image: url(...)` photo content (hero banners, cover/contain tiles) is left intact in **Smart** texture mode.
- Text sitting over image-backed areas is never "contrast lifted" into a color that clashes with the photo.
- Decorative repeating CSS background textures can optionally be dimmed with a dark overlay gradient layer — again, without filters.

### Text contrast guard

Text is left **completely untouched** when it is already readable against the new dark surface. Only unreadable low-contrast text is gently lifted, and its hue is preserved (blue links stay blue, red stays red). Turn **Text guard** off in the popup for a strict "never change text colors" mode.

### Built for stubborn modern sites

- **Reversible inline styles** beat ID selectors, class ties, and shadow-root `<style>` rules without injecting one-size-fits-all `!important` rules.
- **Scoped verification** detects site rules that still override a mapping and escalates only those properties to `!important` — including late-parsed `!important` stylesheets.
- **Hover & focus probe** temporarily reads the site's true `:hover` / `:focus-visible` colors and applies darkened hover states, so buttons still respond to interaction.
- **Pseudo-element overlays** (`::before` / `::after` white sheets) are handled via a constructable adopted stylesheet.
- **Shadow DOM, iframes, and dynamic DOM** are supported with observers, incremental processing, and time-sliced full scans.
- **CSP-proof:** uses CSSOM inline styling rather than injected `<style>` elements, so strict `style-src` policies do not break it.
- **Animation-safe:** ignores style-only mutations that do not change background/text colors (such as YouTube's 60fps `transform: scaleX()` player bar updates), preventing flicker.

---

## Quick start

1. Click the Dark Page icon in your toolbar.
2. **Global toggle** turns the extension on or off everywhere.
3. **Site mode** sets the current website to **Auto**, **Force**, or **Off**:
   - **Auto** — respect native dark sites, darken everything else (default)
   - **Force** — darken even sites that already have a dark theme
   - **Off** — completely restore the original site
4. Pick a **surface tone** chip and adjust the **darkness** slider.
5. Toggle **Text guard** and **Icon guard** as desired. **Images are always protected** and cannot be dimmed by this extension.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt + Shift + D` | Toggle Dark Page on the current site (Auto / Off) |
| `Alt + Shift + F` | Force Dark Page on the current site |

You can rebind both in your browser's extension shortcuts settings (`chrome://extensions/shortcuts` or `edge://extensions/shortcuts`).

### Toolbar badge

- `ON` — Dark Page is actively darkening the tab
- `NAT` — native dark site detected, Dark Page stood down
- `OFF` — disabled globally or for this site

---

## Settings reference (Options page)

| Setting | Options | Description |
| --- | --- | --- |
| Global behavior | On / Off | Master switch for all sites |
| Default mode | Auto / Force / Off | Applied to sites without a specific site rule |
| Surface tone | Graphite / Midnight / Sepia / Slate | Base hue for neutral surfaces |
| Darkness | 0-100 | How dark mapped surfaces become (default 65) |
| Text guard | On / Off | Only lift unreadable text; Off means never touch text colors |
| Icon guard | On / Off | Brighten near-black inline SVG icons (default On) |
| Page background textures | Smart / Strong / Off | Smart dims repeating decorative CSS textures; Strong extends to more CSS `url()` backgrounds (never `<img>`); Off disables background-image overlays |
| Website rules | domain + mode | Per-site overrides, e.g. `example.com` set to Off or Force |
| Backup & reset | Export / Import / Reset | Move settings between browsers or restore defaults |

Settings are stored locally in `chrome.storage.local` under `darkpageSettings`. Nothing is sent to any server.

---

## Troubleshooting

If a page is not fully dark:

1. Reload the tab after installing or updating the extension.
2. In the popup, switch the site to **Force** (shortcut `Alt + Shift + F`).
3. In **Options -> Page background textures**, try **Strong** if the remaining brightness is a CSS background pattern or texture.
4. Open **Options -> Troubleshooting -> Copy diagnostics for active tab**. This copies a JSON report containing the bright visible elements, selectors, computed backgrounds, inline styles and priorities, pseudo-element attributes, native-dark detection state, and current settings. Paste it into a GitHub issue so the exact element can be targeted.

Common notes:
- Sites protected by Cloudflare or similar bot challenges cannot be inspected until the challenge is passed in your own browser.
- Media (`<img>`, video, canvas) is intentionally never darkened — if a photo looks bright, that is by design.
- Dark Page automatically stands down on sites that already enforce dark mode in **Auto**; use **Force** if you want to override their styling.

---

## Development

### Project layout

```text
manifest.json          MV3 manifest, permissions, commands, content scripts
background.js          Service worker: shortcuts, badges, storage defaults
src/core.js            Pure color/contrast math, surface mapping, native-dark analysis
src/content.js         Content engine: DOM traversal, inline mapping, verification, observers
src/popup.html/css/js  Toolbar popup UI
src/options.html/css/js Full settings page, site rules, backup/reset, diagnostics
icons/                 Generated PNG icons (16/32/48/128)
scripts/generate-icons.py  Dependency-free PNG icon generator
scripts/package.mjs        Releases builder: unpacked folder, per-browser ZIP/CRX3/XPI
scripts/e2e-browser.mjs    Real unpacked-extension E2E tests in headless Microsoft Edge via CDP
scripts/diagnose-site.mjs  Site diagnostic probe
scripts/diagnose-wiki.mjs  SPA/Vue theme diagnostic probe
scripts/cf-probe.mjs       Cloudflare challenge probe
tests/core.test.cjs        Node unit tests for color/native-dark logic
tests/screenshots/         Visual verification captures
Dark-Page-v1.1.5-Chrome.zip   Per-browser release packages (same runtime + INSTALL.txt)
Dark-Page-v1.1.5-Edge.zip
Dark-Page-v1.1.5-Brave.zip
Dark-Page-v1.1.5-Opera.zip
Dark-Page-v1.1.5-Vivaldi.zip
Dark-Page-v1.1.5.zip          Universal Chromium package
```

### Run tests

```bash
node --test tests/core.test.cjs
node scripts/e2e-browser.mjs
```

The E2E harness launches headless Microsoft Edge (expected at `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`) with the working directory loaded as an unpacked extension, serves local fixture pages, and drives them over the Chrome DevTools Protocol. It covers light pages, colored backgrounds, CSS Color 4 (`oklch`) themes, native dark detection and live theme switches, text contrast, image protection, hover behavior, Shadow DOM, dynamic DOM, `!important` overrides, decorative textures and bright backdrop washes, pseudo-element overlays, iframes, strict CSP, animated red player bars, diagnostics, popup layout, and options site rules.

### Package a release

Run `node scripts/package.mjs <version>` (e.g. `node scripts/package.mjs 1.1.4`). It bumps `manifest.json`, builds the clean unpacked folder and universal ZIP, produces per-browser ZIPs with `INSTALL.txt`, signs CRX3 packages with the private per-browser RSA keys in `.keys/` via `msedge.exe --pack-extension=<dir> --pack-extension-key=<pem>`, builds the Firefox `.xpi` with `browser_specific_settings.gecko.id`, and refreshes the local Chrome-loaded unpacked folder in place. Keep the `.pem` keys private (ignored by `.gitignore`) so future versions keep the same extension IDs. Do not include `tests/`, `scripts/`, `.workbuddy-ai/`, `.keys/`, or the `.git/` directory in release archives.

---

## Changelog

### 1.1.5
- Fixed invisible text on sites with bright no-repeat decorative backdrop images (e.g. `workbuddy.ai/pricing` gradient washes). Dark Page now probes the average luminance of such background images (CORS fetch + tiny OffscreenCanvas sample) and dims bright washes with the same overlay used for repeating textures, so the text beneath is contrast-lifted against the dark theme.
- Dark probe results and failed probes (no CORS, blocked fetch) keep the conservative photo behavior: image untouched, text untouched. The original image is always preserved under the overlay — never removed or inverted.
- Added backdrop-wash E2E fixture (bright + dark washes) and `scripts/inspect-bg.mjs` diagnostic tool.

### 1.1.4
- Added full CSS Color 4 parsing (`oklch()`, `oklab()`, `lch()`, `lab()`, `color(<space>)`, `color-mix()`), including modern percentage and slash-alpha syntax. Sites built on OKLCH design tokens (such as `pika-os.com`) now darken properly and their text contrast is corrected instead of being ignored.
- Added gradient stop rewriting for OKLCH and other modern color functions.
- Neutrality detection now uses perceptual OKLab chroma, so near-white warm "paper" backgrounds map to the chosen neutral theme while genuinely colored surfaces (e.g. yellow accents) still preserve their hue.
- Native-dark detection recognizes full-viewport dark SPA app shells (e.g. Vuetify/Wiki.js) where `html`/`body` remain light but all rendered surfaces are dark.
- Added OKLCH E2E fixture and unit tests; rebuilt per-browser ZIP, signed CRX3, and Firefox XPI packages for 1.1.4.

### 1.1.3
- Fixed repeated Chromium console warning `The position-visibility: anchors-visible value has been deprecated` on sites with large external stylesheets (e.g. GitHub). The hover-image stylesheet scanner now checks a rule's selector before reading its `CSSStyleDeclaration`, so it never parses declaration blocks of unrelated rules.
- Hardened background badge updates against `Uncaught (in promise) Error: No tab with id: ...` when a tab closes mid-update; wrapped shortcut/install handlers in error guards.
- Hover-image detection now also scans constructed adopted stylesheets and shadow-root stylesheets.
- Extended the console-warning regression test to cover CSS deprecation warnings.

### 1.1.2
- Fixed console warning on hover over image-backed elements (e.g. Facebook): `A preload for '...webp' is found, but is not used because it is a cross-world-for-csp resource mismatch`. Hover probes no longer run on elements whose base or `:hover`/`:focus` state uses a CSS `background-image`, and document roots (html/body) are never hover-probed, so the content script no longer triggers isolated-world image fetches.
- Added a regression fixture (`/preload-hover.html`) asserting zero cross-world preload warnings while hover styling on normal buttons still works.
- Rebuilt per-browser ZIP, signed CRX3, and Firefox XPI packages for 1.1.2.

### 1.1.1
- Fixed flickering on YouTube-style animated red player bars: style-only mutations that do not change background/text colors are ignored, the site's original background color is preserved reliably, and `!important` escalations are remembered across re-scans.
- Added animated red player bar and hover regression fixtures.

### 1.1.0
- Added post-load verification to defeat late-parsed `!important` site CSS.
- Added decorative CSS background texture overlays (`Smart` / `Strong` / `Off`) with `no-repeat` and photo-size protection.
- Added pseudo-element `::before` / `::after` overlay darkening via adopted stylesheets.
- Added CSP-proof inline root styling, image-backed native-dark sampling, and the `dp:diagnose` diagnostics report.
- Added strict CSP, iframe, `!important`, texture, and pseudo-overlay E2E fixtures.

### 1.0.0
- Initial release: smart dark mode with zero CSS filters, hue-preserving background mapping, native dark detection, text contrast guard, image protection, popup, options, site rules, shortcuts, badges, and theme presets.

---

## Author

Created by **Farouk Serkini**.

If Dark Page is useful to you, support the project on [Ko-fi](https://ko-fi.com/faroukserkini).

## License

MIT License — see [LICENSE](LICENSE).
