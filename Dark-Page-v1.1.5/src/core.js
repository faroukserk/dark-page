/*
 * Dark Page — Core color & smart-surface math
 * Pure functions only: no DOM access here, so the exact same logic runs in the
 * browser content script and in Node unit tests.
 *
 * Golden rule: Dark Page NEVER uses CSS filter inversion (invert / hue-rotate).
 * Images, videos and canvases are never touched. Backgrounds are recolored by
 * value; text and hues keep their identity.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.DarkPageCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const NAMED_COLORS = {
    transparent: [0, 0, 0, 0],
    black: [0, 0, 0],
    silver: [192, 192, 192],
    gray: [128, 128, 128],
    grey: [128, 128, 128],
    white: [255, 255, 255],
    maroon: [128, 0, 0],
    red: [255, 0, 0],
    purple: [128, 0, 128],
    fuchsia: [255, 0, 255],
    magenta: [255, 0, 255],
    green: [0, 128, 0],
    lime: [0, 255, 0],
    olive: [128, 128, 0],
    yellow: [255, 255, 0],
    navy: [0, 0, 128],
    blue: [0, 0, 255],
    teal: [0, 128, 128],
    aqua: [0, 255, 255],
    cyan: [0, 255, 255],
    orange: [255, 165, 0],
    gold: [255, 215, 0],
    pink: [255, 192, 203],
    brown: [165, 42, 42],
    rebeccapurple: [102, 51, 153],
    whitesmoke: [245, 245, 245],
    gainsboro: [220, 220, 220],
    lightgray: [211, 211, 211],
    lightgrey: [211, 211, 211],
    darkgray: [169, 169, 169],
    darkgrey: [169, 169, 169],
    dimgray: [105, 105, 105],
    dimgrey: [105, 105, 105],
    slategray: [112, 128, 144],
    lightslategray: [119, 136, 153],
    steelblue: [70, 130, 180],
    royalblue: [65, 105, 225],
    dodgerblue: [30, 144, 255],
    deepskyblue: [0, 191, 255],
    skyblue: [135, 206, 235],
    lightblue: [173, 216, 230],
    cornflowerblue: [100, 149, 237],
    midnightblue: [25, 25, 112],
    darkblue: [0, 0, 139],
    mediumblue: [0, 0, 205],
    darkred: [139, 0, 0],
    crimson: [220, 20, 60],
    firebrick: [178, 34, 34],
    indianred: [205, 92, 92],
    salmon: [250, 128, 114],
    coral: [255, 127, 80],
    tomato: [255, 99, 71],
    khaki: [240, 230, 140],
    beige: [245, 245, 220],
    ivory: [255, 255, 240],
    snow: [255, 250, 250],
    linen: [250, 240, 230],
    lavender: [230, 230, 250],
    plum: [221, 160, 221],
    violet: [238, 130, 238],
    indigo: [75, 0, 130],
    darkgreen: [0, 100, 0],
    forestgreen: [34, 139, 34],
    seagreen: [46, 139, 87],
    lightgreen: [144, 238, 144],
    palegreen: [152, 251, 152],
    mintcream: [245, 255, 250],
    honeydew: [240, 255, 240],
    aliceblue: [240, 248, 255],
    ghostwhite: [248, 248, 255],
    floralwhite: [255, 250, 240],
    seashell: [255, 245, 238],
    cornsilk: [255, 248, 220],
    wheat: [245, 222, 179],
    tan: [210, 180, 140],
    chocolate: [210, 105, 30],
    peru: [205, 133, 63],
    darkorange: [255, 140, 0],
    orangered: [255, 69, 0]
  };

  const THEME_PRESETS = {
    graphite: {
      label: "Graphite",
      swatch: "#161920",
      h: 225,
      s: 0.14,
      baseL: 0.044
    },
    oled: {
      label: "OLED Black",
      swatch: "#070708",
      h: 240,
      s: 0.04,
      baseL: 0.018
    },
    midnight: {
      label: "Midnight Blue",
      swatch: "#0e1a2b",
      h: 214,
      s: 0.42,
      baseL: 0.04
    },
    warm: {
      label: "Warm Sepia",
      swatch: "#1d1814",
      h: 28,
      s: 0.24,
      baseL: 0.04
    }
  };

  const DEFAULT_SETTINGS = {
    globalEnabled: true,
    defaultMode: "auto", // auto | on | off (applied when a site has no explicit rule)
    theme: "graphite",
    darkness: 65, // 0..100
    textGuard: true, // only adjust text when contrast becomes too low
    iconGuard: true, // only brighten near-black SVG icons that lose contrast
    backgroundImages: "smart", // off | smart (page canvas + repeating textures) | strong (decorative CSS backgrounds)
    sites: {} // hostname -> "auto" | "on" | "off"
  };

  function normalizeBgImageMode(value) {
    if (value === true) return "smart";
    if (value === false || value == null) return value === false ? "off" : "smart";
    if (value === "off" || value === "smart" || value === "strong") return value;
    return "smart";
  }

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  function round(v, digits) {
    const m = Math.pow(10, digits || 0);
    return Math.round(v * m) / m;
  }

  function parseChannel(raw) {
    const s = String(raw).trim();
    if (s.endsWith("%")) return clamp((parseFloat(s) / 100) * 255, 0, 255);
    return clamp(parseFloat(s), 0, 255);
  }

  function parseAlpha(raw) {
    if (raw == null) return 1;
    const s = String(raw).trim().toLowerCase();
    if (!s || s === "none") return 1;
    const v = parseFloat(s);
    if (!isFinite(v)) return 1;
    return clamp(s.endsWith("%") ? v / 100 : v, 0, 1);
  }

  // CSS Color 4 numeric component: percentages scale by pctScale (e.g. OKLCH
  // chroma 100% === 0.4, CIE Lab a/b 100% === 125); "none" acts as 0.
  function parseCssNumber(raw, pctScale, fallback) {
    const s = String(raw == null ? "" : raw).trim().toLowerCase();
    if (!s || s === "none") return fallback == null ? 0 : fallback;
    const v = parseFloat(s);
    if (!isFinite(v)) return fallback == null ? 0 : fallback;
    return s.endsWith("%") ? (v / 100) * pctScale : v;
  }

  function splitTopLevel(str, sep) {
    const out = [];
    let depth = 0;
    let cur = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      if (ch === sep && depth === 0) {
        out.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  }

  function gammaToSrgb(v) {
    const c = clamp(v, 0, 1);
    return (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
  }

  function srgbToLinearUnit(c255) {
    const v = clamp(c255 / 255, 0, 1);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function xyzD65ToRgb(x, y, z) {
    return {
      r: gammaToSrgb(3.2409699419045226 * x - 1.537383177570094 * y - 0.4986107602930034 * z),
      g: gammaToSrgb(-0.9692436362808796 * x + 1.8759675015077202 * y + 0.04155505740717559 * z),
      b: gammaToSrgb(0.05563007969699366 * x - 0.20397695888897652 * y + 1.0569715142428786 * z)
    };
  }

  function d50ToD65(x, y, z) {
    return {
      x: 1.0479298208405488 * x + 0.022946793341019088 * y - 0.05019222954313557 * z,
      y: 0.029627815688159344 * x + 0.990434484573249 * y - 0.01707382502938514 * z,
      z: -0.009243058152591178 * x + 0.015055144896577895 * y + 0.7518742899580008 * z
    };
  }

  // Bjorn Ottosson's OKLab -> linear sRGB matrices.
  function oklabToRgb(L, a, b) {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.291485548 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    return {
      r: gammaToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      g: gammaToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      b: gammaToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
    };
  }

  // Linear sRGB -> OKLab (used for perceptual chroma / neutral detection).
  function rgbToOklab(c) {
    const r = srgbToLinearUnit(c.r);
    const g = srgbToLinearUnit(c.g);
    const b = srgbToLinearUnit(c.b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    };
  }

  // CIE Lab (D50) -> XYZ D50 -> XYZ D65 -> linear sRGB.
  function labToRgb(L, a, b) {
    const fx = (L + 16) / 116 + a / 500;
    const fy = (L + 16) / 116;
    const fz = (L + 16) / 116 - b / 200;
    const inv = (t) => {
      const t3 = t * t * t;
      return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
    };
    const d = d50ToD65(0.95047 * inv(fx), inv(fy), 1.08883 * inv(fz));
    return xyzD65ToRgb(d.x, d.y, d.z);
  }

  function colorSpaceToRgb(space, v) {
    const r = v[0], g = v[1], b = v[2];
    if (space === "srgb") {
      return { r: clamp(r, 0, 1) * 255, g: clamp(g, 0, 1) * 255, b: clamp(b, 0, 1) * 255 };
    }
    if (space === "srgb-linear") {
      return { r: gammaToSrgb(r), g: gammaToSrgb(g), b: gammaToSrgb(b) };
    }
    if (space === "xyz" || space === "xyz-d65") return xyzD65ToRgb(r, g, b);
    if (space === "xyz-d50") {
      const d = d50ToD65(r, g, b);
      return xyzD65ToRgb(d.x, d.y, d.z);
    }
    if (space === "display-p3") {
      return xyzD65ToRgb(
        0.4865709486482162 * r + 0.26566769316909306 * g + 0.1982172852343625 * b,
        0.2289745640697488 * r + 0.6917385218365064 * g + 0.079286914093745 * b,
        0.04511338185890264 * g + 1.043944368900976 * b
      );
    }
    if (space === "a98-rgb") {
      return xyzD65ToRgb(
        0.5766690429101305 * r + 0.1855582379065463 * g + 0.1882286462349947 * b,
        0.297344975250536 * r + 0.6273635662554661 * g + 0.0752914584939979 * b,
        0.0270313613864123 * r + 0.0706888525358272 * g + 0.9913375368376388 * b
      );
    }
    if (space === "rec2020") {
      return xyzD65ToRgb(
        0.6369580483012914 * r + 0.1446169035862083 * g + 0.1688809751641721 * b,
        0.2627002120112671 * r + 0.6779980715188708 * g + 0.059301716469862 * b,
        0.0280726930490874 * g + 1.060985057710791 * b
      );
    }
    if (space === "prophoto-rgb") {
      const d = d50ToD65(
        0.7977604896723027 * r + 0.1351758371416799 * g + 0.0314003553443306 * b,
        0.2880049576677344 * r + 0.711374991999518 * g + 0.0000000523322946 * b,
        0.8251883054462334 * b
      );
      return xyzD65ToRgb(d.x, d.y, d.z);
    }
    return null;
  }

  function splitArgs(body) {
    const trimmed = body.trim();
    if (trimmed.includes(",")) {
      const parts = trimmed.split(",").map((p) => p.trim());
      return parts;
    }
    const slashSplit = trimmed.split("/");
    const spaceParts = slashSplit[0].trim().split(/\s+/).filter(Boolean);
    if (slashSplit.length > 1) spaceParts.push(slashSplit.slice(1).join("/").trim());
    return spaceParts;
  }

  function parseHue(raw) {
    const s = String(raw).trim().toLowerCase();
    let v = parseFloat(s);
    if (!isFinite(v)) return 0;
    if (s.endsWith("turn")) v *= 360;
    else if (s.endsWith("rad")) v = (v * 180) / Math.PI;
    else if (s.endsWith("grad")) v = v * 0.9;
    return ((v % 360) + 360) % 360;
  }

  function parsePercentOrNumber(raw, scale) {
    const s = String(raw).trim();
    if (s.endsWith("%")) return clamp(parseFloat(s) / 100, 0, 1);
    const v = parseFloat(s);
    return clamp(scale === 255 ? v / 255 : v, 0, 1);
  }

  function parseColor(input) {
    if (typeof input !== "string") return null;
    const s = input.trim().toLowerCase();
    if (!s || s === "none" || s === "initial" || s === "inherit" || s === "currentcolor") return null;
    if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, s)) {
      const c = NAMED_COLORS[s];
      return { r: c[0], g: c[1], b: c[2], a: c.length > 3 ? c[3] : 1 };
    }
    if (s[0] === "#") {
      const hex = s.slice(1);
      if (/^[0-9a-f]{3}$/.test(hex)) {
        return {
          r: parseInt(hex[0] + hex[0], 16),
          g: parseInt(hex[1] + hex[1], 16),
          b: parseInt(hex[2] + hex[2], 16),
          a: 1
        };
      }
      if (/^[0-9a-f]{4}$/.test(hex)) {
        return {
          r: parseInt(hex[0] + hex[0], 16),
          g: parseInt(hex[1] + hex[1], 16),
          b: parseInt(hex[2] + hex[2], 16),
          a: parseInt(hex[3] + hex[3], 16) / 255
        };
      }
      if (/^[0-9a-f]{6}$/.test(hex)) {
        return {
          r: parseInt(hex.slice(0, 2), 16),
          g: parseInt(hex.slice(2, 4), 16),
          b: parseInt(hex.slice(4, 6), 16),
          a: 1
        };
      }
      if (/^[0-9a-f]{8}$/.test(hex)) {
        return {
          r: parseInt(hex.slice(0, 2), 16),
          g: parseInt(hex.slice(2, 4), 16),
          b: parseInt(hex.slice(4, 6), 16),
          a: parseInt(hex.slice(6, 8), 16) / 255
        };
      }
      return null;
    }

    if (s.startsWith("rgb")) {
      const open = s.indexOf("(");
      const close = s.lastIndexOf(")");
      if (open < 0 || close < open) return null;
      const p = splitArgs(s.slice(open + 1, close));
      if (p.length < 3) return null;
      return {
        r: parseChannel(p[0]),
        g: parseChannel(p[1]),
        b: parseChannel(p[2]),
        a: p.length > 3 ? parseAlpha(p[3]) : 1
      };
    }

    if (s.startsWith("hsl")) {
      const open = s.indexOf("(");
      const close = s.lastIndexOf(")");
      if (open < 0 || close < open) return null;
      const p = splitArgs(s.slice(open + 1, close));
      if (p.length < 3) return null;
      const h = parseHue(p[0]);
      const sat = clamp(parseFloat(p[1]) / 100, 0, 1);
      const l = clamp(parseFloat(p[2]) / 100, 0, 1);
      const rgb = hslToRgb(h, sat, l);
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: p.length > 3 ? parseAlpha(p[3]) : 1 };
    }

    const open = s.indexOf("(");
    const close = s.lastIndexOf(")");
    if (open < 0 || close < open) return null;
    const fn = s.slice(0, open).trim();
    const body = s.slice(open + 1, close).trim();

    if (fn === "oklch") {
      const p = splitArgs(body);
      if (p.length < 3) return null;
      const L = clamp(parseCssNumber(p[0], 1, 0), 0, 1);
      const C = clamp(parseCssNumber(p[1], 0.4, 0), 0, 0.5);
      const rad = (parseHue(p[2]) * Math.PI) / 180;
      const rgb = oklabToRgb(L, C * Math.cos(rad), C * Math.sin(rad));
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: p.length > 3 ? parseAlpha(p[3]) : 1 };
    }

    if (fn === "oklab") {
      const p = splitArgs(body);
      if (p.length < 3) return null;
      const L = clamp(parseCssNumber(p[0], 1, 0), 0, 1);
      const a = parseCssNumber(p[1], 0.4, 0);
      const b = parseCssNumber(p[2], 0.4, 0);
      const rgb = oklabToRgb(L, a, b);
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: p.length > 3 ? parseAlpha(p[3]) : 1 };
    }

    if (fn === "lch") {
      const p = splitArgs(body);
      if (p.length < 3) return null;
      const L = clamp(parseCssNumber(p[0], 100, 0), 0, 100);
      const C = clamp(parseCssNumber(p[1], 125, 0), 0, 150);
      const rad = (parseHue(p[2]) * Math.PI) / 180;
      const rgb = labToRgb(L, C * Math.cos(rad), C * Math.sin(rad));
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: p.length > 3 ? parseAlpha(p[3]) : 1 };
    }

    if (fn === "lab") {
      const p = splitArgs(body);
      if (p.length < 3) return null;
      const L = clamp(parseCssNumber(p[0], 100, 0), 0, 100);
      const a = parseCssNumber(p[1], 125, 0);
      const b = parseCssNumber(p[2], 125, 0);
      const rgb = labToRgb(L, a, b);
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: p.length > 3 ? parseAlpha(p[3]) : 1 };
    }

    if (fn === "color") {
      const head = body.split(/\s+/);
      const space = (head.shift() || "").toLowerCase();
      const slash = body.slice(space.length).trim().split("/");
      const comps = slash[0].trim().split(/\s+/).filter(Boolean);
      if (comps.length < 3) return null;
      const rgb = colorSpaceToRgb(space, [
        parseCssNumber(comps[0], 1, 0),
        parseCssNumber(comps[1], 1, 0),
        parseCssNumber(comps[2], 1, 0)
      ]);
      if (!rgb) return null;
      return {
        r: rgb.r,
        g: rgb.g,
        b: rgb.b,
        a: slash.length > 1 ? parseAlpha(slash.slice(1).join("/")) : 1
      };
    }

    if (fn === "color-mix") {
      const parts = splitTopLevel(body, ",");
      if (parts.length < 3) return null;
      const stop = (text) => {
        const m = text.match(/^(.*?)\s+([\d.]+%?)\s*$/);
        if (m) return { c: parseColor(m[1].trim()), p: parseAlpha(m[2]) };
        return { c: parseColor(text.trim()), p: 1 };
      };
      const a = stop(parts[1]);
      const b = stop(parts[2]);
      if (!a.c || !b.c) return null;
      let wa = a.p, wb = b.p;
      if (wa === 1 && wb === 1) wa = wb = 0.5;
      else {
        const sum = wa + wb;
        if (sum <= 0) return null;
        wa /= sum;
        wb /= sum;
      }
      const mix = (k) =>
        gammaToSrgb(
          srgbToLinearUnit(a.c[k]) * wa + srgbToLinearUnit(b.c[k]) * wb
        );
      return {
        r: mix("r"),
        g: mix("g"),
        b: mix("b"),
        a: clamp(a.c.a * wa + b.c.a * wb, 0, 1)
      };
    }

    return null;
  }

  function srgbToLinear(c255) {
    const v = c255 / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function luminance(c) {
    if (!c) return 1;
    return (
      0.2126 * srgbToLinear(c.r) +
      0.7152 * srgbToLinear(c.g) +
      0.0722 * srgbToLinear(c.b)
    );
  }

  // Alpha-over compositing: fg placed on top of bg -> opaque-ish result.
  function composite(fg, bg) {
    const fa = fg.a == null ? 1 : fg.a;
    const ba = bg.a == null ? 1 : bg.a;
    const outA = fa + ba * (1 - fa);
    if (outA <= 0.00001) return { r: 0, g: 0, b: 0, a: 0 };
    return {
      r: (fg.r * fa + bg.r * ba * (1 - fa)) / outA,
      g: (fg.g * fa + bg.g * ba * (1 - fa)) / outA,
      b: (fg.b * fa + bg.b * ba * (1 - fa)) / outA,
      a: outA
    };
  }

  function contrastRatio(c1, c2) {
    const l1 = luminance(c1);
    const l2 = luminance(c2);
    const light = Math.max(l1, l2);
    const dark = Math.min(l1, l2);
    return (light + 0.05) / (dark + 0.05);
  }

  function rgbToHsl(c) {
    const r = c.r / 255;
    const g = c.g / 255;
    const b = c.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return { h: h * 60, s, l };
  }

  function hslToRgb(h, s, l) {
    h = (((h % 360) + 360) % 360) / 360;
    if (s === 0) {
      const v = l * 255;
      return { r: v, g: v, b: v };
    }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hue2rgb = (t) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return {
      r: hue2rgb(h + 1 / 3) * 255,
      g: hue2rgb(h) * 255,
      b: hue2rgb(h - 1 / 3) * 255
    };
  }

  function hueDistance(a, b) {
    const d = Math.abs(((a % 360) + 360) % 360 - ((b % 360) + 360) % 360) % 360;
    return d > 180 ? 360 - d : d;
  }

  function formatColor(c) {
    const r = Math.round(clamp(c.r, 0, 255));
    const g = Math.round(clamp(c.g, 0, 255));
    const b = Math.round(clamp(c.b, 0, 255));
    const a = c.a == null ? 1 : clamp(c.a, 0, 1);
    if (a >= 0.999) return "rgb(" + r + ", " + g + ", " + b + ")";
    return "rgba(" + r + ", " + g + ", " + b + ", " + round(a, 3) + ")";
  }

  function getPreset(settings) {
    const key = settings && settings.theme;
    return THEME_PRESETS[key] || THEME_PRESETS.graphite;
  }

  // Darkness threshold for "already dark enough, leave it alone".
  function darkLuminanceCutoff(settings) {
    const d = clamp(Number(settings && settings.darkness != null ? settings.darkness : 65), 0, 100);
    return 0.075 + ((100 - d) / 100) * 0.065; // ~0.098 at default darkness=65
  }

  /**
   * Darken a solid background color while preserving its character:
   * - Already-dark colors (lum < cutoff) return null -> caller leaves them untouched.
   * - Neutral whites/grays map onto the chosen theme's base/elevation scale.
   * - Colored backgrounds keep their HUE (pastel yellow -> deep amber, sky blue ->
   *   deep navy, bright red -> deep crimson), saturation softened slightly so it
   *   stays comfortable. Alpha is preserved.
   */
  function mapBackgroundColor(color, settings) {
    if (!color || color.a <= 0.02) return null;
    const lum = luminance(color);
    const cutoff = darkLuminanceCutoff(settings);
    if (lum < cutoff) return null; // native dark surface — keep as-is

    const preset = getPreset(settings);
    const d = clamp(Number(settings && settings.darkness != null ? settings.darkness : 65), 0, 100);
    const baseL = preset.baseL + ((100 - d) / 100) * 0.105;
    const hsl = rgbToHsl(color);
    const lab = rgbToOklab(color);
    const chroma = Math.sqrt(lab.a * lab.a + lab.b * lab.b);
    // HSL saturation exaggerates tint on very light colors (e.g. oklch paper
    // with 0.015 chroma can read as 0.57 HSL saturation). Use perceptual OKLab
    // chroma so near-white tinted paper maps to the chosen neutral theme.
    const isNeutral = hsl.s < 0.14 || chroma < 0.045;

    // Neutral or near-neutral surface
    if (isNeutral) {
      const elevSpan = 0.052 + ((100 - d) / 100) * 0.045;
      const norm = clamp((1 - hsl.l) / Math.max(0.2, 1 - baseL - 0.06), 0, 1);
      const outL = clamp(baseL + Math.pow(norm, 0.7) * elevSpan, 0.012, 0.28);
      const rgb = hslToRgb(preset.h, preset.s, outL);
      return { r: rgb.r, g: rgb.g, b: rgb.b, a: color.a };
    }

    // Colored surface — preserve hue, soften saturation a touch, pull lightness down.
    const outS = clamp(hsl.s * (hsl.s > 0.72 ? 0.76 : 0.86), 0.14, 0.74);
    const lOffset = clamp((0.9 - hsl.l) * 0.21, -0.025, 0.13);
    const outL = clamp(baseL + 0.035 + lOffset, 0.05, 0.26);
    const rgb = hslToRgb(hsl.h, outS, outL);
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: color.a };
  }

  const GRADIENT_TOKEN_RE =
    /(#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|hsla?\([^()]*\)|oklch\([^()]*\)|oklab\([^()]*\)|lch\([^()]*\)|lab\([^()]*\)|color\([^()]*\)|color-mix\([^()]*\)|\b(?:transparent|black|white|silver|gray|grey|maroon|red|purple|fuchsia|green|lime|olive|yellow|navy|blue|teal|aqua|orange|gold|pink|brown|rebeccapurple|whitesmoke|gainsboro|lightgray|lightgrey|darkgray|darkgrey|dimgray|crimson|salmon|skyblue|lightblue|navy|midnightblue|indigo|violet|beige|ivory|linen|lavender|plum|wheat|tan|khaki|coral|tomato|orange)\b)/gi;

  function hasUrlImage(cssImage) {
    return typeof cssImage === "string" && cssImage.indexOf("url(") !== -1;
  }

  // Dark overlay used to dim decorative CSS background images without filters.
  // Returns { r, g, b, a, css } where css is a top-layer gradient stop color.
  function backgroundImageOverlay(settings) {
    const preset = getPreset(settings);
    const d = clamp(Number(settings && settings.darkness != null ? settings.darkness : 65), 0, 100);
    const baseL = preset.baseL + ((100 - d) / 100) * 0.105;
    const rgb = hslToRgb(preset.h, preset.s, clamp(baseL + 0.02, 0.02, 0.2));
    const a = clamp(0.7 + (d / 100) * 0.18, 0.68, 0.9);
    return {
      r: rgb.r,
      g: rgb.g,
      b: rgb.b,
      a,
      css: "rgba(" + Math.round(rgb.r) + ", " + Math.round(rgb.g) + ", " + Math.round(rgb.b) + ", " + round(a, 3) + ")"
    };
  }

  // Prefix a CSS url(...) background with a dark overlay gradient layer (topmost).
  // Returns null if the image is not a url() background or mode is off.
  function mapBackgroundImage(cssImage, settings) {
    const mode = normalizeBgImageMode(settings && settings.backgroundImages);
    if (mode === "off") return null;
    if (!hasUrlImage(cssImage)) return null;
    const overlay = backgroundImageOverlay(settings);
    return "linear-gradient(" + overlay.css + ", " + overlay.css + "), " + cssImage;
  }

  function mapGradientImage(cssImage, settings) {
    if (typeof cssImage !== "string") return null;
    if (cssImage === "none" || hasUrlImage(cssImage) || cssImage.indexOf("gradient(") === -1) {
      return null;
    }
    let changed = false;
    const result = cssImage.replace(GRADIENT_TOKEN_RE, (token) => {
      const parsed = parseColor(token);
      if (!parsed) return token;
      const mapped = mapBackgroundColor(parsed, settings);
      if (!mapped) return token;
      changed = true;
      return formatColor(mapped);
    });
    return changed ? result : null;
  }

  function mapBorderColor(color, settings) {
    if (!color || color.a <= 0.05) return null;
    if (luminance(color) < 0.28) return null; // already dark/muted border
    const preset = getPreset(settings);
    const d = clamp(Number(settings && settings.darkness != null ? settings.darkness : 65), 0, 100);
    const l = 0.16 + ((100 - d) / 100) * 0.08;
    const rgb = hslToRgb(preset.h, preset.s, l);
    return { r: rgb.r, g: rgb.g, b: rgb.b, a: color.a };
  }

  /**
   * Text contrast guard: returns null when text is already readable (untouched!).
   * When contrast drops below threshold on the new dark background, brighten the
   * text while keeping its HUE (blue links become soft light-blue, red stays red,
   * gray text becomes comfortable off-white — headings brighter than body copy).
   */
  function adjustTextColor(textColor, effectiveBg, opts) {
    if (!textColor || !effectiveBg) return null;
    if (textColor.a <= 0.05) return null;
    const options = opts || {};
    const isLarge = !!options.largeText;
    const minContrast = options.minContrast || (isLarge ? 3.2 : 4.5);

    const opaqueText =
      textColor.a < 0.999 ? composite(textColor, effectiveBg) : { r: textColor.r, g: textColor.g, b: textColor.b, a: 1 };

    if (contrastRatio(opaqueText, effectiveBg) >= minContrast) return null;

    const origHsl = rgbToHsl(opaqueText);
    const bg = { r: effectiveBg.r, g: effectiveBg.g, b: effectiveBg.b, a: 1 };

    const contrastAt = (h, s, l) => {
      const rgb = hslToRgb(h, s, l);
      return contrastRatio(rgb, bg);
    };

    const findLowestPassingL = (h, s, low, high, targetC) => {
      let lo = low;
      let hi = high;
      if (contrastAt(h, s, hi) < targetC) return hi;
      for (let i = 0; i < 18; i++) {
        const mid = (lo + hi) / 2;
        if (contrastAt(h, s, mid) >= targetC) hi = mid;
        else lo = mid;
      }
      return hi;
    };

    if (origHsl.s < 0.22) {
      // Neutral text: preserve visual hierarchy (darker original -> brighter result).
      const preferredL = clamp(0.58 + (1 - origHsl.l) * 0.36, 0.62, 0.94);
      const neededL = findLowestPassingL(origHsl.h, 0.04, 0.35, 0.97, minContrast + 0.25);
      const outL = clamp(Math.max(neededL, preferredL), 0.55, 0.97);
      const rgb = hslToRgb(origHsl.h, 0.04, outL);
      return { color: rgb, contrast: contrastRatio(rgb, bg) };
    }

    // Colored text (links, badges, accents): preserve hue, lift lightness.
    let s = Math.min(origHsl.s, 0.95);
    let chosenL = 0.9;
    for (let attempt = 0; attempt < 4; attempt++) {
      chosenL = findLowestPassingL(origHsl.h, s, Math.max(origHsl.l, 0.2), 0.93, minContrast + 0.2);
      if (contrastAt(origHsl.h, s, chosenL) >= minContrast) break;
      s = Math.max(0.35, s * 0.82);
    }
    const rgb = hslToRgb(origHsl.h, s, clamp(chosenL, 0, 0.95));
    return { color: rgb, contrast: contrastRatio(rgb, bg) };
  }

  /**
   * Pure native-dark analysis from viewport grid samples + page signals.
   * samples: Array of { lum (0..1), isDark (bool), mediaOnly (bool) }
   */
  function analyzeDarkCoverage(samples, signals) {
    const sig = signals || {};
    let darkWeight = 0;
    let lightWeight = 0;
    let skippedMedia = 0;

    for (const s of samples || []) {
      if (!s || s.mediaOnly) {
        skippedMedia++;
        continue;
      }
      if (s.isDark) darkWeight++;
      else lightWeight++;
    }

    const solidTotal = darkWeight + lightWeight;
    const darkRatio = solidTotal > 0 ? darkWeight / solidTotal : 0;
    const htmlLum = sig.htmlLum == null ? 1 : sig.htmlLum;
    const bodyLum = sig.bodyLum == null ? 1 : sig.bodyLum;
    const textLum = sig.bodyTextLum == null ? 0 : sig.bodyTextLum;
    const colorSchemeDark = !!sig.colorSchemeDark;

    let isNativeDark = false;
    let reason = "light-surface";

    if (solidTotal === 0) {
      // No solid sampled surfaces (e.g. sparse page) -> fall back to root/body backgrounds.
      isNativeDark = (htmlLum < 0.16 || bodyLum < 0.16) && textLum > 0.45;
      reason = isNativeDark ? "root-dark-sparse" : "no-solid-surfaces";
    } else if (
      darkRatio >= 0.65 &&
      (htmlLum < 0.2 || bodyLum < 0.2 || colorSchemeDark) &&
      textLum > 0.42
    ) {
      isNativeDark = true;
      reason = "majority-dark-surfaces";
    } else if (darkRatio >= 0.84 && bodyLum < 0.3 && textLum > 0.4) {
      // Full-viewport dark app shell (like an IDE) even if html/body itself is transparent.
      isNativeDark = true;
      reason = "dark-app-shell";
    } else if (colorSchemeDark && darkRatio >= 0.6 && textLum > 0.42) {
      isNativeDark = true;
      reason = "color-scheme-dark";
    } else if (darkRatio >= 0.9 && solidTotal >= 20) {
      // Full-viewport dark app shell (e.g. Vuetify/Wiki.js) where html/body stay
      // light and text color lives on .v-application rather than body.
      isNativeDark = true;
      reason = "uniform-dark-viewport";
    } else if (darkRatio > 0.25) {
      reason = "mixed-or-partial-dark";
    }

    const confidence =
      solidTotal === 0
        ? 0.4
        : round(Math.min(1, 0.5 + Math.abs(darkRatio - 0.5) + solidTotal / 400), 2);

    return {
      isNativeDark,
      reason,
      darkRatio: round(darkRatio, 3),
      sampledPoints: solidTotal,
      skippedMedia,
      htmlLum: round(htmlLum, 3),
      bodyLum: round(bodyLum, 3),
      textLum: round(textLum, 3),
      colorSchemeDark,
      confidence
    };
  }

  function normalizeHostname(urlOrHost) {
    if (!urlOrHost) return "";
    let host = String(urlOrHost).trim().toLowerCase();
    try {
      if (host.includes("://")) host = new URL(host).hostname;
    } catch (_) {
      /* ignore */
    }
    host = host.replace(/^www\./, "").replace(/\.$/, "");
    return host;
  }

  function effectiveSiteMode(settings, hostname) {
    const s = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const host = normalizeHostname(hostname);
    const sites = s.sites || {};
    // Exact host match first, then parent domain rules (e.g. example.com covers app.example.com).
    if (host) {
      if (Object.prototype.hasOwnProperty.call(sites, host)) return sites[host];
      const parts = host.split(".");
      for (let i = 1; i < parts.length - 1; i++) {
        const parent = parts.slice(i).join(".");
        if (Object.prototype.hasOwnProperty.call(sites, parent)) return sites[parent];
      }
    }
    return s.defaultMode || "auto";
  }

  return {
    NAMED_COLORS,
    THEME_PRESETS,
    DEFAULT_SETTINGS,
    clamp,
    round,
    parseColor,
    luminance,
    composite,
    contrastRatio,
    rgbToHsl,
    hslToRgb,
    hueDistance,
    formatColor,
    getPreset,
    darkLuminanceCutoff,
    mapBackgroundColor,
    mapGradientImage,
    mapBackgroundImage,
    backgroundImageOverlay,
    normalizeBgImageMode,
    mapBorderColor,
    hasUrlImage,
    adjustTextColor,
    analyzeDarkCoverage,
    normalizeHostname,
    effectiveSiteMode
  };
});
