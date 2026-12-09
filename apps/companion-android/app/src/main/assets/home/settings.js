/*
 * Settings of the Terax companion. Data and actions come from the Android shell through
 * window.TeraxSettings; state updates arrive through window.teraxSettingsEvent. Without the
 * shell (a desktop browser) it renders sample data so the page can be worked on directly.
 */
(function () {
  "use strict";

  var bridge = window.TeraxSettings || null;
  var ui = window.TeraxUi;
  var THEMES = ui.THEMES;
  var esc = ui.esc;
  var ACCENTS = ["#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#f97316", "#22c55e", "#14b8a6"];

  function $(id) { return document.getElementById(id); }

  var state = null;

  function readState() {
    if (!bridge) return sampleState();
    try {
      return JSON.parse(bridge.state());
    } catch (e) {
      return state || { appVersion: "", desktops: [], update: { state: "idle" }, appearance: ui.defaultAppearance() };
    }
  }

  function call(method) {
    if (!bridge || typeof bridge[method] !== "function") return;
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      bridge[method].apply(bridge, args);
    } catch (e) {
      /* The shell rejected the call; the next state event shows the truth. */
    }
  }

  window.teraxSettingsEvent = function (event) {
    if (!event || event.type !== "state" || !event.state) return;
    state = event.state;
    render();
  };

  /** Back closes Settings: there is nothing layered on top of it. */
  window.teraxBack = function () { return false; };

  function render() {
    if (!state) return;
    ui.applyAppearance(appearance());
    renderAbout();
    renderVoice();
    renderModels();
    renderAppearance();
  }

  /* ------------------------------------------------------------------- about */

  function updateText(u) {
    switch (u && u.state) {
      case "checking": return "Checking GitHub for a newer Pi-Terax Companion...";
      case "available": return "Pi-Terax Companion " + esc(u.version) + " is available" + (u.prerelease ? " (pre-release)" : "") + ".";
      case "current": return "This is the latest version" + (u.version ? " (newest published: " + esc(u.version) + ")" : "") + ".";
      case "none": return "No release carries a companion APK yet.";
      case "failed": return "The check failed: " + esc(u.message || "unknown error") + ".";
      default: return "";
    }
  }

  function desktopRow(d) {
    var u = d.update;
    var meta = d.version ? "Pi-Terax " + esc(d.version) : "Version not known yet";
    if (d.lastSeenMs) meta += " · seen " + esc(ui.timeLabel(d.lastSeenMs));
    var note = "";
    if (u && u.side === "companion") {
      note = '<span class="row-note' + (u.required ? " err" : "") + '">' +
        (u.required ? "This app must update to talk to it" : "This app is older than this desktop") + "</span>" +
        '<button type="button" class="chip-btn" data-desktop-update="' + esc(d.id) + '"><span>' +
        ui.icon("download", 16) + "</span>Install " + esc(u.version) + "</button>";
    } else if (u && u.side === "desktop") {
      note = '<span class="row-note' + (u.required ? " err" : "") + '">Update Pi-Terax on this desktop</span>';
    }
    return '<div class="list-row column"><div class="list-line"><b>' + esc(d.name || "Terax desktop") + '</b><span class="muted mono">' +
      meta + "</span></div>" + (note ? '<div class="row-actions">' + note + "</div>" : "") + "</div>";
  }

  function renderAbout() {
    $("app-version").textContent = state.appVersion || "unknown";
    var u = state.update || { state: "idle" };
    var text = updateText(u);
    $("update-row").hidden = !text;
    $("update-text").innerHTML = text;
    $("check-update").disabled = u.state === "checking";
    var available = u.state === "available";
    $("install-update").hidden = !available;
    if (available) $("install-label").textContent = "Download and install " + u.version;
    var desktops = state.desktops || [];
    $("desktop-versions").hidden = desktops.length === 0;
    $("desktop-versions").innerHTML = desktops.map(desktopRow).join("");
  }

  /* ------------------------------------------------------------------- voice */

  var LANGUAGE_NAMES = {
    "": "Detect", es: "Español", en: "English", fr: "Français", de: "Deutsch", it: "Italiano", pt: "Português",
    nl: "Nederlands", pl: "Polski", el: "Ελληνικά", ar: "العربية", ja: "日本語", ko: "한국어", vi: "Tiếng Việt", zh: "中文"
  };

  function speech() {
    return state.speech || { dictation: "remote", listening: "remote", language: "", languages: [""] };
  }

  function saveSpeech(patch) {
    state.speech = Object.assign({}, speech(), patch);
    call("saveSpeech", JSON.stringify(patch));
    render();
  }

  function modelTitle(id) {
    var m = (state.models || []).filter(function (x) { return x.id === id; })[0];
    return m ? m.title : null;
  }

  function usesText(mode, usesId) {
    var title = modelTitle(usesId);
    if (mode === "edge") return title ? "on this phone · " + title : "no model installed · the desktop does it";
    return title ? "on the desktop · " + title + " if it is unreachable" : "on the desktop";
  }

  function fillModelSelect(select, row, kind, current) {
    var installed = (state.models || []).filter(function (m) { return m.kind === kind && m.installed; });
    row.hidden = installed.length < 2;
    select.innerHTML = installed.map(function (m) { return '<option value="' + esc(m.id) + '">' + esc(m.title) + "</option>"; }).join("");
    if (installed.length) select.value = current && installed.some(function (m) { return m.id === current; }) ? current : installed[0].id;
  }

  function renderVoice() {
    var v = speech();
    document.querySelectorAll("[data-speech]").forEach(function (b) {
      b.setAttribute("aria-checked", String(v[b.getAttribute("data-speech")] === b.getAttribute("data-value")));
    });
    $("dictation-uses").textContent = usesText(v.dictation, v.dictationUses);
    $("listening-uses").textContent = usesText(v.listening, v.listeningUses);
    var langs = v.languages || [""];
    var select = $("dictation-language");
    if (select.options.length !== langs.length) {
      select.innerHTML = langs.map(function (l) { return '<option value="' + esc(l) + '">' + esc(LANGUAGE_NAMES[l] || l) + "</option>"; }).join("");
    }
    select.value = v.language || "";
    fillModelSelect($("dictation-model"), $("dictation-model-row"), "stt", v.dictationUses);
    fillModelSelect($("listening-model"), $("listening-model-row"), "tts", v.listeningUses);
  }

  function bindVoice() {
    document.querySelectorAll("[data-speech]").forEach(function (b) {
      b.addEventListener("click", function () {
        var patch = {};
        patch[b.getAttribute("data-speech")] = b.getAttribute("data-value");
        saveSpeech(patch);
      });
    });
    $("dictation-language").addEventListener("change", function (e) { saveSpeech({ language: e.target.value }); });
    $("dictation-model").addEventListener("change", function (e) { saveSpeech({ dictationModel: e.target.value }); });
    $("listening-model").addEventListener("change", function (e) { saveSpeech({ listeningModel: e.target.value }); });
  }

  /* ------------------------------------------------------------------ models */

  function bytesLabel(n) {
    if (!n || n < 0) return "0 MB";
    if (n >= 1e9) return (n / 1e9).toFixed(2) + " GB";
    if (n >= 1e6) return Math.round(n / 1e6) + " MB";
    return Math.max(1, Math.round(n / 1e3)) + " kB";
  }

  var KIND_LABELS = { stt: "Dictation", tts: "Reading voice" };

  function modelAction(m) {
    var id = esc(m.id);
    if (m.state === "downloading" || m.state === "queued") {
      return '<button type="button" class="chip-btn" data-model-cancel="' + id + '"><span>' + ui.icon("close", 16) + "</span>Cancel</button>";
    }
    if (m.installed) {
      return '<button type="button" class="chip-btn danger" data-model-uninstall="' + id + '"><span>' + ui.icon("trash", 16) + "</span>Uninstall</button>";
    }
    return '<button type="button" class="chip-btn" data-model-install="' + id + '"' + (m.available === false ? " disabled" : "") + "><span>" +
      ui.icon("download", 16) + "</span>Install · " + bytesLabel(m.sizeBytes) + "</button>";
  }

  function modelStatus(m) {
    if (m.state === "queued") return "Waiting for the download before it";
    if (m.state === "downloading") {
      var pct = m.sizeBytes ? Math.min(100, Math.floor((m.doneBytes / m.sizeBytes) * 100)) : 0;
      return '<span class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '"><i style="width:' + pct +
        '%"></i></span><small>' + (m.state === "downloading" && m.verifying ? "Checking" : "Downloading") + " " +
        bytesLabel(m.doneBytes) + " of " + bytesLabel(m.sizeBytes) + " · " + pct + " %</small>";
    }
    if (m.state === "failed") return '<span class="row-note err">' + esc(m.error || "The download failed") + "</span>";
    if (m.installed) return "Installed · " + bytesLabel(m.bytesOnDisk) + " on this phone";
    if (m.bytesOnDisk > 0) return "Partly downloaded · " + bytesLabel(m.bytesOnDisk) + " kept to resume";
    if (m.available === false) return '<span class="row-note err">' + esc(m.unavailableReason || "Not available in this build") + "</span>";
    return "Not installed";
  }

  function modelRow(m) {
    var langs = (m.languages || []).join(", ");
    return '<div class="list-row column model" data-model="' + esc(m.id) + '">' +
      '<div class="list-line"><b>' + esc(m.title) + '</b><span class="muted">' + esc(KIND_LABELS[m.kind] || m.kind) + "</span></div>" +
      '<div class="row-text muted">' + esc(m.description || "") + (langs ? " · " + esc(langs) : "") + "</div>" +
      '<div class="row-text muted">' + esc(m.license || "") + (m.source ? ' · <span class="mono">' + esc(m.source) + "</span>" : "") + "</div>" +
      '<div class="model-status">' + modelStatus(m) + "</div>" +
      '<div class="row-actions">' + modelAction(m) + "</div></div>";
  }

  function renderModels() {
    var models = state.models || [];
    $("models").innerHTML = models.length ? models.map(modelRow).join("") : '<div class="list-row muted">No models are offered in this build.</div>';
    var used = models.reduce(function (sum, m) { return sum + (m.bytesOnDisk || 0); }, 0);
    $("storage").textContent = "Speech models use " + bytesLabel(used) + (state.freeBytes ? " · " + bytesLabel(state.freeBytes) + " free on this phone" : "");
  }

  function bindModels() {
    $("models").addEventListener("click", function (e) {
      var install = e.target.closest("[data-model-install]");
      if (install) { call("installModel", install.getAttribute("data-model-install")); return; }
      var cancel = e.target.closest("[data-model-cancel]");
      if (cancel) { call("cancelModel", cancel.getAttribute("data-model-cancel")); return; }
      var remove = e.target.closest("[data-model-uninstall]");
      if (remove) call("uninstallModel", remove.getAttribute("data-model-uninstall"));
    });
  }

  /* -------------------------------------------------------------- appearance */

  function appearance() {
    return state.appearance || ui.defaultAppearance();
  }

  function saveAppearance(patch) {
    var next = Object.assign({}, appearance(), patch);
    state.appearance = next;
    var payload = Object.assign({}, next);
    delete payload.systemDark;
    call("saveAppearance", JSON.stringify(payload));
    render();
  }

  function fillSelect(select, fonts, current) {
    if (select.options.length !== fonts.length) {
      select.innerHTML = fonts.map(function (f) { return '<option value="' + esc(f) + '">' + esc(f) + "</option>"; }).join("");
    }
    select.value = current;
  }

  function renderAppearance() {
    var a = appearance();
    document.querySelectorAll("#mode [data-mode]").forEach(function (b) {
      b.setAttribute("aria-checked", String(b.getAttribute("data-mode") === a.mode));
    });
    document.querySelector('[data-toggle="followDesktop"]').setAttribute("aria-checked", String(!!a.followDesktop));

    var ids = state.themes && state.themes.length ? state.themes : Object.keys(THEMES);
    $("theme-label").textContent = (a.followDesktop ? "Theme here and for desktops that do not send theirs · " : "Fixed theme · ") + ui.themeName(a.theme);
    $("themes").innerHTML = ids.filter(function (id) { return THEMES[id]; }).map(function (id) {
      var p = THEMES[id];
      return '<button type="button" class="theme" aria-label="' + esc(ui.themeName(id)) + '" aria-pressed="' + (id === a.theme) +
        '" data-theme="' + esc(id) + '" style="background:' + p[0] + ";border-color:" + p[4] + '40">' +
        '<span class="dots"><i style="background:' + p[5] + '"></i><i style="background:' + p[6] + '"></i><i style="background:' + p[7] + '"></i></span>' +
        '<span class="name" style="color:' + p[3] + '">' + esc(ui.themeName(id)) + "</span></button>";
    }).join("");

    var themeAccent = (THEMES[ui.resolveTheme(a)] || THEMES["tokyo-night"])[5];
    $("accent-label").textContent = "Accent colour · " + (a.accent ? a.accent : "from the theme");
    $("accents").innerHTML = '<button type="button" class="swatch" role="radio" aria-checked="' + !a.accent +
      '" aria-label="Theme accent" data-accent="" style="background:' + themeAccent + '"></button>' +
      ACCENTS.map(function (c) {
        return '<button type="button" class="swatch" role="radio" aria-checked="' + (a.accent === c) + '" aria-label="Accent ' + c +
          '" data-accent="' + c + '" style="background:' + c + '"></button>';
      }).join("");

    fillSelect($("ui-font"), state.uiFonts || ["Inter"], a.uiFont);
    fillSelect($("mono-font"), state.monoFonts || ["JetBrains Mono"], a.monoFont);
    $("ui-font").style.fontFamily = "'" + a.uiFont + "', system-ui, sans-serif";
    var percent = Math.round((a.textScale || 1) * 100);
    $("scale").value = String(percent);
    $("scale-value").textContent = percent + " %";
  }

  function bindAppearance() {
    $("mode").addEventListener("click", function (e) {
      var b = e.target.closest("[data-mode]");
      if (b) saveAppearance({ mode: b.getAttribute("data-mode") });
    });
    var follow = document.querySelector('[data-toggle="followDesktop"]');
    follow.addEventListener("click", function () { saveAppearance({ followDesktop: !appearance().followDesktop }); });
    follow.addEventListener("keydown", function (e) {
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); saveAppearance({ followDesktop: !appearance().followDesktop }); }
    });
    $("themes").addEventListener("click", function (e) {
      var b = e.target.closest("[data-theme]");
      if (!b) return;
      var id = b.getAttribute("data-theme");
      // Picking a light theme in dark mode (or the reverse) also switches the mode.
      var light = /-light$/.test(id);
      var patch = { theme: id };
      if (light !== ui.isLight(appearance())) patch.mode = light ? "light" : "dark";
      saveAppearance(patch);
    });
    $("accents").addEventListener("click", function (e) {
      var b = e.target.closest("[data-accent]");
      if (b) saveAppearance({ accent: b.getAttribute("data-accent") || null });
    });
    $("ui-font").addEventListener("change", function (e) { saveAppearance({ uiFont: e.target.value }); });
    $("mono-font").addEventListener("change", function (e) { saveAppearance({ monoFont: e.target.value }); });
    $("scale").addEventListener("input", function (e) {
      var percent = Number(e.target.value);
      $("scale-value").textContent = percent + " %";
      document.documentElement.style.fontSize = Math.round(16 * percent) / 100 + "px";
    });
    $("scale").addEventListener("change", function (e) { saveAppearance({ textScale: Number(e.target.value) / 100 }); });
  }

  /* ------------------------------------------------------------------ wiring */

  function bindActions() {
    document.body.addEventListener("click", function (e) {
      var target = e.target.closest("[data-action]");
      if (target && target.getAttribute("data-action") === "close") {
        call("close");
        return;
      }
      var desktop = e.target.closest("[data-desktop-update]");
      if (desktop) call("installDesktopVersion", desktop.getAttribute("data-desktop-update"));
    });
    $("check-update").addEventListener("click", function () {
      call("checkUpdate");
      if (!bridge) { state.update = { state: "checking" }; render(); }
    });
    $("install-update").addEventListener("click", function () { call("installUpdate"); });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { state = readState(); render(); }
    });
  }

  /* --------------------------------------------------- sample data (browser) */

  function sampleState() {
    var now = Date.now();
    return {
      appVersion: "0.9.0-dev.38",
      update: { state: "available", version: "0.9.0-dev.39", prerelease: true },
      desktops: [
        { id: "a", name: "Mac Studio", version: "0.9.0-dev.40", lastSeenMs: now, update: { side: "companion", required: false, version: "0.9.0-dev.40" } },
        { id: "b", name: "MacBook M2", version: "0.9.0-dev.37", lastSeenMs: now - 3600e3, update: { side: "desktop", required: false, version: "0.9.0-dev.37" } }
      ],
      models: [
        { id: "stt-sample", kind: "stt", title: "Cohere Transcribe 2 Nano", description: "Dictation with punctuation, the desktop's Light model; detects the language", languages: ["es", "en", "fr", "de", "it", "pt"], license: "Apache-2.0 (Cohere)", source: "huggingface.co/onnx-community/...", sizeBytes: 546e6, installed: true, bytesOnDisk: 546e6, state: "idle" },
        { id: "tts-sample", kind: "tts", title: "Kitten TTS 2 Nano", description: "A 17M Kokoro-style voice per language, the smallest download", languages: ["es", "en"], license: "Apache-2.0 (KittenML)", source: "huggingface.co/KittenML/...", sizeBytes: 48e6, installed: false, bytesOnDisk: 20e6, state: "downloading", doneBytes: 20e6 }
      ],
      freeBytes: 12e9,
      speech: { dictation: "edge", listening: "remote", language: "", languages: ["", "es", "en", "fr", "de", "it", "pt", "nl", "pl", "el", "ar", "ja", "ko", "vi", "zh"], dictationUses: "stt-sample", listeningUses: null },
      appearance: ui.defaultAppearance(),
      themes: Object.keys(THEMES),
      uiFonts: ["Inter", "IBM Plex Sans", "Space Grotesk", "DM Sans", "Manrope", "Source Sans 3"],
      monoFonts: ["JetBrains Mono", "IBM Plex Mono", "Fira Code", "Source Code Pro", "Roboto Mono", "Ubuntu Mono"]
    };
  }

  ui.fillIcons();
  bindVoice();
  bindModels();
  bindAppearance();
  bindActions();
  state = readState();
  render();
})();
