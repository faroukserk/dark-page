/* Dark Page — MV3 background service worker
 * Handles keyboard shortcuts, toolbar badge state, and initial defaults.
 */
"use strict";

const STORAGE_KEY = "darkpageSettings";

const DEFAULTS = {
  globalEnabled: true,
  defaultMode: "auto",
  theme: "graphite",
  darkness: 65,
  textGuard: true,
  iconGuard: true,
  backgroundImages: "smart",
  sites: {}
};

async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const raw = data[STORAGE_KEY] || {};
  return Object.assign({}, DEFAULTS, raw, { sites: Object.assign({}, raw.sites || {}) });
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = Object.assign({}, current, patch);
  next.sites = patch && patch.sites ? Object.assign({}, patch.sites) : current.sites;
  await chrome.storage.local.set({ [STORAGE_KEY]: next });
  return next;
}

function hostFromUrl(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) && u.protocol !== "file:") return "";
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch (_) {
    return "";
  }
}

async function resolveSiteMode(settings, host) {
  if (!host) return settings.defaultMode;
  const sites = settings.sites || {};
  if (Object.prototype.hasOwnProperty.call(sites, host)) return sites[host];
  const parts = host.split(".");
  for (let i = 1; i < parts.length - 1; i++) {
    const parent = parts.slice(i).join(".");
    if (Object.prototype.hasOwnProperty.call(sites, parent)) return sites[parent];
  }
  return settings.defaultMode || "auto";
}

async function queryTabStatus(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: "dp:getStatus" }, { frameId: 0 });
    if (res && res.status) return res.status;
  } catch (_) {
    /* content script not present (e.g. chrome:// page) */
  }
  return null;
}

async function setSiteMode(tab, mode) {
  if (!tab) return;
  const host = hostFromUrl(tab.url || "") || normalizeFileHost(tab.url);
  if (!host) return;
  const settings = await getSettings();
  const sites = Object.assign({}, settings.sites);
  sites[host] = mode;
  await saveSettings({ sites });
  // Nudge the tab immediately so UI feels instant even if storage event is delayed.
  try {
    await chrome.tabs.sendMessage(tab.id, { type: "dp:refresh" }, { frameId: 0 });
  } catch (_) {
    /* ignore */
  }
}

function normalizeFileHost(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "file:") return "__local_files__";
  } catch (_) {}
  return "";
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    await getSettings(); // ensure object shape readable
    const data = await chrome.storage.local.get(STORAGE_KEY);
    if (!data[STORAGE_KEY]) {
      await chrome.storage.local.set({ [STORAGE_KEY]: DEFAULTS });
    }
    if (chrome.action && chrome.action.setBadgeTextColor) {
      try { await chrome.action.setBadgeTextColor({ color: "#ffffff" }); } catch (_) {}
    }
  } catch (_) {}
});

chrome.commands.onCommand.addListener(async (command) => {
  try {
    if (command !== "toggle-site" && command !== "force-site") return;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;

    if (command === "force-site") {
      await setSiteMode(tab, "on");
      return;
    }

    const status = await queryTabStatus(tab.id);
    if (status) {
      if (status.state === "off" || status.siteMode === "off") {
        await setSiteMode(tab, "auto");
      } else if (status.state === "native-dark") {
        await setSiteMode(tab, "on"); // site is natively dark -> user wants it darker/forced
      } else {
        await setSiteMode(tab, "off");
      }
      return;
    }

    // Fallback when content script isn't reachable.
    const settings = await getSettings();
    const host = hostFromUrl(tab.url || "");
    const current = await resolveSiteMode(settings, host);
    await setSiteMode(tab, current === "off" ? "auto" : "off");
  } catch (_) {
    /* tab may have closed or permission changed mid-action */
  }
});

// Content scripts push their state so the toolbar badge mirrors what is happening.
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== "dp:badge") return;
  const tabId = sender.tab && sender.tab.id;
  if (!tabId || !chrome.action) return;

  let text = "";
  let color = "#7c6cff";
  if (msg.state === "active") {
    text = "ON";
    color = "#6d5dfc";
  } else if (msg.state === "native-dark") {
    text = "NAT";
    color = "#2b8a6e";
  } else if (msg.state === "off") {
    text = "OFF";
    color = "#5a6274";
  }

  try {
    // MV3 APIs return promises; a closing tab rejects them asynchronously with
    // "No tab with id: ...". Swallow both sync throws and async rejections.
    const p1 = chrome.action.setBadgeText({ tabId, text });
    if (p1 && typeof p1.catch === "function") p1.catch(() => {});
    const p2 = chrome.action.setBadgeBackgroundColor({ tabId, color });
    if (p2 && typeof p2.catch === "function") p2.catch(() => {});
  } catch (_) {
    /* tab may have closed */
  }
});
