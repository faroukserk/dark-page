"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const C = require("../src/core.js");

const S = Object.assign({}, C.DEFAULT_SETTINGS);

test("parseColor handles hex, rgb/rgba slash & comma, hsl, color(srgb), names", () => {
  assert.deepEqual(C.parseColor("#ff8800"), { r: 255, g: 136, b: 0, a: 1 });
  assert.equal(C.parseColor("#0008").a, 0x88 / 255);
  assert.deepEqual(C.parseColor("rgb(10, 20, 30)"), { r: 10, g: 20, b: 30, a: 1 });
  assert.deepEqual(C.parseColor("rgb(10 20 30 / 50%)"), { r: 10, g: 20, b: 30, a: 0.5 });
  assert.deepEqual(C.parseColor("rgba(255, 0, 0, 0.25)"), { r: 255, g: 0, b: 0, a: 0.25 });
  const hsl = C.parseColor("hsl(120, 100%, 50%)");
  assert.equal(Math.round(hsl.g), 255);
  assert.equal(Math.round(hsl.r), 0);
  const srgb = C.parseColor("color(srgb 1 0 0.501961)");
  assert.equal(Math.round(srgb.r), 255);
  assert.equal(Math.round(srgb.b), 128);
  assert.deepEqual(C.parseColor("white"), { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(C.parseColor("none"), null);
});

test("luminance, contrast and alpha compositing match WCAG reference points", () => {
  assert.equal(C.luminance(C.parseColor("#000")), 0);
  assert.equal(C.luminance(C.parseColor("#fff")), 1);
  assert.equal(Math.round(C.contrastRatio(C.parseColor("#000"), C.parseColor("#fff"))), 21);
  const blended = C.composite({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(Math.abs(blended.r - 127.5) < 0.001);
});

test("white and neutral backgrounds become dark; dark surfaces stay untouched", () => {
  const white = C.mapBackgroundColor(C.parseColor("#ffffff"), S);
  assert.ok(white, "white should be mapped");
  assert.ok(C.luminance(white) < 0.03, "mapped white luminance should be dark");

  const offWhite = C.mapBackgroundColor(C.parseColor("#f6f7f9"), S);
  assert.ok(C.luminance(offWhite) > C.luminance(white), "off-white cards slightly elevated above white page");

  for (const hex of ["#000000", "#111111", "#0f172a", "#1e293b", "#222222"]) {
    assert.equal(C.mapBackgroundColor(C.parseColor(hex), S), null, hex + " should be left untouched");
  }
});

test("colored backgrounds keep hue while becoming dark", () => {
  const cases = [
    ["#fde047", "yellow"],
    ["#bfdbfe", "pastel blue"],
    ["#fbcfe8", "pink"],
    ["#86efac", "mint"],
    ["#fca5a5", "salmon"]
  ];
  for (const [hex, label] of cases) {
    const input = C.parseColor(hex);
    const out = C.mapBackgroundColor(input, S);
    const inH = C.rgbToHsl(input).h;
    const outH = C.rgbToHsl(out).h;
    assert.ok(C.hueDistance(inH, outH) < 6, label + " hue preserved (" + inH + " -> " + outH + ")");
    assert.ok(C.luminance(out) < 0.12, label + " luminance dark (" + C.luminance(out) + ")");
  }
});

test("alpha of semi-transparent backgrounds is preserved", () => {
  const out = C.mapBackgroundColor({ r: 255, g: 255, b: 255, a: 0.8 }, S);
  assert.equal(out.a, 0.8);
});

test("gradients with url() are never touched; pure light gradients darken", () => {
  assert.equal(C.mapGradientImage('linear-gradient(white, #eee), url("bg.png")', S), null);
  assert.equal(C.mapGradientImage('url("photo.jpg")', S), null);
  const g = C.mapGradientImage("linear-gradient(90deg, #ffffff 0%, #fef08a 100%)", S);
  assert.ok(g && g.startsWith("linear-gradient(90deg"));
  assert.ok(!g.includes("#ffffff"));
});

test("text contrast guard leaves readable text alone and fixes dark-on-dark", () => {
  const darkBg = C.parseColor("#15181f");
  const whiteText = C.parseColor("#e5e7eb");
  assert.equal(C.adjustTextColor(whiteText, darkBg, {}), null, "readable light text stays untouched");

  const blackText = C.parseColor("#111111");
  const fixed = C.adjustTextColor(blackText, darkBg, {});
  assert.ok(fixed, "black text on dark bg gets adjusted");
  assert.ok(C.contrastRatio(fixed.color, darkBg) >= 4.5, "fixed text reaches >= 4.5 contrast");
});

test("colored links preserve hue when brightened for contrast", () => {
  const darkBg = C.parseColor("#121418");
  const navyLink = C.parseColor("#1a0dab"); // classic Google link blue — invisible on dark
  const fixed = C.adjustTextColor(navyLink, darkBg, {});
  assert.ok(fixed);
  const inH = C.rgbToHsl(navyLink).h;
  const outH = C.rgbToHsl(fixed.color).h;
  assert.ok(C.hueDistance(inH, outH) < 4, "blue link stays blue");
  assert.ok(fixed.contrast >= 4.5);
});

test("strict mode contract: caller can skip text adjustments entirely", () => {
  // Engine only calls adjustTextColor when settings.textGuard is true (verified in DOM tests).
  assert.equal(typeof S.textGuard, "boolean");
  assert.equal(S.textGuard, true);
});

test("native dark analysis distinguishes native dark, light pages, dark headers and photos", () => {
  const mkSamples = (darkCount, lightCount, mediaCount) => {
    const arr = [];
    for (let i = 0; i < darkCount; i++) arr.push({ lum: 0.01, isDark: true });
    for (let i = 0; i < lightCount; i++) arr.push({ lum: 0.95, isDark: false });
    for (let i = 0; i < (mediaCount || 0); i++) arr.push({ mediaOnly: true });
    return arr;
  };

  const nativeDark = C.analyzeDarkCoverage(mkSamples(44, 4, 0), {
    htmlLum: 0.008, bodyLum: 0.01, bodyTextLum: 0.8, colorSchemeDark: true
  });
  assert.equal(nativeDark.isNativeDark, true);

  const whiteWithDarkHeader = C.analyzeDarkCoverage(mkSamples(6, 42, 0), {
    htmlLum: 1, bodyLum: 1, bodyTextLum: 0.01, colorSchemeDark: false
  });
  assert.equal(whiteWithDarkHeader.isNativeDark, false);

  const darkPhotoOnWhitePage = C.analyzeDarkCoverage(mkSamples(4, 24, 20), {
    htmlLum: 1, bodyLum: 1, bodyTextLum: 0.01, colorSchemeDark: false
  });
  assert.equal(darkPhotoOnWhitePage.isNativeDark, false);

  const darkAppShell = C.analyzeDarkCoverage(mkSamples(47, 1, 0), {
    htmlLum: 1, bodyLum: 0.01, bodyTextLum: 0.75, colorSchemeDark: false
  });
  assert.equal(darkAppShell.isNativeDark, true);
});

test("decorative url() backgrounds get a dark overlay gradient; gradients-only and off mode untouched", () => {
  const img = 'url("texture.png") repeat-x';
  const overlaid = C.mapBackgroundImage(img, S);
  assert.ok(overlaid && overlaid.startsWith("linear-gradient(rgba("), "overlay gradient prefixed");
  assert.ok(overlaid.endsWith(img), "original image layers preserved after overlay");
  assert.equal(C.mapBackgroundImage("linear-gradient(white, #eee)", S), null);
  assert.equal(C.mapBackgroundImage(img, Object.assign({}, S, { backgroundImages: "off" })), null);
  assert.equal(C.mapBackgroundImage(img, Object.assign({}, S, { backgroundImages: false })), null);
  assert.ok(C.mapBackgroundImage(img, Object.assign({}, S, { backgroundImages: true })));
  assert.equal(C.normalizeBgImageMode(undefined), "smart");
  assert.equal(C.normalizeBgImageMode(false), "off");
  assert.equal(C.normalizeBgImageMode("strong"), "strong");
  const ov = C.backgroundImageOverlay(S);
  assert.ok(ov.a > 0.65 && ov.a < 0.92, "overlay alpha in sensible range: " + ov.a);
});

test("site mode resolution honors host, parent domain and global default", () => {
  const settings = {
    defaultMode: "auto",
    sites: { "example.com": "off", "news.ycombinator.com": "on" }
  };
  assert.equal(C.effectiveSiteMode(settings, "https://www.example.com/page"), "off");
  assert.equal(C.effectiveSiteMode(settings, "https://app.example.com"), "off");
  assert.equal(C.effectiveSiteMode(settings, "news.ycombinator.com"), "on");
  assert.equal(C.effectiveSiteMode(settings, "other.org"), "auto");
});

test("CSS Color 4 functions parse oklch/oklab/lch/lab/color()/color-mix() accurately", () => {
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const paper = C.parseColor("oklch(0.975 0.015 96)");
  assert.ok(paper, "oklch parsed");
  assert.ok(near(paper.r, 250, 3) && near(paper.g, 247, 3) && near(paper.b, 236, 3), "oklch paper ~ #faf7ec");

  const ink = C.parseColor("oklch(0.26 0.012 96)");
  assert.ok(ink && near(ink.r, 38, 3) && near(ink.g, 36, 3) && near(ink.b, 30, 3), "oklch ink ~ #26241e");

  const yellow = C.parseColor("oklch(90.2% 0.173 96.7)");
  assert.ok(yellow && near(yellow.r, 255, 3) && near(yellow.g, 222, 3) && near(yellow.b, 54, 4), "oklch yellow ~ #ffde34");

  const translucent = C.parseColor("oklch(18% .015 96/.78)");
  assert.ok(translucent && near(translucent.a, 0.78, 0.01), "oklch alpha parsed without spaces");

  assert.ok(near(C.luminance(C.parseColor("oklab(0.975 0.002 0.015)")), C.luminance(paper), 0.02), "oklab parsed");
  assert.ok(near(C.luminance(C.parseColor("lch(97.5% 2 96)")), C.luminance(paper), 0.02), "lch parsed");
  assert.ok(near(C.luminance(C.parseColor("lab(97.5% 0.5 2)")), C.luminance(paper), 0.02), "lab parsed");
  assert.ok(near(C.parseColor("color(srgb 1 0 0 / 0.5)").r, 255, 1), "color(srgb) parsed");
  assert.equal(C.parseColor("color(srgb 1 0 0 / 0.5)").a, 0.5, "color(srgb) alpha");
  assert.ok(near(C.parseColor("color(display-p3 1 0 0)").r, 255, 3), "color(display-p3) parsed");
  assert.ok(near(C.parseColor("color(xyz-d50 0.5 0.5 0.5)").r, 200, 40), "color(xyz-d50) parsed");
  const mix = C.parseColor("color-mix(in oklab, oklch(0.975 0.015 96) 80%, oklch(0.902 0.173 96.7) 20%)");
  assert.ok(mix && C.luminance(mix) > 0.7 && C.luminance(mix) < 0.95, "color-mix parsed");
});

test("oklch near-white paper maps to neutral dark theme while accent yellow keeps its hue", () => {
  const paper = C.parseColor("oklch(0.975 0.015 96)");
  const ink = C.parseColor("oklch(0.26 0.012 96)");
  const yellow = C.parseColor("oklch(90.2% 0.173 96.7)");
  const mappedPaper = C.mapBackgroundColor(paper, S);
  const mappedYellow = C.mapBackgroundColor(yellow, S);
  assert.ok(mappedPaper && C.luminance(mappedPaper) < 0.05, "paper darkened");
  const ph = C.rgbToHsl(mappedPaper).h;
  assert.ok(Math.abs(ph - C.getPreset(S).h) <= 20, "near-white paper uses theme hue, not a warm tint: " + ph);
  assert.ok(mappedYellow && C.rgbToHsl(mappedYellow).h > 30 && C.rgbToHsl(mappedYellow).h < 70, "yellow keeps amber hue");
  const adjusted = C.adjustTextColor(ink, mappedPaper, S);
  assert.ok(adjusted && adjusted.contrast >= 4.5, "dark ink is lifted for contrast on dark paper");
  assert.ok(C.mapBackgroundColor(ink, S) === null, "already-dark ink is left untouched");
  const grad = C.mapGradientImage("linear-gradient(oklch(0.975 0.015 96), oklch(0.902 0.173 96.7))", S);
  assert.ok(grad && grad.indexOf("oklch(0.975") === -1, "oklch gradient stops darkened");
});

test("uniform dark SPA viewport is recognized as native dark even when html/body look light", () => {
  const samples = [];
  for (let i = 0; i < 47; i++) samples.push({ lum: 0.008, isDark: true });
  const info = C.analyzeDarkCoverage(samples, {
    htmlLum: 1, bodyLum: 1, bodyTextLum: 0.01, colorSchemeDark: false
  });
  assert.equal(info.isNativeDark, true);
  assert.equal(info.reason, "uniform-dark-viewport");

  const darkHeaderOnly = C.analyzeDarkCoverage(
    [{ lum: 0.01, isDark: true }, { lum: 0.95, isDark: false }, { lum: 0.95, isDark: false }],
    { htmlLum: 1, bodyLum: 1, bodyTextLum: 0.01, colorSchemeDark: false }
  );
  assert.equal(darkHeaderOnly.isNativeDark, false);
});
