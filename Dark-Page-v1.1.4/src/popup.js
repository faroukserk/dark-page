/* Dark Page — Popup controller */
(function () {
  "use strict";

  const STORAGE_KEY = "darkpageSettings";
  const C = window.DarkPageCore;
  const DEFAULTS = C.DEFAULT_SETTINGS;

  const $ = (id) => document.getElementById(id);

  let settings = mergeSettings(null);
  let activeTab = null;
  let liveStatus = null;
  let currentHost = "";
  let isFilePage = false;
  let unsupportedReason = "";

  function mergeSettings(raw) {
    const base = {
      globalEnabled: DEFAULTS.globalEnabled,
      defaultMode: DEFAULTS.defaultMode,
      theme: DEFAULTS.theme,
      darkness: DEFAULTS.darkness,
      textGuard: DEFAULTS.textGuard,
      iconGuard: DEFAULTS.iconGuard,
      backgroundImages: DEFAULTS.backgroundImages,
      sites: {}
    };
    if (raw && typeof raw === "object") {
      for (const k of ["globalEnabled", "defaultMode", "theme", "darkness", "textGuard", "iconGuard"]) {
        if (raw[k] !== undefined) base[k] = raw[k];
      }
      if (raw.backgroundImages !== undefined) {
        base.backgroundImages = C.normalizeBgImageMode(raw.backgroundImages);
      }
      if (raw.sites && typeof raw.sites === "object") base.sites = Object.assign({}, raw.sites);
    }
    return base;
  }

  function hostFromUrl(url) {
    try {
      const u = new URL(url);
      if (u.protocol === "file:") return "__local_files__";
      if (u.protocol === "http:" || u.protocol === "https:") {
        return u.hostname.replace(/^www\./, "").toLowerCase();
      }
      return "";
    } catch (_) {
      return "";
    }
  }

  async function loadStorage() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      settings = mergeSettings(data ? data[STORAGE_KEY] : null);
    } catch (_) {}
  }

  async function saveSettings() {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
    scheduleStatusRefresh();
  }

  async function queryLiveStatus() {
    if (!activeTab || !activeTab.id || unsupportedReason) return;
    try {
      const res = await chrome.tabs.sendMessage(activeTab.id, { type: "dp:getStatus" }, { frameId: 0 });
      if (res && res.status) liveStatus = res.status;
    } catch (_) {
      liveStatus = null;
    }
  }

  let refreshTimers = [];
  function scheduleStatusRefresh() {
    for (const t of refreshTimers) clearTimeout(t);
    refreshTimers = [];
    for (const delay of [140, 450, 1100]) {
      refreshTimers.push(setTimeout(async () => {
        await loadStorage();
        await queryLiveStatus();
        render();
      }, delay));
    }
  }

  function siteRuleKeyFor(host) {
    if (!host) return "";
    const sites = settings.sites || {};
    if (Object.prototype.hasOwnProperty.call(sites, host)) return host;
    const parts = host.split(".");
    for (let i = 1; i < parts.length - 1; i++) {
      const parent = parts.slice(i).join(".");
      if (Object.prototype.hasOwnProperty.call(sites, parent)) return parent;
    }
    return "";
  }

  function effectiveSiteMode() {
    const key = siteRuleKeyFor(currentHost);
    if (key) return settings.sites[key];
    return settings.defaultMode || "auto";
  }

  function render() {
    // Global switch
    $("globalEnabled").checked = !!settings.globalEnabled;

    // Site info
    const displayHost = currentHost
      ? currentHost === "__local_files__" ? "Local files (file://)" : currentHost
      : activeTab && activeTab.title ? activeTab.title : "Unsupported page";
    $("hostname").textContent = displayHost;
    $("hostname").title = displayHost;

    const fav = $("favicon");
    const fallback = $("faviconFallback");
    fallback.textContent = (currentHost || "A").replace(/^[^a-z0-9]+/i, "").charAt(0).toUpperCase() || "A";
    if (activeTab && activeTab.favIconUrl && /^https?:/.test(activeTab.favIconUrl)) {
      fav.hidden = false;
      if (fav.src !== activeTab.favIconUrl) fav.src = activeTab.favIconUrl;
      fav.onerror = () => { fav.hidden = true; };
    } else {
      fav.hidden = true;
    }

    const effMode = effectiveSiteMode();
    const dot = $("statusDot");
    dot.className = "status-dot";

    if (unsupportedReason) {
      dot.classList.add("off");
      $("statusText").textContent = "Restricted page";
      $("statusDesc").textContent = unsupportedReason;
    } else if (!settings.globalEnabled) {
      dot.classList.add("off");
      $("statusText").textContent = "Globally disabled";
      $("statusDesc").textContent = "Turn on the global switch at the top to use Dark Page.";
    } else if (liveStatus && liveStatus.state === "active") {
      dot.classList.add("active");
      $("statusText").textContent = effMode === "on" ? "Forced dark active" : "Smart Dark active";
      $("statusDesc").textContent =
        "Backgrounds darkened. Images stay exact; only unreadable text is lifted.";
    } else if (liveStatus && liveStatus.state === "native-dark") {
      dot.classList.add("native-dark");
      $("statusText").textContent = "Native dark — untouched";
      $("statusDesc").textContent =
        "Site already has dark mode, so Dark Page stands down. Pick Force to override.";
    } else {
      dot.classList.add("off");
      $("statusText").textContent = "Paused on this site";
      $("statusDesc").textContent = "Dark Page is off here and the site's original colors are fully restored.";
    }

    // Mode buttons
    const buttons = $("modeGroup").querySelectorAll(".seg-btn");
    buttons.forEach((btn) => {
      const m = btn.dataset.mode;
      btn.classList.toggle("active", m === effMode);
      btn.setAttribute("aria-checked", m === effMode ? "true" : "false");
      btn.disabled = !!unsupportedReason;
    });

    const hints = {
      auto: "Darkens light & colored sites, steps aside for native dark themes.",
      on: "Always darkens this site — even if the site already looks dark.",
      off: "Never touch this site's colors. Original styling stays intact."
    };
    $("modeHint").textContent = hints[effMode] || hints.auto;

    const hasRule = Object.prototype.hasOwnProperty.call(settings.sites || {}, currentHost);
    $("resetSiteRule").hidden = !hasRule || !currentHost;

    // Theme chips
    document.querySelectorAll(".theme-chip").forEach((chip) => {
      chip.classList.toggle("active", chip.dataset.theme === settings.theme);
    });

    // Darkness
    if (document.activeElement !== $("darkness")) $("darkness").value = settings.darkness;
    $("darknessValue").textContent = settings.darkness + "%";

    // Toggles
    $("textGuard").checked = !!settings.textGuard;
    $("iconGuard").checked = !!settings.iconGuard;

    // Stats
    const stats = (liveStatus && liveStatus.state === "active" && liveStatus.stats) || null;
    $("statBg").textContent = stats ? stats.bgDarkened : "0";
    $("statKept").textContent = stats ? stats.textKept : "0";
    $("statLifted").textContent = stats ? stats.textAdjusted : "0";

    $("rescanBtn").disabled = !!unsupportedReason || !settings.globalEnabled;
  }

  function bindEvents() {
    $("globalEnabled").addEventListener("change", (e) => {
      settings.globalEnabled = e.target.checked;
      saveSettings();
      render();
    });

    $("modeGroup").querySelectorAll(".seg-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (unsupportedReason || !currentHost) return;
        const mode = btn.dataset.mode;
        settings.sites = Object.assign({}, settings.sites, { [currentHost]: mode });
        saveSettings();
        render();
        // Nudge tab so mode applies even before storage event round-trip finishes.
        if (activeTab && activeTab.id) {
          try { await chrome.tabs.sendMessage(activeTab.id, { type: "dp:refresh" }, { frameId: 0 }); } catch (_) {}
        }
        scheduleStatusRefresh();
      });
    });

    $("resetSiteRule").addEventListener("click", () => {
      if (!currentHost) return;
      const next = Object.assign({}, settings.sites);
      delete next[currentHost];
      settings.sites = next;
      saveSettings();
      render();
    });

    document.querySelectorAll(".theme-chip").forEach((chip) => {
      chip.addEventListener("click", () => {
        settings.theme = chip.dataset.theme;
        saveSettings();
        render();
      });
    });

    $("darkness").addEventListener("input", (e) => {
      settings.darkness = Number(e.target.value);
      $("darknessValue").textContent = settings.darkness + "%";
      saveSettings();
    });

    $("textGuard").addEventListener("change", (e) => {
      settings.textGuard = e.target.checked;
      saveSettings();
      render();
    });

    $("iconGuard").addEventListener("change", (e) => {
      settings.iconGuard = e.target.checked;
      saveSettings();
      render();
    });

    $("rescanBtn").addEventListener("click", async () => {
      if (!activeTab || !activeTab.id || unsupportedReason) return;
      $("statBg").textContent = "…";
      try {
        const res = await chrome.tabs.sendMessage(activeTab.id, { type: "dp:rescan" }, { frameId: 0 });
        if (res && res.status) liveStatus = res.status;
      } catch (_) {}
      render();
      setTimeout(async () => {
        await queryLiveStatus();
        render();
      }, 500);
    });

    $("optionsBtn").addEventListener("click", () => {
      try {
        const p = chrome.runtime.openOptionsPage();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch (_) {}
    });

    try {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area === "local" && changes[STORAGE_KEY]) {
          settings = mergeSettings(changes[STORAGE_KEY].newValue);
          render();
        }
      });
    } catch (_) {}
  }

  async function init() {
    await loadStorage();
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      activeTab = tab || null;
    } catch (_) {}

    if (activeTab && activeTab.url) {
      currentHost = hostFromUrl(activeTab.url);
      try {
        const u = new URL(activeTab.url);
        isFilePage = u.protocol === "file:";
        if (!currentHost) {
          unsupportedReason = "Browser system pages (like chrome:// or the Chrome Web Store) don't allow extensions to change their colors.";
        }
      } catch (_) {
        unsupportedReason = "This page can't be styled by Dark Page.";
      }
    } else {
      unsupportedReason = "Open a regular website to use Dark Page.";
    }

    bindEvents();
    await queryLiveStatus();
    render();
  }

  init();
})();
