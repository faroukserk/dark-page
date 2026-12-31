/* Dark Page — Options page controller */
(function () {
  "use strict";

  const STORAGE_KEY = "darkpageSettings";
  const C = window.DarkPageCore;
  const $ = (id) => document.getElementById(id);

  let settings = mergeSettings(null);
  let toastTimer = null;
  let confirmResetUntil = 0;

  function mergeSettings(raw) {
    const base = JSON.parse(JSON.stringify(C.DEFAULT_SETTINGS));
    if (raw && typeof raw === "object") {
      for (const k of ["globalEnabled", "defaultMode", "theme", "darkness", "textGuard", "iconGuard"]) {
        if (raw[k] !== undefined) base[k] = raw[k];
      }
      base.backgroundImages = C.normalizeBgImageMode(raw.backgroundImages);
      if (raw.sites && typeof raw.sites === "object" && !Array.isArray(raw.sites)) {
        for (const [k, v] of Object.entries(raw.sites)) {
          if (v === "auto" || v === "on" || v === "off") base.sites[k] = v;
        }
      }
    }
    base.darkness = C.clamp(Number(base.darkness), 0, 100);
    return base;
  }

  function showToast(msg) {
    const t = $("toast");
    t.textContent = msg;
    t.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  async function load() {
    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      settings = mergeSettings(data ? data[STORAGE_KEY] : null);
    } catch (_) {}
  }

  async function save() {
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
    render();
  }

  function render() {
    $("globalEnabled").checked = !!settings.globalEnabled;
    $("textGuard").checked = !!settings.textGuard;
    $("iconGuard").checked = !!settings.iconGuard;
    $("backgroundImages").value = C.normalizeBgImageMode(settings.backgroundImages);

    $("defaultModeGroup").querySelectorAll("button").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.mode === settings.defaultMode);
    });

    $("presetGrid").querySelectorAll(".preset-card").forEach((card) => {
      card.classList.toggle("active", card.dataset.theme === settings.theme);
    });

    if (document.activeElement !== $("darkness")) $("darkness").value = settings.darkness;
    $("darknessValue").textContent = settings.darkness + "%";

    renderSiteList();
  }

  function renderSiteList() {
    const sites = settings.sites || {};
    const entries = Object.entries(sites).sort((a, b) => a[0].localeCompare(b[0]));
    const filter = ($("siteSearch").value || "").trim().toLowerCase();
    const visible = entries.filter(([d]) => !filter || d.toLowerCase().includes(filter));

    $("ruleCount").textContent = entries.length + (entries.length === 1 ? " site" : " sites");
    const container = $("sitesList");
    container.textContent = "";

    if (visible.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-sites";
      empty.textContent = entries.length === 0
        ? "No custom site rules yet — every site follows your default mode."
        : "No sites match that filter.";
      container.appendChild(empty);
      return;
    }

    for (const [domain, mode] of visible) {
      const row = document.createElement("div");
      row.className = "site-row";

      const name = document.createElement("span");
      name.className = "site-row-domain";
      name.textContent = domain === "__local_files__" ? "Local files (file://)" : domain;
      name.title = name.textContent;

      const select = document.createElement("select");
      for (const optVal of ["auto", "on", "off"]) {
        const opt = document.createElement("option");
        opt.value = optVal;
        opt.textContent = optVal === "auto" ? "Auto" : optVal === "on" ? "Force" : "Off";
        if (mode === optVal) opt.selected = true;
        select.appendChild(opt);
      }
      select.addEventListener("change", async () => {
        settings.sites[domain] = select.value;
        await save();
        showToast("Rule updated for " + name.textContent);
      });

      const del = document.createElement("button");
      del.type = "button";
      del.className = "icon-btn";
      del.title = "Remove rule for " + name.textContent;
      del.textContent = "×";
      del.addEventListener("click", async () => {
        delete settings.sites[domain];
        await save();
        showToast("Rule removed for " + name.textContent);
      });

      row.appendChild(name);
      row.appendChild(select);
      row.appendChild(del);
      container.appendChild(row);
    }
  }

  function bind() {
    $("globalEnabled").addEventListener("change", async (e) => {
      settings.globalEnabled = e.target.checked;
      await save();
    });
    $("textGuard").addEventListener("change", async (e) => {
      settings.textGuard = e.target.checked;
      await save();
    });
    $("iconGuard").addEventListener("change", async (e) => {
      settings.iconGuard = e.target.checked;
      await save();
    });
    $("backgroundImages").addEventListener("change", async (e) => {
      settings.backgroundImages = C.normalizeBgImageMode(e.target.value);
      await save();
      showToast("Background textures: " + e.target.value);
    });

    $("diagBtn").addEventListener("click", async () => {
      const statusEl = $("diagStatus");
      const showDiagStatus = (msg) => {
        statusEl.textContent = msg;
        statusEl.hidden = false;
      };
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || !tab.id) {
          showDiagStatus("No active tab found. Switch to the website tab you want to diagnose.");
          return;
        }
        let res;
        try {
          res = await chrome.tabs.sendMessage(tab.id, { type: "dp:diagnose" }, { frameId: 0 });
        } catch (_) {
          res = null;
        }
        if (!res || !res.ok) {
          showDiagStatus("Dark Page isn't active on the current tab (browser pages and unsupported pages can't be inspected). Switch to the website tab and try again.");
          return;
        }
        const text = JSON.stringify(res.report, null, 2);
        try {
          await navigator.clipboard.writeText(text);
        } catch (_) {
          const ta = document.createElement("textarea");
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        const n = (res.report.brightSurfaces || []).length;
        showDiagStatus("Copied diagnostic report for " + res.report.hostname + " — " + n + " bright surface(s) remaining, state: " + res.report.status.state + ".");
        showToast("Diagnostics copied to clipboard");
      } catch (err) {
        showDiagStatus("Could not build diagnostics: " + (err && err.message ? err.message : err));
      }
    });

    $("defaultModeGroup").querySelectorAll("button").forEach((btn) => {
      btn.addEventListener("click", async () => {
        settings.defaultMode = btn.dataset.mode;
        await save();
      });
    });

    $("presetGrid").querySelectorAll(".preset-card").forEach((card) => {
      card.addEventListener("click", async () => {
        settings.theme = card.dataset.theme;
        await save();
      });
    });

    $("darkness").addEventListener("input", async (e) => {
      settings.darkness = Number(e.target.value);
      $("darknessValue").textContent = settings.darkness + "%";
      await save();
    });

    $("addSiteForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const rawInput = $("newSiteDomain").value.trim().toLowerCase();
      const mode = $("newSiteMode").value;
      const err = $("addSiteError");
      err.hidden = true;

      let domain = C.normalizeHostname(rawInput);
      if (rawInput === "file://" || rawInput === "local") domain = "__local_files__";

      if (!domain || (!domain.includes(".") && domain !== "localhost" && domain !== "__local_files__")) {
        err.textContent = "Enter a valid domain like example.com (or localhost).";
        err.hidden = false;
        return;
      }
      if (/[^a-z0-9._-]/.test(domain)) {
        err.textContent = "Domains can only contain letters, numbers, dots and hyphens.";
        err.hidden = false;
        return;
      }

      settings.sites[domain] = mode;
      $("newSiteDomain").value = "";
      await save();
      showToast("Saved rule: " + domain + " → " + mode);
    });

    $("siteSearch").addEventListener("input", renderSiteList);

    $("exportBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "dark-page-settings.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Settings exported");
    });

    $("importInput").addEventListener("change", async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        settings = mergeSettings(parsed);
        await save();
        showToast("Settings imported");
      } catch (_) {
        showToast("Import failed — invalid JSON file");
      }
      e.target.value = "";
    });

    $("resetBtn").addEventListener("click", async () => {
      const now = Date.now();
      if (now > confirmResetUntil) {
        confirmResetUntil = now + 4000;
        $("resetBtn").textContent = "Click again to confirm reset";
        setTimeout(() => {
          if (Date.now() >= confirmResetUntil) {
            $("resetBtn").textContent = "Reset to defaults";
          }
        }, 4100);
        return;
      }
      settings = mergeSettings(null);
      confirmResetUntil = 0;
      $("resetBtn").textContent = "Reset to defaults";
      await save();
      showToast("All settings reset to defaults");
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
    await load();
    bind();
    render();
  }

  init();
})();
