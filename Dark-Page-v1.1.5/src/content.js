/*
 * Dark Page — Content Engine (runs at document_start in every frame)
 *
 * Design principles:
 * 1. NEVER touch <img>/<video>/<canvas> and NEVER apply CSS filters. Content images
 *    stay pixel-identical. Decorative CSS background textures on the page canvas
 *    (html/body), repeating patterns, and optional "strong" decorative layers are
 *    dimmed with a dark overlay gradient — still no filters, still no content images.
 * 2. Smart Auto mode samples actual viewport surfaces and stands down on native dark
 *    sites; it re-evaluates automatically when a site switches its own theme.
 * 3. Recolor light backgrounds directly with reversible inline styles. Already-dark
 *    surfaces keep their exact colors. Colored surfaces keep their hue.
 * 4. Stubborn sites using !important are handled by a batched verification pass that
 *    escalates ONLY the specific element/property to inline !important when the site
 *    refuses to yield.
 * 5. Hover/focus protection: a synchronous zero-paint probe reads the site's true
 *    :hover computed colors and applies a darkened hover color; base colors restore
 *    on mouse leave.
 * 6. Text is untouched when readable (or ALWAYS when textGuard=false). Only text
 *    that becomes unreadable on a darkened surface is lifted, preserving hue.
 * 7. Solid light ::before/::after overlays covering large containers are darkened too.
 */
(function () {
  "use strict";

  if (window.__darkPageEngineLoaded) return;
  window.__darkPageEngineLoaded = true;

  const C = window.DarkPageCore;
  if (!C) return;

  const STORAGE_KEY = "darkpageSettings";
  const ATTR_ON = "data-darkpage-on";
  const ATTR_BG = "data-darkpage-bg";
  const ATTR_FG = "data-darkpage-fg";
  const ATTR_BD = "data-darkpage-bd";
  const ATTR_IC = "data-darkpage-ic";
  const ATTR_GR = "data-darkpage-gr";
  const ATTR_BEFORE = "data-darkpage-before";
  const ATTR_AFTER = "data-darkpage-after";

  const WHITE = { r: 255, g: 255, b: 255, a: 1 };
  const SVG_NS = "http://www.w3.org/2000/svg";
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "LINK", "META", "TITLE", "NOSCRIPT", "TEMPLATE", "HEAD",
    "BASE", "BR", "HR", "PROGRESS", "METER", "OPTION", "OPTGROUP"
  ]);
  const MEDIA_TAGS = new Set([
    "IMG", "PICTURE", "VIDEO", "AUDIO", "CANVAS", "IFRAME", "EMBED", "OBJECT",
    "SOURCE", "TRACK", "MAP", "AREA"
  ]);
  const ICON_SHAPE_TAGS = new Set([
    "path", "circle", "rect", "polygon", "polyline", "ellipse", "line"
  ]);
  const TEXT_INPUT_TYPES = new Set([
    "text", "search", "email", "password", "number", "url", "tel"
  ]);
  const INLINE_PROPS = ["background-color", "background-image", "border-color", "color", "fill", "color-scheme"];

  function safeStorageArea() {
    try {
      return chrome && chrome.storage && chrome.storage.local ? chrome.storage.local : null;
    } catch (_) {
      return null;
    }
  }

  function cloneDefaultSettings() {
    return {
      globalEnabled: C.DEFAULT_SETTINGS.globalEnabled,
      defaultMode: C.DEFAULT_SETTINGS.defaultMode,
      theme: C.DEFAULT_SETTINGS.theme,
      darkness: C.DEFAULT_SETTINGS.darkness,
      textGuard: C.DEFAULT_SETTINGS.textGuard,
      iconGuard: C.DEFAULT_SETTINGS.iconGuard,
      backgroundImages: C.DEFAULT_SETTINGS.backgroundImages,
      sites: {}
    };
  }

  function mergeSettings(raw) {
    const base = cloneDefaultSettings();
    if (raw && typeof raw === "object") {
      for (const k of ["globalEnabled", "defaultMode", "theme", "darkness", "textGuard", "iconGuard"]) {
        if (raw[k] !== undefined) base[k] = raw[k];
      }
      if (raw.backgroundImages !== undefined) {
        base.backgroundImages = C.normalizeBgImageMode(raw.backgroundImages);
      }
      if (raw.sites && typeof raw.sites === "object") base.sites = Object.assign({}, raw.sites);
    }
    base.darkness = C.clamp(Number(base.darkness), 0, 100);
    return base;
  }

  function getHostKey() {
    if (location.protocol === "file:") return "__local_files__";
    return C.normalizeHostname(location.hostname);
  }

  let settings = cloneDefaultSettings();
  let hostKey = getHostKey();
  let siteMode = C.effectiveSiteMode(settings, hostKey);
  let state = "off"; // 'active' | 'native-dark' | 'off'

  let stateMap = new WeakMap();
  let touched = new Set();
  let hoveredSet = new Set();
  let observedRoots = new WeakSet();
  const pendingShadowRoots = [];

  let pendingSet = new Set();
  let pendingTimer = null;
  let fullScanToken = 0;
  let fullScanActive = false;
  let currentScanId = 0;

  let verifySet = new Set();
  let verifyTimer = null;
  let verifyAllTimer = null;

  let pseudoCandidates = new Set();
  let pseudoPassTimer = null;
  let pseudoSheet = null;
  let pseudoRuleMap = new Map();
  let pseudoKey = 1;
  let pseudoFlushTimer = null;

  let domObserver = null;
  let rootObserver = null;
  let recheckTimer = null;
  let themeCheckTimer = null;
  let nativeDarkStreak = 0;
  let lastNativeCheckAt = 0;
  let hoverLeaveTimer = null;

  let nativeInfo = null;
  let stats = freshStats();

  function freshStats() {
    return {
      scanned: 0,
      bgDarkened: 0,
      bgLeftDark: 0,
      gradientsDarkened: 0,
      bgImagesDarkened: 0,
      textKept: 0,
      textAdjusted: 0,
      iconsAdjusted: 0,
      pseudoDarkened: 0,
      forcedImportant: 0
    };
  }

  // Stats describe the most recent full scan; incremental updates don't inflate them.
  function bumpStat(st, field) {
    if (!fullScanActive) return;
    const mark = currentScanId + ":" + field;
    if (!st._statMarks) st._statMarks = new Set();
    if (st._statMarks.has(mark)) return;
    if (st._statMarks.size > 32) st._statMarks.clear();
    st._statMarks.add(mark);
    stats[field]++;
  }

  /* -------------------- Reversible inline style bookkeeping -------------------- */

  function rememberInline(el, st) {
    st.seenBgInline = el.style.getPropertyValue("background-color");
    st.seenFgInline = el.style.getPropertyValue("color");
    st.expectedCssText = el.style.cssText;
  }

  function setInlineProp(el, st, prop, value, priority) {
    if (!st.inline) st.inline = {};
    if (!st.inlineWritten) st.inlineWritten = {};
    if (!st.inlineWrittenPrio) st.inlineWrittenPrio = {};
    const currentVal = el.style.getPropertyValue(prop);
    const currentPrio = el.style.getPropertyPriority(prop);

    if (!Object.prototype.hasOwnProperty.call(st.inline, prop)) {
      st.inline[prop] = { value: currentVal, priority: currentPrio };
    } else if (st.inlineWritten[prop] !== undefined && currentVal !== st.inlineWritten[prop]) {
      // External code changed inline property since our last write -> update saved baseline.
      st.inline[prop] = { value: currentVal, priority: currentPrio };
    }

    // If the site used inline !important, match its importance so our override applies.
    // Remember verification-driven escalation so later re-scans never flash the site color.
    const origPrio = st.inline[prop].priority;
    if (priority === "important") {
      if (!st.escalated) st.escalated = {};
      st.escalated[prop] = true;
    }
    const usePrio =
      priority || (st.escalated && st.escalated[prop] ? "important" : "") || origPrio || "";

    el.style.setProperty(prop, value, usePrio);
    st.inlineWritten[prop] = el.style.getPropertyValue(prop);
    st.inlineWrittenPrio[prop] = usePrio;
    rememberInline(el, st);
    touched.add(el);
  }

  function restoreInlineProp(el, st, prop) {
    if (!st.inline || !Object.prototype.hasOwnProperty.call(st.inline, prop)) return;
    const currentVal = el.style.getPropertyValue(prop);
    const lastWritten = st.inlineWritten && st.inlineWritten[prop];

    // Don't clobber external inline changes made after our write.
    if (lastWritten === undefined || currentVal === lastWritten) {
      const orig = st.inline[prop];
      if (orig.value) el.style.setProperty(prop, orig.value, orig.priority);
      else el.style.removeProperty(prop);
    }
    delete st.inline[prop];
    if (st.inlineWritten) delete st.inlineWritten[prop];
    if (st.inlineWrittenPrio) delete st.inlineWrittenPrio[prop];
    if (st.escalated) delete st.escalated[prop];
    rememberInline(el, st);
  }

  function clearMapped(el, st, markerAttr, prop) {
    if (markerAttr && el.hasAttribute(markerAttr)) el.removeAttribute(markerAttr);
    if (st.inline && Object.prototype.hasOwnProperty.call(st.inline, prop)) {
      restoreInlineProp(el, st, prop);
    } else if (st.escalated) {
      delete st.escalated[prop];
    }
  }

  function colorMatchesCss(cssStr, targetObj) {
    if (!targetObj || !cssStr) return false;
    const c = parseColorCached(cssStr);
    if (!c) return false;
    return (
      Math.abs(c.r - targetObj.r) < 1.6 &&
      Math.abs(c.g - targetObj.g) < 1.6 &&
      Math.abs(c.b - targetObj.b) < 1.6 &&
      Math.abs(c.a - targetObj.a) < 0.025
    );
  }

  function colorDistance(a, b) {
    return Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) + Math.abs(a.a - b.a) * 255;
  }

  const colorCache = new Map();
  function parseColorCached(str) {
    if (!str) return null;
    if (colorCache.size > 3000) colorCache.clear();
    if (colorCache.has(str)) return colorCache.get(str);
    const parsed = C.parseColor(str);
    colorCache.set(str, parsed);
    return parsed;
  }

  /* ---------- Decorative backdrop-image brightness probe ----------
   * A no-repeat url() background of fixed pixel size is usually a soft
   * "aurora"/gradient wash that paints like a light surface, not a photo.
   * When such a wash sits behind dark text, darkening the page would leave
   * that text unreadable, so we probe the image's average luminance (CORS
   * fetch + tiny OffscreenCanvas sample) and dim bright washes with the same
   * overlay used for repeating textures. Dark results and probe failures
   * fall back to the conservative photo behavior (text untouched). */

  const bgImageProbeCache = new Map(); // url -> { status: bright|dark|failed, lum, at }
  const bgProbeWaiters = new Map(); // url -> Set<el> (elements waiting on first probe)
  let bgProbeInFlight = 0;
  const BG_PROBE_TTL = 600000;
  const BG_PROBE_BRIGHT_LUM = 0.5;

  function firstUrlInCssImage(cssImage) {
    if (typeof cssImage !== "string") return null;
    const m = cssImage.match(/url\(\s*(['"]?)([^)'"]+)\1\s*\)/);
    return m ? m[2] : null;
  }

  function probeRecordFor(cssImage) {
    const url = firstUrlInCssImage(cssImage);
    if (!url) return null;
    const rec = bgImageProbeCache.get(url);
    return rec && Date.now() - rec.at < BG_PROBE_TTL ? rec : null;
  }

  async function probeImageBrightness(url) {
    const cached = bgImageProbeCache.get(url);
    if (cached && Date.now() - cached.at < BG_PROBE_TTL) return cached;
    if (bgProbeInFlight >= 3 || typeof fetch !== "function") return null;
    bgProbeInFlight++;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      let res;
      try {
        res = await fetch(url, { mode: "cors", credentials: "omit", cache: "force-cache", signal: ctrl.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error("http " + res.status);
      const blob = await res.blob();
      const bmp = await createImageBitmap(blob);
      const rec = { status: "failed", lum: null, at: Date.now() };
      try {
        const w = Math.max(1, Math.min(48, bmp.width || 48));
        const h = Math.max(1, Math.min(48, bmp.height || 48));
        const cnv = new OffscreenCanvas(w, h);
        const g = cnv.getContext("2d", { willReadFrequently: true });
        g.drawImage(bmp, 0, 0, w, h);
        const data = g.getImageData(0, 0, w, h).data;
        const lin = (v) => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
        };
        let lumSum = 0;
        let count = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 8) continue; // ignore fully transparent pixels
          lumSum += 0.2126 * lin(data[i]) + 0.7152 * lin(data[i + 1]) + 0.0722 * lin(data[i + 2]);
          count++;
        }
        rec.lum = count ? Math.round((lumSum / count) * 1000) / 1000 : 1;
        rec.status = rec.lum >= BG_PROBE_BRIGHT_LUM ? "bright" : "dark";
      } finally {
        try { bmp.close(); } catch (_) {}
      }
      bgImageProbeCache.set(url, rec);
      return rec;
    } catch (_) {
      const rec = { status: "failed", lum: null, at: Date.now() };
      bgImageProbeCache.set(url, rec);
      return rec;
    } finally {
      bgProbeInFlight--;
    }
  }

  let probeRescanTimer = null;
  function requestBackdropProbe(el, cssImage) {
    const url = firstUrlInCssImage(cssImage);
    if (!url || bgImageProbeCache.has(url)) return;
    let waiters = bgProbeWaiters.get(url);
    if (!waiters) {
      waiters = new Set();
      bgProbeWaiters.set(url, waiters);
    }
    waiters.add(el);
    if (waiters.size > 1) return; // probe already running for this url
    probeImageBrightness(url).then((rec) => {
      bgProbeWaiters.delete(url);
      if (rec && rec.status === "bright" && state === "active") {
        // The wash paints like a light surface: re-scan so the dark overlay is
        // applied to it and the text beneath is re-evaluated for contrast.
        if (probeRescanTimer != null) clearTimeout(probeRescanTimer);
        probeRescanTimer = setTimeout(() => {
          probeRescanTimer = null;
          if (state === "active") runFullScan();
        }, 120);
      }
    }).catch(() => { bgProbeWaiters.delete(url); });
  }

  function getState(el) {
    let st = stateMap.get(el);
    if (!st) {
      st = {};
      stateMap.set(el, st);
    }
    return st;
  }

  function canvasColor(settings) {
    const preset = C.getPreset(settings);
    const mappedWhite = C.mapBackgroundColor(WHITE, settings);
    return mappedWhite || C.hslToRgb(preset.h, preset.s, 0.06);
  }

  /* -------------------- Hover & focus probe (zero-paint synchronous read) -------------------- */

  function setTemporaryInline(el, prop, value, prio) {
    if (value) el.style.setProperty(prop, value, prio || "");
    else el.style.removeProperty(prop);
  }

  function restoreBaseBgInline(el, st) {
    if (!st.hoverBgApplied) return;
    st.hoverBgApplied = false;
    if (st.baseBgInlineValue) {
      el.style.setProperty("background-color", st.baseBgInlineValue, st.inlineWrittenPrio["background-color"] || "");
      st.inlineWritten["background-color"] = el.style.getPropertyValue("background-color");
    } else {
      restoreInlineProp(el, st, "background-color");
    }
    rememberInline(el, st);
  }

  function restoreBaseFgInline(el, st) {
    if (!st.hoverFgApplied) return;
    st.hoverFgApplied = false;
    if (st.baseFgInlineValue) {
      el.style.setProperty("color", st.baseFgInlineValue, st.inlineWrittenPrio.color || "");
      st.inlineWritten.color = el.style.getPropertyValue("color");
    } else {
      restoreInlineProp(el, st, "color");
    }
    rememberInline(el, st);
  }

  function probeInteraction(el, st) {
    if (!el.isConnected) return;
    const props = [];
    if (st.inlineWritten && st.inlineWritten["background-color"] !== undefined) props.push("background-color");
    if (st.inlineWritten && st.inlineWritten.color !== undefined) props.push("color");
    if (!props.length) return;

    const currentInline = {};
    const currentPrio = {};
    for (const p of props) {
      currentInline[p] = el.style.getPropertyValue(p);
      currentPrio[p] = el.style.getPropertyPriority(p);
      el.style.removeProperty(p);
    }

    let hoverBgStr = "";
    let hoverFgStr = "";
    try {
      const cs = getComputedStyle(el);
      hoverBgStr = cs.backgroundColor;
      hoverFgStr = cs.color;
    } finally {
      for (const p of props) setTemporaryInline(el, p, currentInline[p], currentPrio[p]);
      rememberInline(el, st);
    }

    if (st.baseBgOrigStr !== undefined && props.includes("background-color")) {
      const hoverBgObj = parseColorCached(hoverBgStr);
      const baseBgObj = parseColorCached(st.baseBgOrigStr || "");
      const differsFromBase = hoverBgObj && (!baseBgObj || colorDistance(hoverBgObj, baseBgObj) > 6);

      if (differsFromBase) {
        const mappedHover = hoverBgObj ? C.mapBackgroundColor(hoverBgObj, settings) : null;
        const outHover = mappedHover ? C.formatColor(mappedHover) : hoverBgStr;
        st.hoverBgApplied = true;
        el.style.setProperty("background-color", outHover, st.inlineWrittenPrio["background-color"] || "");
        rememberInline(el, st);
      } else {
        restoreBaseBgInline(el, st);
      }
    }

    if (st.origFgCss !== undefined && props.includes("color")) {
      const hoverFgObj = parseColorCached(hoverFgStr);
      const baseFgObj = parseColorCached(st.origFgCss || "");
      const differsFromBase = hoverFgObj && baseFgObj && colorDistance(hoverFgObj, baseFgObj) > 6;
      if (differsFromBase && settings.textGuard) {
        const effBg = (st.ctx && st.ctx.bg) || { r: 20, g: 22, b: 28, a: 1 };
        const adj = C.adjustTextColor(hoverFgObj, effBg, { minContrast: 4.2 });
        const outFg = adj ? C.formatColor(adj.color) : hoverFgStr;
        st.hoverFgApplied = true;
        el.style.setProperty("color", outFg, st.inlineWrittenPrio.color || "");
        rememberInline(el, st);
      } else {
        restoreBaseFgInline(el, st);
      }
    }
  }

  // Hover probes force a style recalc from the content-script world. If the hovered element
  // has a CSS background-image (in its base state or in a :hover/:focus rule), Chromium would
  // fetch that image from the isolated world under a different CSP than the page's preload,
  // logging "A preload ... cross-world-for-csp resource mismatch". Those elements keep their
  // base mapping and are simply not hover-probed.
  const hoverImageSelectorCache = new WeakMap(); // root node -> { at, list }

  function collectHoverImageSelectors(scopeRoot) {
    const scope = scopeRoot || document;
    const now = Date.now();
    const cached = hoverImageSelectorCache.get(scope);
    if (cached && now - cached.at < 4000) return cached.list;
    const out = [];
    const scanRules = (rules) => {
      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (!rule) continue;
        const nested = rule.cssRules;
        if (nested && nested.length) { scanRules(nested); continue; }
        // Check the selector BEFORE touching rule.style: reading a rule's CSSStyleDeclaration
        // parses its declaration block and can emit Chromium deprecation warnings for
        // unrelated properties (e.g. "position-visibility: anchors-visible").
        const sel = rule.selectorText;
        if (typeof sel !== "string" || !/:(hover|focus-visible|focus-within|active)/.test(sel)) continue;
        const style = rule.style;
        if (!style) continue;
        const bgImg = style.getPropertyValue("background-image") || style.getPropertyValue("background") || "";
        if (bgImg.indexOf("url(") === -1) continue;
        out.push(sel);
      }
    };
    const scanSheetList = (sheets) => {
      if (!sheets) return;
      for (let i = 0; i < sheets.length; i++) {
        try { if (sheets[i].cssRules) scanRules(sheets[i].cssRules); } catch (_) {}
      }
    };
    if (scope === document) {
      scanSheetList(document.styleSheets);
      scanSheetList(document.adoptedStyleSheets);
    } else {
      scanSheetList(scope.styleSheets);
      scanSheetList(scope.adoptedStyleSheets);
    }
    hoverImageSelectorCache.set(scope, { at: now, list: out });
    return out;
  }

  function hoverMayLoadImage(el, st) {
    if (st && st.origBgImg && st.origBgImg.indexOf("url(") !== -1) return true;
    if (st && st.appliedGrKind === "overlay") return true;
    let scopeRoot = document;
    try {
      const rn = el.getRootNode ? el.getRootNode() : document;
      if (rn && rn.nodeType === 11) scopeRoot = rn; // ShadowRoot
    } catch (_) {}
    const sels = collectHoverImageSelectors(scopeRoot);
    if (!sels.length) return false;
    for (let i = 0; i < sels.length; i++) {
      const parts = sels[i].split(",");
      for (let j = 0; j < parts.length; j++) {
        const base = parts[j]
          .replace(/::?(hover|focus-visible|focus-within|active|focus)\b/g, "")
          .replace(/::(before|after)\b/g, "")
          .trim();
        if (!base) continue;
        try { if (el.matches(base)) return true; } catch (_) {}
      }
    }
    return false;
  }

  function refreshHoverEl(el) {
    if (!el || !el.isConnected || state !== "active") return;
    const st = stateMap.get(el);
    if (!st) return;
    let active = false;
    try { active = el.matches(":hover") || el.matches(":focus-visible"); } catch (_) {}
    if (!active) {
      restoreBaseBgInline(el, st);
      restoreBaseFgInline(el, st);
      hoveredSet.delete(el);
      return;
    }
    if (hoverMayLoadImage(el, st)) return;
    probeInteraction(el, st);
  }

  let hoverCheckScheduled = false;
  function onPointerInteraction(e) {
    if (state !== "active") return;
    const target = e.target;
    if (!target || target.nodeType !== 1) return;

    for (const el of Array.from(hoveredSet)) {
      let stillHover = false;
      try { stillHover = el.isConnected && (el.matches(":hover") || el.matches(":focus-visible")); } catch (_) {}
      if (!stillHover) {
        const st = stateMap.get(el);
        if (st) {
          restoreBaseBgInline(el, st);
          restoreBaseFgInline(el, st);
        }
        hoveredSet.delete(el);
      }
    }

    // If the hovered element itself may resolve a background image in its :hover state,
    // skip probing this event entirely to avoid isolated-world image fetches.
    const targetSt = stateMap.get(target);
    if (hoverMayLoadImage(target, targetSt || null)) return;

    let cur = target;
    let found = 0;
    for (let i = 0; i < 6 && cur && cur.nodeType === 1; i++) {
      // Never hover-probe document roots: they are inherited-style ancestors, and touching
      // them forces a subtree-wide style recalc that can resolve :hover background images
      // from the content-script world (Chromium cross-world preload mismatch warnings).
      if (cur === document.documentElement || cur === document.body) break;
      const st = stateMap.get(cur);
      if (st && st.inlineWritten && (st.inlineWritten["background-color"] !== undefined || st.inlineWritten.color !== undefined)) {
        hoveredSet.add(cur);
        refreshHoverEl(cur);
        found++;
        if (found >= 1) break;
      }
      cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || null;
    }

    if (!hoverCheckScheduled) {
      hoverCheckScheduled = true;
      setTimeout(() => {
        hoverCheckScheduled = false;
        if (state !== "active") {
          hoveredSet.clear();
          return;
        }
        for (const el of Array.from(hoveredSet)) refreshHoverEl(el);
      }, 90);
    }
  }

  function attachHoverListeners(root) {
    if (!root || root.__dpHoverAttached) return;
    try {
      root.__dpHoverAttached = true;
      root.addEventListener("mouseover", onPointerInteraction, { passive: true });
      root.addEventListener("focusin", onPointerInteraction, { passive: true });
      root.addEventListener("mouseout", (e) => {
        if (state !== "active") return;
        if (!e.relatedTarget) {
          for (const el of hoveredSet) {
            const st = stateMap.get(el);
            if (st) { restoreBaseBgInline(el, st); restoreBaseFgInline(el, st); }
          }
          hoveredSet.clear();
          return;
        }
        if (hoverLeaveTimer) clearTimeout(hoverLeaveTimer);
        hoverLeaveTimer = setTimeout(() => {
          for (const el of Array.from(hoveredSet)) {
            let h = false;
            try { h = el.isConnected && (el.matches(":hover") || el.matches(":focus-visible")); } catch (_) {}
            if (!h) {
              const st = stateMap.get(el);
              if (st) { restoreBaseBgInline(el, st); restoreBaseFgInline(el, st); }
              hoveredSet.delete(el);
            }
          }
        }, 40);
      }, { passive: true });
    } catch (_) {}
  }

  /* -------------------- Per-element helpers -------------------- */

  function hasDirectText(el) {
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") {
      const type = (el.getAttribute("type") || "text").toLowerCase();
      return TEXT_INPUT_TYPES.has(type);
    }
    const nodes = el.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.nodeType === 3 && n.nodeValue && /\S/.test(n.nodeValue)) return true;
    }
    return false;
  }

  function isSkippableNativeControl(el) {
    const tag = el.tagName;
    if (tag !== "INPUT") return false;
    const type = (el.getAttribute("type") || "text").toLowerCase();
    return !TEXT_INPUT_TYPES.has(type) && type !== "button" && type !== "submit" && type !== "reset";
  }

  function isInsideSkippedSvgSection(el) {
    let cur = el.parentNode;
    while (cur && cur.nodeType === 1) {
      const t = (cur.localName || cur.tagName || "").toLowerCase();
      if (t === "defs" || t === "clippath" || t === "mask" || t === "symbol" || t === "lineargradient" || t === "radialgradient" || t === "pattern") {
        return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function repeatsAnyLayer(backgroundRepeat) {
    if (!backgroundRepeat) return false;
    return backgroundRepeat.split(",").some((layer) => /\brepeat\b/.test(layer) && !/no-repeat/.test(layer));
  }

  // Decide whether a CSS url(...) background image is decorative and safe to dim.
  // Content photos (cover/contain image cards, <img> elements) are never dimmed in Smart mode.
  // Bright no-repeat backdrop washes are dimmed too, based on the pixel probe.
  function shouldDarkenUrlBackground(el, tag, cs, mode, hasText, probe) {
    const size = cs.backgroundSize || "";
    const photoSized = /cover|contain/.test(size);
    const repeating = repeatsAnyLayer(cs.backgroundRepeat);
    if (tag === "HTML" || tag === "BODY") return !photoSized;
    if (mode === "smart") {
      if (repeating && !photoSized) return true;
      if (!photoSized && probe && probe.status === "bright") return true;
      return false;
    }
    if (mode === "strong") {
      if (photoSized && !hasText) return false;
      return true;
    }
    return false;
  }

  // Read the site's true background color without ever locking in our own mapped value.
  // A synchronous zero-paint probe is only needed if the cached site color was lost.
  function readSiteBg(el, cs, st) {
    const written = st.inlineWritten && st.inlineWritten["background-color"];
    if (written !== undefined && el.style.getPropertyValue("background-color") === written && st.baseBgOrigStr) {
      return st.baseBgOrigStr;
    }
    if (written !== undefined && el.style.getPropertyValue("background-color") === written) {
      const cur = el.style.getPropertyValue("background-color");
      const prio = el.style.getPropertyPriority("background-color");
      el.style.removeProperty("background-color");
      let siteBg;
      try {
        siteBg = getComputedStyle(el).backgroundColor;
      } finally {
        el.style.setProperty("background-color", cur, prio);
        rememberInline(el, st);
      }
      return siteBg;
    }
    return cs.backgroundColor;
  }

  function resolveOrigBgImg(el, cs, st) {
    const currentInline = el.style.getPropertyValue("background-image");
    if (st.appliedGrInlineVal && currentInline === st.appliedGrInlineVal && st.origBgImg) {
      return st.origBgImg;
    }
    if (st.appliedGrComputed && cs.backgroundImage === st.appliedGrComputed && st.origBgImg) {
      return st.origBgImg;
    }
    st.origBgImg = cs.backgroundImage;
    return cs.backgroundImage;
  }

  /* -------------------- Verification / !important escalation -------------------- */

  function scheduleVerify(el) {
    if (state !== "active" || !el) return;
    verifySet.add(el);
    if (verifyTimer != null) return;
    verifyTimer = setTimeout(() => {
      verifyTimer = null;
      flushVerify();
    }, 180);
  }

  function flushVerify() {
    if (state !== "active") {
      verifySet.clear();
      return;
    }
    if (!verifySet.size) return;
    const batch = [];
    for (const el of verifySet) {
      batch.push(el);
      verifySet.delete(el);
      if (batch.length >= 350) break;
    }
    const reads = [];
    for (const el of batch) {
      if (!el.isConnected) continue;
      const st = stateMap.get(el);
      if (!st) continue;
      reads.push([el, st, getComputedStyle(el)]);
    }
    for (const [el, st, cs] of reads) verifyElement(el, st, cs);

    if (verifySet.size > 0) {
      if (verifyTimer != null) clearTimeout(verifyTimer);
      verifyTimer = setTimeout(() => {
        verifyTimer = null;
        flushVerify();
      }, 0);
    }
  }

  // Late stylesheet parse can introduce !important rules after our initial scan.
  // Re-check all mapped elements once the DOM settles and escalate only where needed.
  function scheduleVerifyAll(delay) {
    if (state !== "active") return;
    if (verifyAllTimer != null) clearTimeout(verifyAllTimer);
    verifyAllTimer = setTimeout(() => {
      verifyAllTimer = null;
      flushVerifyAll();
    }, delay == null ? 350 : delay);
  }

  function flushVerifyAll() {
    if (state !== "active") return;
    const batch = [];
    const seen = new Set();
    for (const el of touched) {
      if (batch.length >= 500) break;
      if (!el || !el.isConnected || seen.has(el)) continue;
      seen.add(el);
      const st = stateMap.get(el);
      if (!st || !st.inlineWritten || !Object.keys(st.inlineWritten).length) continue;
      batch.push([el, st, getComputedStyle(el)]);
    }
    for (const [el, st, cs] of batch) {
      if (state !== "active") break;
      if (el.isConnected) verifyElement(el, st, cs, true);
    }
  }

  function verifyElement(el, st, cs, force) {
    // --- Background color ---
    if (st.needBgCheck || (force && st.appliedBgObj)) {
      st.needBgCheck = false;
      if (st.appliedBgObj && st.baseBgInlineValue && !colorMatchesCss(cs.backgroundColor, st.appliedBgObj)) {
        const current = parseColorCached(cs.backgroundColor);
        const stillNeedsDarkening = current && current.a > 0.05 && C.mapBackgroundColor(current, settings) !== null;
        if (stillNeedsDarkening) {
          setInlineProp(el, st, "background-color", st.baseBgInlineValue, "important");
          st.baseBgInlineValue = el.style.getPropertyValue("background-color");
          stats.forcedImportant++;
        }
      }
    }

    // --- Background image (gradients / decorative textures) ---
    if (st.needGrCheck || (force && st.appliedGrComputed)) {
      st.needGrCheck = false;
      if (st.baseGrInlineValue && st.appliedGrComputed && cs.backgroundImage !== st.appliedGrComputed) {
        setInlineProp(el, st, "background-image", st.baseGrInlineValue, "important");
        st.baseGrInlineValue = el.style.getPropertyValue("background-image");
        st.appliedGrInlineVal = st.baseGrInlineValue;
        st.appliedGrComputed = getComputedStyle(el).backgroundImage;
        stats.forcedImportant++;
      }
    }

    // --- Border color ---
    if (st.needBdCheck || (force && st.appliedBdObj)) {
      st.needBdCheck = false;
      if (st.appliedBdObj && st.baseBdInlineValue && !colorMatchesCss(cs.borderTopColor, st.appliedBdObj)) {
        const current = parseColorCached(cs.borderTopColor);
        if (current && C.mapBorderColor(current, settings) !== null) {
          setInlineProp(el, st, "border-color", st.baseBdInlineValue, "important");
          st.baseBdInlineValue = el.style.getPropertyValue("border-color");
          stats.forcedImportant++;
        }
      }
    }

    // --- Text color ---
    if (st.needFgCheck || (force && st.appliedFgObj)) {
      st.needFgCheck = false;
      if (st.appliedFgObj && st.baseFgInlineValue && !colorMatchesCss(cs.color, st.appliedFgObj)) {
        const current = parseColorCached(cs.color);
        const bg = (st.ctx && st.ctx.bg) || { r: 20, g: 22, b: 28, a: 1 };
        if (current) {
          const opaque = current.a < 0.999 ? C.composite(current, bg) : current;
          if (C.contrastRatio(opaque, bg) < 3.0) {
            setInlineProp(el, st, "color", st.baseFgInlineValue, "important");
            st.baseFgInlineValue = el.style.getPropertyValue("color");
            stats.forcedImportant++;
          }
        }
      }
    }

    // --- SVG icon fill ---
    if (st.needIcCheck || (force && st.appliedIcObj)) {
      st.needIcCheck = false;
      if (st.appliedIcObj && st.baseIcInlineValue && !colorMatchesCss(cs.fill, st.appliedIcObj)) {
        const current = parseColorCached(cs.fill);
        if (current && C.luminance(current) < 0.15) {
          setInlineProp(el, st, "fill", st.baseIcInlineValue, "important");
          st.baseIcInlineValue = el.style.getPropertyValue("fill");
          stats.forcedImportant++;
        }
      }
    }
  }

  /* -------------------- Per-element processing -------------------- */

  function processElement(el, parentCtx, isFullScan) {
    if (!el || el.nodeType !== 1) return { ctx: parentCtx, skipChildren: true };
    const tag = el.tagName;
    if (SKIP_TAGS.has(tag)) return { ctx: parentCtx, skipChildren: true };

    if (MEDIA_TAGS.has(tag) || isSkippableNativeControl(el)) {
      return { ctx: parentCtx, skipChildren: false };
    }

    const st = getState(el);
    const cs = getComputedStyle(el);

    if (cs.display === "none") return { ctx: parentCtx, skipChildren: true };
    if (cs.visibility === "hidden" || cs.opacity === "0") return { ctx: parentCtx, skipChildren: false };

    if (el.namespaceURI === SVG_NS) {
      processSvgShape(el, tag, cs, st, parentCtx);
      return { ctx: parentCtx, skipChildren: false };
    }

    // Remember likely overlay containers for the post-scan pseudo-element pass (light DOM only).
    if (el.getRootNode() === document) {
      if (tag === "BODY" || tag === "HTML" || cs.position === "fixed") {
        pseudoCandidates.add(el);
      } else if ((cs.position === "absolute" || tag === "MAIN" || tag === "SECTION" || tag === "HEADER" || tag === "FOOTER") && pseudoCandidates.size < 160) {
        pseudoCandidates.add(el);
      }
    }

    // Restore any previous hover override before reading base state.
    if (st.hoverBgApplied) restoreBaseBgInline(el, st);
    if (st.hoverFgApplied) restoreBaseFgInline(el, st);

    // --- Background color ---
    // Never mistake our own mapped dark color for the site's original color, otherwise
    // a re-scan would clear the override and flash the site's bright red/white back in.
    let origBgStr;
    if (
      st.inlineWritten &&
      st.inlineWritten["background-color"] !== undefined &&
      el.style.getPropertyValue("background-color") === st.inlineWritten["background-color"]
    ) {
      origBgStr = readSiteBg(el, cs, st);
    } else {
      origBgStr = cs.backgroundColor;
    }
    st.baseBgOrigStr = origBgStr;

    const bgColor = parseColorCached(origBgStr);
    const mappedBg = bgColor ? C.mapBackgroundColor(bgColor, settings) : null;

    const finalBg =
      mappedBg && mappedBg.a > 0
        ? C.composite(mappedBg, parentCtx.bg)
        : bgColor && bgColor.a > 0
        ? C.composite(bgColor, parentCtx.bg)
        : parentCtx.bg;

    if (mappedBg) {
      const mappedCss = C.formatColor(mappedBg);
      setInlineProp(el, st, "background-color", mappedCss);
      st.appliedBgObj = mappedBg;
      st.baseBgInlineValue = el.style.getPropertyValue("background-color");
      st.baseBgOrigStr = origBgStr;
      st.rootCanvasFallback = false;
      if (!el.hasAttribute(ATTR_BG)) el.setAttribute(ATTR_BG, "1");
      bumpStat(st, "bgDarkened");
      if (st.inlineWrittenPrio["background-color"] !== "important") {
        st.needBgCheck = true;
        scheduleVerify(el);
      }
    } else {
      clearMapped(el, st, ATTR_BG, "background-color");
      st.appliedBgObj = null;
      st.baseBgInlineValue = null;
      if (bgColor && C.luminance(bgColor) < C.darkLuminanceCutoff(settings) && bgColor.a > 0.2) {
        bumpStat(st, "bgLeftDark");
      }
      // Root canvas fallback: if html has no opaque background of its own, paint the dark canvas.
      if (el === document.documentElement && (!bgColor || bgColor.a < 0.999)) {
        const canvasCss = C.formatColor(canvasColor(settings));
        setInlineProp(el, st, "background-color", canvasCss);
        st.baseBgInlineValue = el.style.getPropertyValue("background-color");
        st.rootCanvasFallback = true;
      }
    }

    // Root always gets color-scheme: dark while active (native controls, scrollbars, form fields).
    if (el === document.documentElement) {
      setInlineProp(el, st, "color-scheme", "dark");
    }

    // --- Background images: pure gradients darkened, decorative url() textures overlaid ---
    const origBgImg = resolveOrigBgImg(el, cs, st);
    st.origBgImg = origBgImg;
    const gradMapped = C.mapGradientImage(origBgImg, settings);
    const bgMode = C.normalizeBgImageMode(settings.backgroundImages);
    let overlayApplied = null;
    if (!gradMapped && bgMode !== "off" && C.hasUrlImage(origBgImg)) {
      const probeRec = probeRecordFor(origBgImg);
      if (shouldDarkenUrlBackground(el, tag, cs, bgMode, hasDirectText(el), probeRec)) {
        overlayApplied = C.mapBackgroundImage(origBgImg, settings);
      }
      if (
        !overlayApplied &&
        bgMode === "smart" &&
        !repeatsAnyLayer(cs.backgroundRepeat) &&
        !/cover|contain/.test(cs.backgroundSize || "")
      ) {
        requestBackdropProbe(el, origBgImg);
      }
    }
    const newBgImg = gradMapped || overlayApplied;

    if (newBgImg) {
      setInlineProp(el, st, "background-image", newBgImg);
      st.appliedGrInlineVal = el.style.getPropertyValue("background-image");
      st.baseGrInlineValue = st.appliedGrInlineVal;
      st.appliedGrKind = gradMapped ? "gradient" : "overlay";
      st.appliedGrComputed = getComputedStyle(el).backgroundImage;
      if (!el.hasAttribute(ATTR_GR)) el.setAttribute(ATTR_GR, "1");
      bumpStat(st, gradMapped ? "gradientsDarkened" : "bgImagesDarkened");
      if (st.inlineWrittenPrio["background-image"] !== "important") {
        st.needGrCheck = true;
        scheduleVerify(el);
      }
    } else {
      clearMapped(el, st, ATTR_GR, "background-image");
      st.appliedGrInlineVal = null;
      st.baseGrInlineValue = null;
      st.appliedGrComputed = null;
      st.appliedGrKind = null;
    }

    // --- Effective text background & image-behind flag ---
    let finalBgForText = finalBg;
    if (overlayApplied) {
      const ov = C.backgroundImageOverlay(settings);
      finalBgForText = C.composite({ r: ov.r, g: ov.g, b: ov.b, a: ov.a }, finalBg);
    }
    const selfOpacity = mappedBg ? mappedBg.a : bgColor ? bgColor.a : 0;
    const imageOnSelf = C.hasUrlImage(origBgImg) && !overlayApplied;
    const imageBehind = imageOnSelf || (selfOpacity < 0.85 && parentCtx.imageBehind);

    // --- Borders (only when all 4 sides share a light color) ---
    if (
      parseFloat(cs.borderTopWidth) > 0 &&
      cs.borderTopStyle !== "none" &&
      cs.borderTopColor === cs.borderBottomColor &&
      cs.borderTopColor === cs.borderLeftColor &&
      cs.borderTopColor === cs.borderRightColor
    ) {
      let origBdStr = cs.borderTopColor;
      if (st.inlineWritten && st.inlineWritten["border-color"] !== undefined) {
        if (el.style.getPropertyValue("border-color") === st.inlineWritten["border-color"] && st.origBdCss) {
          origBdStr = st.origBdCss;
        }
      }
      st.origBdCss = origBdStr;
      const bdColor = parseColorCached(origBdStr);
      const mappedBd = bdColor ? C.mapBorderColor(bdColor, settings) : null;
      if (mappedBd) {
        setInlineProp(el, st, "border-color", C.formatColor(mappedBd));
        st.appliedBdObj = mappedBd;
        st.baseBdInlineValue = el.style.getPropertyValue("border-color");
        if (!el.hasAttribute(ATTR_BD)) el.setAttribute(ATTR_BD, "1");
        if (st.inlineWrittenPrio["border-color"] !== "important") {
          st.needBdCheck = true;
          scheduleVerify(el);
        }
      } else {
        clearMapped(el, st, ATTR_BD, "border-color");
        st.appliedBdObj = null;
        st.baseBdInlineValue = null;
      }
    } else {
      clearMapped(el, st, ATTR_BD, "border-color");
      st.appliedBdObj = null;
      st.baseBdInlineValue = null;
    }

    // --- Text contrast guard ---
    if (hasDirectText(el)) {
      let origFgStr = cs.color;
      if (st.inlineWritten && st.inlineWritten.color !== undefined) {
        if (el.style.getPropertyValue("color") === st.inlineWritten.color && st.origFgCss) {
          origFgStr = st.origFgCss;
        } else if (st.hoverFgApplied) {
          origFgStr = st.origFgCss || cs.color;
        }
      }
      st.origFgCss = origFgStr;
      const fgColor = parseColorCached(origFgStr);

      if (fgColor) {
        const fontSize = parseFloat(cs.fontSize) || 16;
        let weight = parseInt(cs.fontWeight, 10);
        if (!isFinite(weight)) weight = cs.fontWeight === "bold" ? 700 : 400;
        const largeText = fontSize >= 24 || (fontSize >= 18.66 && weight >= 700);

        const adjusted = settings.textGuard && !imageBehind
          ? C.adjustTextColor(fgColor, finalBgForText, { largeText })
          : null;

        st.hoverFgApplied = false;
        if (adjusted) {
          const fgCss = C.formatColor(adjusted.color);
          setInlineProp(el, st, "color", fgCss);
          st.appliedFgObj = adjusted.color;
          st.baseFgInlineValue = el.style.getPropertyValue("color");
          st.origFgCss = origFgStr;
          if (!el.hasAttribute(ATTR_FG)) el.setAttribute(ATTR_FG, "1");
          bumpStat(st, "textAdjusted");
          if (st.inlineWrittenPrio.color !== "important") {
            st.needFgCheck = true;
            scheduleVerify(el);
          }
        } else {
          clearMapped(el, st, ATTR_FG, "color");
          st.appliedFgObj = null;
          st.baseFgInlineValue = null;
          bumpStat(st, "textKept");
        }
      }
    } else {
      st.hoverFgApplied = false;
      clearMapped(el, st, ATTR_FG, "color");
      st.appliedFgObj = null;
      st.baseFgInlineValue = null;
    }

    st.ctx = { bg: finalBgForText, imageBehind };
    if (isFullScan) stats.scanned++;

    if (el.shadowRoot) {
      observeShadowRoot(el.shadowRoot);
      attachHoverListeners(el.shadowRoot);
    }

    return { ctx: st.ctx, skipChildren: false };
  }

  function processSvgShape(el, tag, cs, st, parentCtx) {
    if (!settings.iconGuard) {
      clearMapped(el, st, ATTR_IC, "fill");
      st.appliedIcObj = null;
      st.baseIcInlineValue = null;
      return;
    }
    const local = (el.localName || tag || "").toLowerCase();
    if (!ICON_SHAPE_TAGS.has(local) || isInsideSkippedSvgSection(el)) return;
    const fillRaw = cs.fill;
    if (!fillRaw || fillRaw === "none" || fillRaw.indexOf("url(") === 0) return;

    let origFillStr = fillRaw;
    if (st.inlineWritten && st.inlineWritten.fill !== undefined) {
      if (el.style.getPropertyValue("fill") === st.inlineWritten.fill && st.origIcCss) {
        origFillStr = st.origIcCss;
      }
    }
    st.origIcCss = origFillStr;
    const fillColor = parseColorCached(origFillStr);
    if (!fillColor || fillColor.a < 0.35) return;

    if (C.luminance(fillColor) < 0.15) {
      const ratio = C.contrastRatio(fillColor, parentCtx.bg);
      if (ratio < 2.6) {
        const hsl = C.rgbToHsl(fillColor);
        const rgb = C.hslToRgb(hsl.h, Math.min(hsl.s, 0.2), 0.84);
        setInlineProp(el, st, "fill", C.formatColor(rgb));
        st.appliedIcObj = rgb;
        st.baseIcInlineValue = el.style.getPropertyValue("fill");
        if (!el.hasAttribute(ATTR_IC)) el.setAttribute(ATTR_IC, "1");
        bumpStat(st, "iconsAdjusted");
        if (st.inlineWrittenPrio.fill !== "important") {
          st.needIcCheck = true;
          scheduleVerify(el);
        }
        return;
      }
    }
    clearMapped(el, st, ATTR_IC, "fill");
    st.appliedIcObj = null;
    st.baseIcInlineValue = null;
  }

  /* -------------------- Pseudo-element overlays (::before / ::after) -------------------- */

  function ensurePseudoSheet() {
    if (pseudoSheet) return true;
    try {
      if (typeof CSSStyleSheet === "function" && "replaceSync" in CSSStyleSheet.prototype && "adoptedStyleSheets" in document) {
        pseudoSheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, pseudoSheet];
        return true;
      }
    } catch (_) {}
    return false;
  }

  function schedulePseudoFlush() {
    if (pseudoFlushTimer != null) return;
    pseudoFlushTimer = setTimeout(() => {
      pseudoFlushTimer = null;
      if (!pseudoSheet) return;
      try {
        pseudoSheet.replaceSync(Array.from(pseudoRuleMap.values()).join("\n"));
      } catch (_) {}
    }, 30);
  }

  function setPseudoRule(el, which, key, decls) {
    if (!ensurePseudoSheet()) return false;
    const attr = which === "before" ? ATTR_BEFORE : ATTR_AFTER;
    pseudoRuleMap.set(attr + ":" + key, "[" + attr + '="' + key + '"]::' + which + " { " + decls + " }");
    if (el.getAttribute(attr) !== String(key)) el.setAttribute(attr, String(key));
    touched.add(el);
    schedulePseudoFlush();
    return true;
  }

  function clearPseudoRule(el, st, which) {
    const attr = which === "before" ? ATTR_BEFORE : ATTR_AFTER;
    if (el.hasAttribute(attr)) {
      const key = el.getAttribute(attr);
      pseudoRuleMap.delete(attr + ":" + key);
      el.removeAttribute(attr);
      schedulePseudoFlush();
    }
    if (st && st.pseudo) delete st.pseudo[which];
  }

  function schedulePseudoPass(delay) {
    if (pseudoPassTimer != null) clearTimeout(pseudoPassTimer);
    pseudoPassTimer = setTimeout(() => {
      pseudoPassTimer = null;
      processPseudoOverlays();
    }, delay == null ? 260 : delay);
  }

  function processPseudoOverlays() {
    if (state !== "active") return;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const vpArea = vw * vh;
    const candidates = Array.from(pseudoCandidates);
    let checked = 0;

    for (const el of candidates) {
      if (checked > 160) break;
      if (!el || !el.isConnected) continue;
      if (el.getRootNode() !== document) continue; // document stylesheet can't target shadow internals
      const tag = el.tagName;
      if (MEDIA_TAGS.has(tag) || SKIP_TAGS.has(tag)) continue;
      const st = stateMap.get(el);
      if (!st) continue;
      let rect;
      try { rect = el.getBoundingClientRect(); } catch (_) { continue; }
      const hostArea = tag === "HTML" || tag === "BODY" ? vpArea : rect.width * rect.height;
      if (hostArea < 2500) continue;
      checked++;

      for (const which of ["before", "after"]) {
        let pcs;
        try { pcs = getComputedStyle(el, "::" + which); } catch (_) { continue; }
        const content = pcs.content;
        const hasContent = content && content !== "none" && content !== "normal";
        const pos = pcs.position;
        const positioned = pos === "absolute" || pos === "fixed";
        if (!hasContent || !positioned) {
          clearPseudoRule(el, st, which);
          continue;
        }
        const pw = parseFloat(pcs.width) || 0;
        const ph = parseFloat(pcs.height) || 0;
        const coversHost = tag === "HTML" || tag === "BODY"
          ? pw >= vw * 0.5 && ph >= vh * 0.5
          : pw >= rect.width * 0.45 && ph >= rect.height * 0.45;
        if (!coversHost) {
          clearPseudoRule(el, st, which);
          continue;
        }

        const bg = parseColorCached(pcs.backgroundColor);
        const bgImg = pcs.backgroundImage || "none";
        let key = st.pseudo && st.pseudo[which] ? st.pseudo[which].key : null;

        const mappedBg = bg && bg.a >= 0.5 ? C.mapBackgroundColor(bg, settings) : null;
        if (mappedBg) {
          if (!key) key = "p" + pseudoKey++;
          if (setPseudoRule(el, which, key, "background-color: " + C.formatColor(mappedBg) + " !important;")) {
            if (!st.pseudo) st.pseudo = {};
            st.pseudo[which] = { key };
            bumpStat(st, "pseudoDarkened");
          }
          continue;
        }

        const gradMapped = C.mapGradientImage(bgImg, settings);
        const mode = C.normalizeBgImageMode(settings.backgroundImages);
        const huge = pw >= vw * 0.6 && ph >= vh * 0.6;
        const overlay = !gradMapped && mode !== "off" && huge && C.hasUrlImage(bgImg) ? C.mapBackgroundImage(bgImg, settings) : null;
        if (gradMapped || overlay) {
          if (!key) key = "p" + pseudoKey++;
          if (setPseudoRule(el, which, key, "background-image: " + (gradMapped || overlay) + " !important;")) {
            if (!st.pseudo) st.pseudo = {};
            st.pseudo[which] = { key };
            bumpStat(st, "pseudoDarkened");
          }
          continue;
        }
        clearPseudoRule(el, st, which);
      }
    }
  }

  /* -------------------- Traversal & observers -------------------- */

  const OBS_OPTIONS = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      "class", "style", "hidden", "open", "fill", "type", "data-theme",
      "data-color-mode", "data-color-scheme", "data-bs-theme", "theme", "dark",
      "aria-expanded"
    ]
  };

  function observeShadowRoot(root) {
    if (!root || observedRoots.has(root)) return;
    observedRoots.add(root);
    attachHoverListeners(root);
    if (domObserver) {
      try { domObserver.observe(root, OBS_OPTIONS); } catch (_) {}
    } else {
      pendingShadowRoots.push(root);
    }
  }

  function startDomObserver() {
    stopDomObserver();
    domObserver = new MutationObserver(onMutations);
    pendingShadowRoots.length = 0;
    if (document.documentElement) {
      domObserver.observe(document.documentElement, OBS_OPTIONS);
      observedRoots.add(document.documentElement);
    }
    for (const root of pendingShadowRoots.splice(0)) {
      try { domObserver.observe(root, OBS_OPTIONS); } catch (_) {}
    }
    attachHoverListeners(document);
    startRootObserver();
  }

  function stopDomObserver() {
    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (rootObserver) {
      rootObserver.disconnect();
      rootObserver = null;
    }
    pendingSet.clear();
    if (pendingTimer != null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    verifySet.clear();
    if (verifyTimer != null) {
      clearTimeout(verifyTimer);
      verifyTimer = null;
    }
    if (verifyAllTimer != null) {
      clearTimeout(verifyAllTimer);
      verifyAllTimer = null;
    }
    if (pseudoPassTimer != null) {
      clearTimeout(pseudoPassTimer);
      pseudoPassTimer = null;
    }
    hoveredSet.clear();
    fullScanToken++;
    fullScanActive = false;
  }

  const ROOT_ATTR_FILTER = [
    "class", "style", "data-theme", "data-color-mode", "data-color-scheme",
    "data-bs-theme", "theme", "dark", "hidden"
  ];

  function startRootObserver() {
    if (rootObserver) rootObserver.disconnect();
    if (!document.documentElement) return;
    rootObserver = new MutationObserver((muts) => {
      let relevant = false;
      for (const m of muts) {
        if (m.type === "childList") {
          relevant = true;
          if (state === "active" && m.target) {
            for (const n of m.addedNodes) if (n.nodeType === 1) enqueue(n);
          }
        } else {
          if (m.target) {
            const st = stateMap.get(m.target);
            if (m.attributeName === "style" && st && st.expectedCssText === m.target.style.cssText) continue;
          }
          relevant = true;
        }
      }
      if (relevant) scheduleThemeRecheck(500);
    });
    rootObserver.observe(document.documentElement, { attributes: true, attributeFilter: ROOT_ATTR_FILTER, childList: true, subtree: false });
    if (document.body) {
      rootObserver.observe(document.body, { attributes: true, attributeFilter: ROOT_ATTR_FILTER });
    }
  }

  function onMutations(mutations) {
    if (state !== "active") return;
    let pseudoMaybe = false;
    for (const m of mutations) {
      if (m.type === "childList") {
        for (const n of m.addedNodes) {
          if (n.nodeType === 1) {
            if (n.shadowRoot) observeShadowRoot(n.shadowRoot);
            enqueueSubtree(n);
            if (n.tagName === "DIV" || n.tagName === "SECTION" || n.tagName === "MAIN" || n.tagName === "BODY") pseudoMaybe = true;
          }
        }
      } else if (m.type === "attributes") {
        const t = m.target;
        if (!t || t.nodeType !== 1) continue;
        if (t === document.documentElement || t === document.body) continue; // rootObserver handles these
        const st = stateMap.get(t);
        const isStyle = m.attributeName === "style";
        if (isStyle && st && st.expectedCssText === t.style.cssText) continue;
        if (st && isStyle && st.seenBgInline !== undefined) {
          const bgChanged = t.style.getPropertyValue("background-color") !== st.seenBgInline;
          const fgChanged = t.style.getPropertyValue("color") !== st.seenFgInline;
          if (!bgChanged && !fgChanged) {
            // Site is animating unrelated inline props (e.g. YouTube's transform scaleX).
            // Ignore it instead of rescanning and briefly flashing the original color.
            rememberInline(t, st);
            continue;
          }
        }
        if (st) {
          if (st.hoverBgApplied) st.baseBgInlineValue = null;
          if (m.attributeName === "class" || isStyle) {
            st.origFgCss = null;
            if (!st.hoverBgApplied && (m.attributeName === "class" ||
                t.style.getPropertyValue("background-color") !== st.seenBgInline)) {
              st.baseBgOrigStr = null;
            }
            pseudoMaybe = true;
          }
        }
        if (st && isStyle) rememberInline(t, st);
        enqueue(t);
      }
    }
    if (pseudoMaybe && pseudoPassTimer == null) schedulePseudoPass(700);
  }

  function enqueueSubtree(root) {
    enqueue(root);
    const walker = [root];
    while (walker.length) {
      const cur = walker.pop();
      if (!cur || cur.nodeType !== 1 || SKIP_TAGS.has(cur.tagName)) continue;
      const children = cur.children;
      for (let i = 0; i < children.length; i++) {
        enqueue(children[i]);
        walker.push(children[i]);
      }
      if (cur.shadowRoot) {
        observeShadowRoot(cur.shadowRoot);
        const sc = cur.shadowRoot.children;
        for (let i = 0; i < sc.length; i++) {
          enqueue(sc[i]);
          walker.push(sc[i]);
        }
      }
    }
  }

  function enqueue(el) {
    if (state !== "active" || !el) return;
    pendingSet.add(el);
    if (pendingTimer != null) return;
    pendingTimer = setTimeout(flushPending, 50);
  }

  function flushPending() {
    pendingTimer = null;
    if (state !== "active" || pendingSet.size === 0) return;
    const start = performance.now();
    const batch = [];
    for (const el of pendingSet) {
      batch.push(el);
      pendingSet.delete(el);
      if (batch.length >= 300) break;
    }
    for (let i = 0; i < batch.length; i++) {
      const el = batch[i];
      if (!el.isConnected) continue;
      const ctx = computeParentCtxFor(el);
      const res = processElement(el, ctx, false);
      if (!res.skipChildren && el.children) {
        for (let j = 0; j < el.children.length; j++) processElement(el.children[j], res.ctx, false);
      }
      if (performance.now() - start > 14) {
        for (let k = i + 1; k < batch.length; k++) pendingSet.add(batch[k]);
        break;
      }
    }
    if (pendingSet.size > 0 && pendingTimer == null) pendingTimer = setTimeout(flushPending, 20);
  }

  function computeParentCtxFor(el) {
    const chain = [];
    let cur = el.parentElement || (el.parentNode && el.parentNode.host) || null;
    while (cur) {
      const st = stateMap.get(cur);
      if (st && st.ctx) {
        let ctx = st.ctx;
        for (let i = chain.length - 1; i >= 0; i--) ctx = contextOnly(chain[i], ctx);
        return ctx;
      }
      chain.push(cur);
      cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || null;
    }
    let ctx = { bg: WHITE, imageBehind: false };
    for (let i = chain.length - 1; i >= 0; i--) ctx = contextOnly(chain[i], ctx);
    return ctx;
  }

  function contextOnly(el, parentCtx) {
    if (el.namespaceURI === SVG_NS) return parentCtx;
    const cs = getComputedStyle(el);
    const st = stateMap.get(el);
    const rawBgStr =
      st && st.baseBgOrigStr && st.appliedBgObj && colorMatchesCss(cs.backgroundColor, st.appliedBgObj)
        ? st.baseBgOrigStr
        : cs.backgroundColor;
    const bgColor = parseColorCached(rawBgStr);
    const mapped = bgColor ? C.mapBackgroundColor(bgColor, settings) : null;
    const layer = mapped || bgColor;
    let bg = layer && layer.a > 0 ? C.composite(layer, parentCtx.bg) : parentCtx.bg;
    const selfOpacity = mapped ? mapped.a : bgColor ? bgColor.a : 0;

    let origBgImg = cs.backgroundImage;
    let overlaid = false;
    if (st && st.appliedGrInlineVal && el.style.getPropertyValue("background-image") === st.appliedGrInlineVal && st.origBgImg) {
      origBgImg = st.origBgImg;
      if (st.appliedGrKind === "overlay") {
        overlaid = true;
        const ov = C.backgroundImageOverlay(settings);
        bg = C.composite({ r: ov.r, g: ov.g, b: ov.b, a: ov.a }, bg);
      }
    }
    const imageBehind = (C.hasUrlImage(origBgImg) && !overlaid) || (selfOpacity < 0.85 && parentCtx.imageBehind);
    return { bg, imageBehind };
  }

  function runFullScan() {
    if (state !== "active") return;
    const token = ++fullScanToken;
    fullScanActive = true;
    currentScanId++;
    stats = freshStats();
    pendingSet.clear();
    verifySet.clear();
    pseudoCandidates = new Set();

    const stack = [];
    const root = document.documentElement;
    if (!root) return;
    stack.push({ el: root, ctx: { bg: WHITE, imageBehind: false } });

    const runSlice = () => {
      if (token !== fullScanToken || state !== "active") return;
      const sliceStart = performance.now();
      while (stack.length && performance.now() - sliceStart < 14) {
        const item = stack.pop();
        const el = item.el;
        if (!el || el.nodeType !== 1 || SKIP_TAGS.has(el.tagName)) continue;
        if (!el.isConnected && el !== root && !(el.getRootNode && el.getRootNode().host)) continue;

        const res = processElement(el, item.ctx, true);
        if (res.skipChildren) continue;

        const children = el.children;
        for (let i = children.length - 1; i >= 0; i--) {
          stack.push({ el: children[i], ctx: res.ctx });
        }
        if (el.shadowRoot) {
          const sc = el.shadowRoot.children;
          for (let i = sc.length - 1; i >= 0; i--) {
            stack.push({ el: sc[i], ctx: res.ctx });
          }
        }
      }

      if (stack.length) {
        setTimeout(runSlice, 0);
      } else {
        fullScanActive = false;
        if (verifySet.size) {
          if (verifyTimer != null) clearTimeout(verifyTimer);
          verifyTimer = setTimeout(() => {
            verifyTimer = null;
            flushVerify();
          }, 220);
        }
        schedulePseudoPass(300);
        scheduleVerifyAll(450);
      }
    };

    setTimeout(runSlice, 0);
  }

  /* -------------------- Restore / activate -------------------- */

  function clearAllMappings() {
    for (const el of touched) {
      const st = stateMap.get(el);
      if (st) {
        st.hoverBgApplied = false;
        st.hoverFgApplied = false;
      }
      for (const prop of INLINE_PROPS) {
        if (st && st.inline && Object.prototype.hasOwnProperty.call(st.inline, prop)) {
          if (st.inlineWritten) st.inlineWritten[prop] = el.style.getPropertyValue(prop);
          restoreInlineProp(el, st, prop);
        }
      }
      for (const attr of [ATTR_BG, ATTR_FG, ATTR_BD, ATTR_IC, ATTR_GR, ATTR_BEFORE, ATTR_AFTER]) {
        if (el.hasAttribute(attr)) el.removeAttribute(attr);
      }
    }
    touched = new Set();
    stateMap = new WeakMap();
    hoveredSet.clear();
    pseudoCandidates = new Set();
    pseudoRuleMap = new Map();
    pseudoKey = 1;
    if (pseudoSheet) {
      try { pseudoSheet.replaceSync(""); } catch (_) {}
      try { document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== pseudoSheet); } catch (_) {}
      pseudoSheet = null;
    }
    if (document.documentElement) document.documentElement.removeAttribute(ATTR_ON);
  }

  function activate() {
    state = "active";
    nativeDarkStreak = 0;
    clearAllMappings();
    document.documentElement.setAttribute(ATTR_ON, "1");
    startDomObserver();
    runFullScan();
    scheduleRecurringChecks();
    reportBadge();
  }

  function deactivate(nextState) {
    state = nextState || "off";
    stopDomObserver();
    clearAllMappings();
    startRootObserver();
    scheduleRecurringChecks();
    reportBadge();
  }

  /* -------------------- Native dark viewport sampling -------------------- */

  function sampleNativeDark() {
    const docEl = document.documentElement;
    if (!docEl) return C.analyzeDarkCoverage([], {});
    const vw = window.innerWidth || docEl.clientWidth || 1200;
    const vh = window.innerHeight || docEl.clientHeight || 800;
    const cols = 8;
    const rows = 6;

    const gridStacks = [];
    const surfaceSet = new Set();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = Math.min(vw - 1, Math.floor(((c + 0.5) / cols) * vw));
        const y = Math.min(vh - 1, Math.floor(((r + 0.5) / rows) * vh));
        let stack = [];
        try { stack = document.elementsFromPoint(x, y) || []; } catch (_) { stack = []; }
        gridStacks.push(stack);
        for (const el of stack) {
          if (el && el.nodeType === 1) surfaceSet.add(el);
        }
      }
    }
    surfaceSet.add(docEl);
    if (document.body) surfaceSet.add(document.body);

    // Synchronously reveal the site's true underlying colors (no paint occurs mid-task).
    const savedInline = [];
    const sampleProps = ["background-color", "color-scheme"];
    try {
      for (const el of surfaceSet) {
        const st = stateMap.get(el);
        if (!st || !st.inlineWritten) continue;
        for (const prop of sampleProps) {
          if (st.inlineWritten[prop] !== undefined) {
            savedInline.push([el, prop, el.style.getPropertyValue(prop), el.style.getPropertyPriority(prop)]);
            const orig = st.inline && st.inline[prop];
            if (orig && orig.value) el.style.setProperty(prop, orig.value, orig.priority);
            else el.style.removeProperty(prop);
          }
        }
      }

      const styleCache = new Map();
      const getCS = (el) => {
        if (!styleCache.has(el)) styleCache.set(el, getComputedStyle(el));
        return styleCache.get(el);
      };

      const computeEffBg = (el) => {
        const chain = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
          const bg = parseColorCached(getCS(cur).backgroundColor);
          chain.push(bg);
          if (bg && bg.a >= 0.999) break;
          cur = cur.parentElement || (cur.parentNode && cur.parentNode.host) || null;
        }
        let out = WHITE;
        for (let i = chain.length - 1; i >= 0; i--) {
          const c = chain[i];
          if (c && c.a > 0) out = C.composite(c, out);
        }
        return out;
      };

      const samples = [];
      for (const stack of gridStacks) {
        let recorded = false;
        for (const el of stack) {
          if (!el || el.nodeType !== 1) continue;
          const tag = el.tagName;
          if (tag === "SCRIPT" || tag === "STYLE" || tag === "HTML" || tag === "BODY") continue;
          if (MEDIA_TAGS.has(tag)) {
            samples.push({ mediaOnly: true });
            recorded = true;
            break;
          }
          const cs = getCS(el);
          if (cs.display === "none" || cs.visibility === "hidden") continue;
          const bg = parseColorCached(cs.backgroundColor);
          if (bg && bg.a >= 0.25) {
            // A url() background image paints over its background color; brightness is
            // unknown without pixels, so don't count it as evidence of a native dark theme.
            if (C.hasUrlImage(cs.backgroundImage)) {
              samples.push({ lum: 0.5, isDark: false });
            } else {
              const eff = computeEffBg(el);
              const lum = C.luminance(eff);
              samples.push({ lum, isDark: lum < 0.2 });
            }
            recorded = true;
            break;
          }
          if (cs.backgroundImage && cs.backgroundImage.indexOf("gradient(") !== -1) {
            samples.push({ lum: 0.5, isDark: false });
            recorded = true;
            break;
          }
        }
        if (!recorded) {
          const eff = computeEffBg(docEl);
          const lum = C.luminance(eff);
          samples.push({ lum, isDark: lum < 0.2 });
        }
      }

      const htmlCs = getCS(docEl);
      const bodyEl = document.body || docEl;
      const bodyCs = getCS(bodyEl);
      const htmlEff = computeEffBg(docEl);
      const bodyEff = computeEffBg(bodyEl);
      const bodyText = parseColorCached(bodyCs.color) || parseColorCached(htmlCs.color) || { r: 0, g: 0, b: 0, a: 1 };
      const csDarkRaw = htmlCs.colorScheme || "";
      const htmlImageBacked = C.hasUrlImage(htmlCs.backgroundImage);
      const bodyImageBacked = C.hasUrlImage(bodyCs.backgroundImage);

      return C.analyzeDarkCoverage(samples, {
        // Image-backed canvases are handled by overlay darkening, so don't let their
        // background-color alone make Auto mode think the site is natively dark.
        htmlLum: htmlImageBacked ? 1 : C.luminance(htmlEff),
        bodyLum: bodyImageBacked ? 1 : C.luminance(bodyEff),
        bodyTextLum: C.luminance(bodyText),
        colorSchemeDark: csDarkRaw.indexOf("dark") !== -1
      });
    } finally {
      for (const [el, prop, val, prio] of savedInline) {
        if (val) el.style.setProperty(prop, val, prio);
        else el.style.removeProperty(prop);
      }
      for (const el of surfaceSet) {
        const st = stateMap.get(el);
        if (st) st.expectedCssText = el.style.cssText;
      }
    }
  }

  function decideFromSettingsAndSite(forceScan) {
    siteMode = C.effectiveSiteMode(settings, hostKey);
    const enabled = settings.globalEnabled && siteMode !== "off";

    if (!enabled) {
      if (state !== "off") deactivate("off");
      else reportBadge();
      return;
    }

    if (siteMode === "on") {
      if (state !== "active") activate();
      else if (forceScan) runFullScan();
      return;
    }

    nativeInfo = sampleNativeDark();
    lastNativeCheckAt = Date.now();

    if (nativeInfo.isNativeDark) {
      nativeDarkStreak = 0;
      if (state !== "native-dark") deactivate("native-dark");
    } else {
      nativeDarkStreak = 0;
      if (state !== "active") activate();
      else if (forceScan) runFullScan();
    }
  }

  function scheduleThemeRecheck(delayMs) {
    if (themeCheckTimer != null) clearTimeout(themeCheckTimer);
    themeCheckTimer = setTimeout(() => {
      themeCheckTimer = null;
      if (siteMode !== "auto" || !settings.globalEnabled) return;
      const prevState = state;
      decideFromSettingsAndSite(false);
      if (state === "active" && prevState === "active") runFullScan();
    }, delayMs);
  }

  function scheduleRecurringChecks() {
    if (recheckTimer != null) {
      clearInterval(recheckTimer);
      recheckTimer = null;
    }
    recheckTimer = setInterval(() => {
      if (siteMode !== "auto" || !settings.globalEnabled) return;
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastNativeCheckAt < 2800) return;
      lastNativeCheckAt = Date.now();
      const info = sampleNativeDark();
      nativeInfo = info;
      if (state === "active" && info.isNativeDark) {
        nativeDarkStreak++;
        if (info.darkRatio >= 0.62 || nativeDarkStreak >= 2) deactivate("native-dark");
      } else if (state === "native-dark" && !info.isNativeDark) {
        nativeDarkStreak = 0;
        activate();
      } else {
        nativeDarkStreak = 0;
      }
    }, 3500);
  }

  /* -------------------- Diagnostics report -------------------- */

  function describeSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const cls = typeof el.className === "string" ? el.className.trim() : (el.className && el.className.baseVal) || "";
    if (cls) s += "." + cls.split(/\s+/).slice(0, 3).join(".");
    let cur = el.parentElement;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 2 && cur !== document.body) {
      let ps = cur.tagName.toLowerCase();
      if (cur.id) ps += "#" + cur.id;
      const pcls = typeof cur.className === "string" ? cur.className.trim() : "";
      if (pcls) ps += "." + pcls.split(/\s+/).slice(0, 2).join(".");
      s = ps + " > " + s;
      cur = cur.parentElement;
      depth++;
    }
    return s;
  }

  function buildDiagnostics() {
    const de = document.documentElement;
    const body = document.body;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 800;
    const comp = (fg, bg) => {
      const a = fg.a + bg.a * (1 - fg.a);
      if (a <= 0) return { r: 0, g: 0, b: 0, a: 0 };
      return {
        r: (fg.r * fg.a + bg.r * bg.a * (1 - fg.a)) / a,
        g: (fg.g * fg.a + bg.g * bg.a * (1 - fg.a)) / a,
        b: (fg.b * fg.a + bg.b * bg.a * (1 - fg.a)) / a,
        a
      };
    };
    const effBg = (el) => {
      const chain = [];
      let cur = el;
      while (cur && cur.nodeType === 1) {
        const cs = getComputedStyle(cur);
        const bg = parseColorCached(cs.backgroundColor);
        chain.push(bg);
        if (bg && bg.a >= 0.999) break;
        cur = cur.parentElement;
      }
      let out = WHITE;
      for (let i = chain.length - 1; i >= 0; i--) if (chain[i] && chain[i].a > 0) out = comp(chain[i], out);
      return out;
    };

    const bright = [];
    const all = document.querySelectorAll("*");
    for (const el of all) {
      if (bright.length >= 30) break;
      const tag = el.tagName;
      if (MEDIA_TAGS.has(tag) || SKIP_TAGS.has(tag)) continue;
      const cs = getComputedStyle(el);
      if (cs.display === "none" || cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      const w = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const h = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const area = w * h;
      if (area < 3000) continue;
      const bg = parseColorCached(cs.backgroundColor);
      const hasOwnBg = bg && bg.a >= 0.15;
      const eff = effBg(el);
      const lum = C.luminance(eff);
      const hasImg = C.hasUrlImage(cs.backgroundImage);
      if ((hasOwnBg && lum > 0.2) || (hasImg && lum > 0.2)) {
        bright.push({
          selector: describeSelector(el),
          area: Math.round(area),
          bg: cs.backgroundColor,
          effLum: +lum.toFixed(3),
          bgImage: (cs.backgroundImage || "none").slice(0, 160),
          inlineBg: el.style.getPropertyValue("background-color") || null,
          inlineBgPriority: el.style.getPropertyPriority("background-color") || "",
          inlineBgImage: (el.style.getPropertyValue("background-image") || "").slice(0, 120) || null,
          position: cs.position,
          hasDirectText: hasDirectText(el)
        });
      }
    }
    bright.sort((a, b) => b.area - a.area);

    const countAttrs = (sel) => { try { return document.querySelectorAll(sel).length; } catch (_) { return 0; } };
    return {
      generatedAt: new Date().toISOString(),
      extensionVersion: "1.1.3",
      url: location.href,
      hostname: hostKey,
      viewport: { width: vw, height: vh },
      status: getStatusPayload(),
      root: {
        htmlBg: de ? getComputedStyle(de).backgroundColor : null,
        htmlBgImage: de ? getComputedStyle(de).backgroundImage : null,
        htmlColorScheme: de ? getComputedStyle(de).colorScheme : null,
        htmlInline: de ? de.style.cssText : null,
        bodyBg: body ? getComputedStyle(body).backgroundColor : null,
        bodyBgImage: body ? getComputedStyle(body).backgroundImage : null,
        bodyColor: body ? getComputedStyle(body).color : null,
        bodyInline: body ? body.style.cssText : null
      },
      counts: {
        elements: all.length,
        bgAttrs: countAttrs("[" + ATTR_BG + "]"),
        fgAttrs: countAttrs("[" + ATTR_FG + "]"),
        bgImageAttrs: countAttrs("[" + ATTR_GR + "]"),
        pseudoAttrs: countAttrs("[" + ATTR_BEFORE + "],[" + ATTR_AFTER + "]"),
        iframes: countAttrs("iframe"),
        shadowHosts: Array.from(all).filter((e) => e.shadowRoot).length
      },
      settings: {
        theme: settings.theme,
        darkness: settings.darkness,
        textGuard: settings.textGuard,
        iconGuard: settings.iconGuard,
        backgroundImages: settings.backgroundImages
      },
      brightSurfaces: bright
    };
  }

  /* -------------------- Messaging, storage & boot -------------------- */

  function getStatusPayload() {
    return {
      hostname: hostKey,
      url: location.href,
      isTopFrame: window.top === window.self,
      state,
      siteMode,
      defaultMode: settings.defaultMode,
      globalEnabled: settings.globalEnabled,
      theme: settings.theme,
      darkness: settings.darkness,
      textGuard: settings.textGuard,
      iconGuard: settings.iconGuard,
      backgroundImages: settings.backgroundImages,
      nativeInfo,
      stats
    };
  }

  function reportBadge() {
    try {
      if (chrome && chrome.runtime && chrome.runtime.sendMessage) {
        const p = chrome.runtime.sendMessage({ type: "dp:badge", state });
        if (p && typeof p.catch === "function") p.catch(() => {});
      }
    } catch (_) {}
  }

  function applySettingsObject(nextRaw, forceFullRescan) {
    settings = mergeSettings(nextRaw);
    hostKey = getHostKey();
    const prevSiteMode = siteMode;
    const nextSiteMode = C.effectiveSiteMode(settings, hostKey);

    if (!settings.globalEnabled || nextSiteMode === "off") {
      if (state !== "off") deactivate("off");
      else reportBadge();
      return;
    }
    if (nextSiteMode === "on") {
      if (state !== "active") activate();
      else runFullScan();
      return;
    }
    if (state === "active" && prevSiteMode === nextSiteMode) {
      runFullScan();
      return;
    }
    decideFromSettingsAndSite(!!forceFullRescan);
  }

  function handleStorageChanged(changes, area) {
    if (area !== "local" || !changes || !changes[STORAGE_KEY]) return;
    applySettingsObject(changes[STORAGE_KEY].newValue, true);
  }

  function setupMessageListener() {
    if (!(chrome && chrome.runtime && chrome.runtime.onMessage)) return;
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== "string") return false;
      if (msg.type === "dp:getStatus") {
        sendResponse({ ok: true, status: getStatusPayload() });
        return false;
      }
      if (msg.type === "dp:rescan") {
        hostKey = getHostKey();
        if (state === "active") runFullScan();
        else decideFromSettingsAndSite(true);
        setTimeout(() => sendResponse({ ok: true, status: getStatusPayload() }), 180);
        return true;
      }
      if (msg.type === "dp:refresh") {
        loadSettingsFromStorage().then(() => {
          applySettingsObject(settings, true);
          sendResponse({ ok: true, status: getStatusPayload() });
        });
        return true;
      }
      if (msg.type === "dp:diagnose") {
        try {
          sendResponse({ ok: true, report: buildDiagnostics() });
        } catch (err) {
          sendResponse({ ok: false, error: String(err && err.message ? err.message : err) });
        }
        return false;
      }
      return false;
    });
  }

  async function loadSettingsFromStorage() {
    const area = safeStorageArea();
    if (!area) return;
    try {
      const data = await area.get(STORAGE_KEY);
      settings = mergeSettings(data ? data[STORAGE_KEY] : null);
    } catch (_) {
      settings = mergeSettings(null);
    }
    hostKey = getHostKey();
    siteMode = C.effectiveSiteMode(settings, hostKey);
  }

  function startEarlyThemeWatch() {
    startRootObserver();
    const onDomReady = () => {
      startRootObserver();
      if (state === "active") {
        startDomObserver();
        if (!fullScanActive) runFullScan();
        else scheduleVerifyAll(400);
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", onDomReady, { once: true });
    } else {
      setTimeout(onDomReady, 0);
    }
    const onPageLoad = () => {
      if (siteMode === "auto" && settings.globalEnabled) scheduleThemeRecheck(250);
      if (state === "active") scheduleVerifyAll(500);
    };
    if (document.readyState === "complete") {
      setTimeout(onPageLoad, 0);
    } else {
      window.addEventListener("load", onPageLoad, { once: true });
    }
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && siteMode === "auto" && settings.globalEnabled) {
        scheduleThemeRecheck(200);
      }
    });
    setTimeout(() => {
      if (siteMode === "auto" && settings.globalEnabled) decideFromSettingsAndSite(false);
      if (state === "active") scheduleVerifyAll(300);
    }, 900);
  }

  async function init() {
    await loadSettingsFromStorage();
    setupMessageListener();
    const area = safeStorageArea();
    if (area && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener(handleStorageChanged);
    }

    decideFromSettingsAndSite(true);
    startEarlyThemeWatch();
    startRootObserver();
  }

  if (document.documentElement) init();
  else {
    const t = setInterval(() => {
      if (document.documentElement) {
        clearInterval(t);
        init();
      }
    }, 5);
  }
})();
