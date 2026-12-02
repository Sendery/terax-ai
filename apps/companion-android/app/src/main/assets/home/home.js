/*
 * Connections screen of the Terax companion. Data and actions come from the Android shell
 * through window.TeraxHome; state updates arrive through window.teraxHomeEvent. Without the
 * shell (a desktop browser) it renders sample data so the page can be worked on directly.
 */
(function () {
  "use strict";

  var bridge = window.TeraxHome || null;
  var THEMES = window.TERAX_THEMES || {};
  var THEME_NAMES = window.TERAX_THEME_NAMES || {};
  var ACCENTS = ["#3b82f6", "#6366f1", "#a855f7", "#ec4899", "#f97316", "#22c55e", "#14b8a6"];
  var ICON_LABELS = {
    monitor: "Desktop", laptop: "Laptop", server: "Server", linux: "Linux",
    windows: "Windows", android: "Android", chip: "Board"
  };
  var LONG_PRESS_MS = 480;

  var ICONS = {
    monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
    laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M3 19h18"/>',
    server: '<rect x="4" y="4" width="16" height="6" rx="1.5"/><rect x="4" y="14" width="16" height="6" rx="1.5"/><path d="M8 7h.01M8 17h.01"/>',
    android: '<path d="M5 17a7 7 0 0 1 14 0v2H5z"/><path d="M8 10.5 6.5 8M16 10.5 17.5 8"/><path d="M9.5 15h.01M14.5 15h.01"/>',
    linux: '<path d="M12 3c-2.2 0-3 2-3 4.5 0 1.6-.6 2.8-1.6 4.2C6.2 13.4 5 15.3 5 17.5 5 19.5 7 21 12 21s7-1.5 7-3.5c0-2.2-1.2-4.1-2.4-5.8-1-1.4-1.6-2.6-1.6-4.2C15 5 14.2 3 12 3z"/><path d="M10.5 8h.01M13.5 8h.01"/>',
    windows: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9 7 7M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    up: '<path d="m6 15 6-6 6 6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    text: '<path d="M5 6h14M12 6v13M8 19h8"/>'
  };

  function icon(name, size, strokeWidth) {
    return '<svg width="' + (size || 18) + '" height="' + (size || 18) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
      (strokeWidth || 2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || "") + "</svg>";
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function $(id) { return document.getElementById(id); }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /* ------------------------------------------------------------------ state */

  var state = null;
  var editing = null;

  function defaultAppearance() {
    return { mode: "system", followDesktop: true, theme: "tokyo-night", accent: null,
      uiFont: "Inter", monoFont: "JetBrains Mono", textScale: 1, systemDark: true };
  }

  function readState() {
    if (!bridge) return sampleState();
    try {
      return JSON.parse(bridge.state());
    } catch (e) {
      return state || { desktops: [], appearance: defaultAppearance(), palette: [], icons: [] };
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

  window.teraxHomeEvent = function (event) {
    if (!event || event.type !== "state" || !event.state) return;
    state = event.state;
    render();
  };

  window.teraxBack = function () {
    if (!$("look-scrim").hidden) { closeLook(); return true; }
    if (!$("pair-scrim").hidden) { $("pair-scrim").hidden = true; return true; }
    if (!$("appearance").hidden) { $("appearance").hidden = true; return true; }
    return false;
  };

  /* ------------------------------------------------------------------ theme */

  function isLight(a) {
    return a.mode === "light" || (a.mode === "system" && !a.systemDark);
  }

  /** The theme the home draws with: the fixed theme, switched to its light or dark variant. */
  function resolveTheme(a) {
    var chosen = THEMES[a.theme] ? a.theme : "tokyo-night";
    var base = chosen.replace(/-light$/, "");
    var wanted = isLight(a) ? base + "-light" : base;
    return THEMES[wanted] ? wanted : chosen;
  }

  function themeName(id) {
    var base = id.replace(/-light$/, "");
    var name = THEME_NAMES[base] || base;
    return id === base ? name : name + " Light";
  }

  function applyAppearance(a) {
    var p = THEMES[resolveTheme(a)] || THEMES["tokyo-night"];
    var accent = a.accent || p[5];
    var vars = {
      "--bg": p[0], "--panel": p[1], "--raised": p[2], "--text": p[3], "--muted": p[4],
      "--accent": accent, "--ok": p[6], "--warn": p[7], "--err": p[8], "--violet": p[9], "--term": p[10],
      "--line": p[4] + "40", "--accent-soft": accent + "26", "--scrim": p[0] + "b3",
      "--ui": "'" + a.uiFont + "', system-ui, sans-serif",
      "--mono": "'" + a.monoFont + "', ui-monospace, monospace"
    };
    var root = document.documentElement;
    Object.keys(vars).forEach(function (k) { root.style.setProperty(k, vars[k]); });
    root.style.fontSize = Math.round(16 * (a.textScale || 1) * 100) / 100 + "px";
    root.style.colorScheme = isLight(a) ? "light" : "dark";
  }

  function stateColor(key) {
    return { working: "var(--ok)", waiting: "var(--warn)", error: "var(--err)", idle: "var(--muted)" }[key] || "var(--muted)";
  }

  /* ------------------------------------------------------------------ cards */

  function ringSvg(stats, dim) {
    var size = 66, sw = 7;
    var r = (size - sw) / 2 - 1, c = size / 2, circ = 2 * Math.PI * r;
    var segments = (stats && stats.ring) || [];
    var gap = segments.length > 1 ? 3 : 0;
    var total = stats ? stats.tasks : 0;
    var out = '<svg class="ring" width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + " " + size +
      '" role="img" aria-label="' + esc(plural(total, "task", "tasks")) + '">' +
      '<circle cx="' + c + '" cy="' + c + '" r="' + r.toFixed(1) + '" fill="none" stroke="var(--raised)" stroke-width="' + sw + '"/>';
    segments.forEach(function (s) {
      var len = circ * s.sweep;
      var dash = Math.max(len - gap, 0.5);
      out += '<circle cx="' + c + '" cy="' + c + '" r="' + r.toFixed(1) + '" fill="none" stroke="' +
        (dim ? "var(--muted)" : stateColor(s.state)) + '" stroke-width="' + sw + '" stroke-dasharray="' + dash.toFixed(1) + " " +
        circ.toFixed(1) + '" stroke-dashoffset="' + (-circ * s.start).toFixed(1) + '" transform="rotate(-90 ' + c + " " + c + ')"/>';
    });
    out += '<text x="' + c + '" y="' + (c - 1) + '" text-anchor="middle" font-size="19" font-weight="700" fill="var(--text)" font-family="inherit">' +
      (stats ? total : "-") + "</text>";
    out += '<text x="' + c + '" y="' + (c + 13) + '" text-anchor="middle" font-size="9" fill="var(--muted)" font-family="inherit">tasks</text></svg>';
    return out;
  }

  function tileHtml(look) {
    if (look.icon === "initials" && look.initials) return '<span class="tile">' + esc(look.initials) + "</span>";
    return '<span class="tile">' + icon(ICONS[look.icon] ? look.icon : "monitor", 15) + "</span>";
  }

  function timeLabel(ms) {
    if (!ms) return "";
    var d = new Date(ms), now = new Date();
    var hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    var yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return "today " + hm;
    if (d.toDateString() === yesterday.toDateString()) return "yesterday " + hm;
    return d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + hm;
  }

  function statusHtml(status) {
    var label = { online: "online", connecting: "connecting", offline: "offline", revoked: "removed" }[status] || status;
    return '<span class="status ' + esc(status) + '"><span class="dot"></span>' + label + "</span>";
  }

  function metaText(d) {
    var s = d.stats;
    if (d.status === "online" && s) {
      return "Pi-Terax " + (s.version || "?") + " · " + s.latencyMs + " ms";
    }
    if (d.status === "revoked") return "This phone was removed on the desktop. Long-press to remove it here.";
    if (d.status === "connecting") return d.lastSeenMs ? "Opening the tunnel · last seen " + timeLabel(d.lastSeenMs) : "Opening the tunnel";
    if (!d.lastSeenMs) return "Never connected yet";
    return "Last connection " + timeLabel(d.lastSeenMs) + (s ? " · state saved then" : "");
  }

  function legendHtml(d) {
    var s = d.stats;
    if (!s || !s.tasks) return "";
    var live = d.status === "online";
    var parts = [
      ["working", s.working, live ? "working" : "were working"],
      ["waiting", s.waiting, live ? "waiting" : "were waiting"],
      ["error", s.error, s.error === 1 ? "error" : "errors"],
      ["idle", s.idle, "idle"]
    ];
    return parts.filter(function (p) { return p[1] > 0; }).map(function (p) {
      var color = live ? stateColor(p[0]) : "var(--muted)";
      return '<span style="color:' + color + '"><i></i>' + p[1] + " " + p[2] + "</span>";
    }).join("");
  }

  function countsHtml(d) {
    var s = d.stats;
    if (!s) return "";
    var html = "<span>" + plural(s.terminals, "terminal", "terminals") + "</span>";
    if (d.status === "online" && s.waiting > 0) {
      html += '<span class="warn">' + s.waiting + (s.waiting === 1 ? " needs you" : " need you") + "</span>";
    } else if (s.tabs) {
      html += '<span class="soft">' + plural(s.tabs, "tab", "tabs") + "</span>";
    }
    return html;
  }

  /* An older companion gets a download of the desktop's version; an older desktop a note. */
  function updateHtml(d) {
    var u = d.update;
    if (!u || d.status === "revoked") return "";
    var v = esc(u.version || "?");
    if (u.side === "companion") {
      var text = u.required ? "Needs Pi-Terax Companion " + v : "Pi-Terax Companion " + v + " is available";
      return '<span class="card-update' + (u.required ? " required" : "") + '"><span>' + text + "</span>" +
        (u.url ? '<button type="button" class="update-btn" data-update="' + esc(d.id) + '">Update Pi-Terax Companion</button>' : "") +
        "</span>";
    }
    var name = esc(d.name || "this desktop");
    return '<span class="card-update soft' + (u.required ? " required" : "") + '"><span>Update Pi-Terax on ' + name +
      " (" + v + (u.required ? ", cannot connect" : "") + ")</span></span>";
  }

  function cardVars(color) {
    return "--card:" + color + ";--card-soft:" + color + "24;--card-line:" + color + "80";
  }

  function cardHtml(d) {
    var online = d.status === "online";
    return '<article class="card' + (online ? "" : " offline") + '" data-id="' + esc(d.id) + '" style="' + cardVars(d.color) +
      '" tabindex="0" role="button" aria-label="' + esc(d.name || "Terax desktop") + '">' +
      '<span class="card-bar"></span>' + ringSvg(d.stats, !online) +
      '<span class="card-main">' +
      '<span class="card-title">' + tileHtml(d.look || {}) + '<span class="card-name">' + esc(d.name || "Terax desktop") + "</span>" + statusHtml(d.status) + "</span>" +
      '<span class="card-meta">' + esc(metaText(d)) + "</span>" +
      '<span class="card-counts">' + countsHtml(d) + "</span>" +
      '<span class="legend">' + legendHtml(d) + "</span>" +
      updateHtml(d) +
      "</span></article>";
  }

  function render() {
    if (!state) return;
    applyAppearance(state.appearance || defaultAppearance());
    var desktops = state.desktops || [];
    var online = desktops.filter(function (d) { return d.status === "online"; }).length;
    $("summary").textContent = desktops.length ? plural(desktops.length, "connection", "connections") + " · " + online + " online" : "";
    $("cards").innerHTML = desktops.map(cardHtml).join("");
    $("empty").hidden = desktops.length > 0;
    $("hint").hidden = desktops.length === 0;
    if (editing) {
      if (!findDesktop(editing.id)) closeLook(true); else renderLook();
    }
    if (!$("appearance").hidden) renderAppearance();
  }

  function findDesktop(id) {
    return (state.desktops || []).filter(function (d) { return d.id === id; })[0] || null;
  }

  /* ------------------------------------------------------------ card gestures */

  function bindCards() {
    var cards = $("cards");
    var timer = null, pressed = null, startX = 0, startY = 0, longFired = false;

    function cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      if (pressed) pressed.classList.remove("pressing");
    }

    cards.addEventListener("pointerdown", function (e) {
      if (e.target.closest("[data-update]")) return;
      var card = e.target.closest(".card");
      if (!card) return;
      pressed = card;
      longFired = false;
      startX = e.clientX;
      startY = e.clientY;
      card.classList.add("pressing");
      timer = setTimeout(function () {
        longFired = true;
        cancel();
        if (navigator.vibrate) navigator.vibrate(12);
        openLook(card.getAttribute("data-id"));
      }, LONG_PRESS_MS);
    });
    cards.addEventListener("pointermove", function (e) {
      if (timer && (Math.abs(e.clientX - startX) > 10 || Math.abs(e.clientY - startY) > 10)) cancel();
    });
    cards.addEventListener("pointerup", cancel);
    cards.addEventListener("pointercancel", cancel);
    cards.addEventListener("contextmenu", function (e) { e.preventDefault(); });
    cards.addEventListener("click", function (e) {
      var update = e.target.closest("[data-update]");
      if (update) {
        e.stopPropagation();
        if (bridge) call("updateCompanion", update.getAttribute("data-update"));
        return;
      }
      var card = e.target.closest(".card");
      if (!card || longFired) return;
      openDesktop(card.getAttribute("data-id"));
    });
    cards.addEventListener("keydown", function (e) {
      if (e.target.closest("[data-update]")) return;
      var card = e.target.closest(".card");
      if (!card) return;
      if (e.key === "Enter") openDesktop(card.getAttribute("data-id"));
      if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) openLook(card.getAttribute("data-id"));
    });
  }

  function openDesktop(id) {
    if (bridge) call("open", id);
  }

  /* ------------------------------------------------------------ customisation */

  function openLook(id) {
    var d = findDesktop(id);
    if (!d) return;
    var look = d.look || {};
    editing = {
      id: id,
      draft: {
        name: look.name || d.name || "",
        color: look.color || d.color,
        icon: look.icon || "monitor",
        initials: look.initials || "",
        rememberState: look.rememberState !== false,
        notify: !!look.notify
      }
    };
    $("look-name").placeholder = d.pairedName || "Terax desktop";
    $("look-name").value = editing.draft.name;
    $("look-initials").value = editing.draft.initials;
    $("look-scrim").hidden = false;
    renderLook();
  }

  function closeLook(discard) {
    if (editing && !discard) saveLook();
    editing = null;
    $("look-scrim").hidden = true;
  }

  function saveLook() {
    var d = findDesktop(editing.id);
    if (!d) return;
    var draft = editing.draft;
    var name = draft.name.trim();
    var look = {
      name: name && name !== d.pairedName ? name : null,
      color: draft.color,
      icon: draft.icon === "initials" && !draft.initials ? "monitor" : draft.icon,
      initials: draft.initials || null,
      rememberState: draft.rememberState,
      notify: draft.notify
    };
    call("saveLook", editing.id, JSON.stringify(look));
    if (!bridge) {
      d.look = Object.assign({}, d.look, look);
      d.name = look.name || d.pairedName;
      d.color = look.color;
      render();
    }
  }

  function renderLook() {
    var d = findDesktop(editing.id);
    if (!d) return;
    var draft = editing.draft;
    var palette = state.palette && state.palette.length ? state.palette : ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899"];
    var custom = palette.indexOf(draft.color) < 0;
    $("look-scrim").setAttribute("style", cardVars(draft.color));

    var preview = Object.assign({}, d, {
      name: draft.name.trim() || d.pairedName,
      color: draft.color,
      look: { icon: draft.icon, initials: draft.initials }
    });
    $("look-preview").innerHTML = cardHtml(preview);

    $("look-colors").innerHTML = palette.map(function (c) {
      return '<button type="button" class="swatch" role="radio" aria-checked="' + (c === draft.color) + '" aria-label="Colour ' + c +
        '" data-color="' + c + '" style="background:' + c + '"></button>';
    }).join("") + '<button type="button" class="swatch custom" role="radio" aria-checked="' + custom +
      '" aria-label="Custom colour" data-color="custom"' + (custom ? ' style="background:' + esc(draft.color) + '"' : "") + "></button>";

    var icons = ["monitor", "laptop", "server", "linux", "windows", "android", "chip"];
    $("look-icons").innerHTML = icons.map(function (name) {
      return '<button type="button" class="icon-choice" role="radio" aria-checked="' + (draft.icon === name) + '" aria-label="' +
        ICON_LABELS[name] + '" data-icon-choice="' + name + '">' + icon(name, 22) + "</button>";
    }).join("") + '<button type="button" class="icon-choice' + (draft.icon === "initials" ? "" : " custom") + '" role="radio" aria-checked="' +
      (draft.icon === "initials") + '" aria-label="Custom: initials" data-icon-choice="initials">' +
      (draft.icon === "initials" && draft.initials ? '<b style="font-size:1rem">' + esc(draft.initials) + "</b>" : icon("text", 16)) + "Initials</button>";
    $("look-initials-field").hidden = draft.icon !== "initials";

    document.querySelectorAll("#look [data-toggle]").forEach(function (row) {
      row.setAttribute("aria-checked", String(!!draft[row.getAttribute("data-toggle")]));
    });

    var ids = (state.desktops || []).map(function (x) { return x.id; });
    var at = ids.indexOf(editing.id);
    document.querySelector('[data-action="move-up"]').disabled = at <= 0;
    document.querySelector('[data-action="move-down"]').disabled = at < 0 || at >= ids.length - 1;
  }

  function moveEditing(delta) {
    var desktops = state.desktops || [];
    var ids = desktops.map(function (x) { return x.id; });
    var at = ids.indexOf(editing.id);
    var to = at + delta;
    if (at < 0 || to < 0 || to >= ids.length) return;
    ids.splice(to, 0, ids.splice(at, 1)[0]);
    state.desktops = ids.map(function (id) { return findDesktop(id); });
    call("saveOrder", JSON.stringify(ids));
    render();
  }

  function bindLook() {
    $("look-name").addEventListener("input", function (e) {
      editing.draft.name = e.target.value;
      renderLook();
    });
    $("look-initials").addEventListener("input", function (e) {
      var clean = e.target.value.replace(/[^\p{L}\p{N}]/gu, "").slice(0, 3).toUpperCase();
      if (clean !== e.target.value) e.target.value = clean;
      editing.draft.initials = clean;
      renderLook();
    });
    $("look-colors").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-color]");
      if (!btn) return;
      var color = btn.getAttribute("data-color");
      if (color === "custom") {
        var picker = $("look-custom-color");
        picker.value = /^#[0-9a-f]{6}$/i.test(editing.draft.color) ? editing.draft.color : "#3b82f6";
        picker.click();
        return;
      }
      editing.draft.color = color;
      renderLook();
    });
    $("look-custom-color").addEventListener("input", function (e) {
      if (!editing) return;
      editing.draft.color = e.target.value.toLowerCase();
      renderLook();
    });
    $("look-icons").addEventListener("click", function (e) {
      var btn = e.target.closest("[data-icon-choice]");
      if (!btn) return;
      editing.draft.icon = btn.getAttribute("data-icon-choice");
      renderLook();
      if (editing.draft.icon === "initials") $("look-initials").focus();
    });
    document.querySelectorAll("#look [data-toggle]").forEach(function (row) {
      function flip() {
        var key = row.getAttribute("data-toggle");
        editing.draft[key] = !editing.draft[key];
        renderLook();
      }
      row.addEventListener("click", flip);
      row.addEventListener("keydown", function (e) { if (e.key === " " || e.key === "Enter") { e.preventDefault(); flip(); } });
    });
    $("look-scrim").addEventListener("click", function (e) {
      if (e.target === $("look-scrim")) closeLook();
    });
  }

  /* --------------------------------------------------------------- appearance */

  function appearance() {
    return state.appearance || defaultAppearance();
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
    document.querySelector('#appearance [data-toggle="followDesktop"]').setAttribute("aria-checked", String(!!a.followDesktop));

    var ids = state.themes && state.themes.length ? state.themes : Object.keys(THEMES);
    $("theme-label").textContent = (a.followDesktop ? "Theme here and for desktops that do not send theirs · " : "Fixed theme · ") + themeName(a.theme);
    $("themes").innerHTML = ids.filter(function (id) { return THEMES[id]; }).map(function (id) {
      var p = THEMES[id];
      return '<button type="button" class="theme" aria-label="' + esc(themeName(id)) + '" aria-pressed="' + (id === a.theme) +
        '" data-theme="' + esc(id) + '" style="background:' + p[0] + ";border-color:" + p[4] + '40">' +
        '<span class="dots"><i style="background:' + p[5] + '"></i><i style="background:' + p[6] + '"></i><i style="background:' + p[7] + '"></i></span>' +
        '<span class="name" style="color:' + p[3] + '">' + esc(themeName(id)) + "</span></button>";
    }).join("");

    var themeAccent = (THEMES[resolveTheme(a)] || THEMES["tokyo-night"])[5];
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
    var follow = document.querySelector('#appearance [data-toggle="followDesktop"]');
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
      var a = appearance();
      var patch = { theme: id };
      if (light !== isLight(a)) patch.mode = light ? "light" : "dark";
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

  /* -------------------------------------------------------------------- wiring */

  function bindActions() {
    document.body.addEventListener("click", function (e) {
      var target = e.target.closest("[data-action]");
      if (!target) return;
      var action = target.getAttribute("data-action");
      if (action === "scan") { $("pair-scrim").hidden = true; call("scan"); }
      else if (action === "paste") { $("pair-scrim").hidden = true; call("paste"); }
      else if (action === "close-sheet") { if (!$("look-scrim").hidden) closeLook(); $("pair-scrim").hidden = true; }
      else if (action === "close-appearance") { $("appearance").hidden = true; }
      else if (action === "move-up") moveEditing(-1);
      else if (action === "move-down") moveEditing(1);
      else if (action === "remove" && editing) {
        var id = editing.id;
        closeLook();
        call("remove", id);
      }
    });
    $("open-pair").addEventListener("click", function () { $("pair-scrim").hidden = false; });
    $("pair-scrim").addEventListener("click", function (e) { if (e.target === $("pair-scrim")) $("pair-scrim").hidden = true; });
    $("open-appearance").addEventListener("click", function () {
      $("appearance").hidden = false;
      renderAppearance();
    });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { state = readState(); render(); }
    });
  }

  function fillIcons() {
    document.querySelectorAll("[data-icon]").forEach(function (el) {
      el.innerHTML = icon(el.getAttribute("data-icon"), el.classList.contains("icon-btn") ? 20 : 16) + el.innerHTML;
    });
  }

  /* ----------------------------------------------------- sample data (browser) */

  function sampleState() {
    var now = Date.now();
    function stats(w, wa, er, id, terms, tabs, version, ms) {
      var total = w + wa + er + id, start = 0, ring = [];
      [["working", w], ["waiting", wa], ["error", er], ["idle", id]].forEach(function (p) {
        if (!p[1]) return;
        ring.push({ state: p[0], count: p[1], start: start, sweep: p[1] / total });
        start += p[1] / total;
      });
      return { working: w, waiting: wa, error: er, idle: id, tasks: total, terminals: terms, tabs: tabs, version: version, latencyMs: ms, updatedAtMs: now, ring: ring };
    }
    return {
      desktops: [
        { id: "a", name: "Mac Studio", pairedName: "Mac Studio", color: "#3b82f6", status: "online", lastSeenMs: now, look: { icon: "monitor" }, stats: stats(3, 1, 1, 1, 11, 6, "0.9.0-dev.32", 18) },
        { id: "b", name: "MacBook M2", pairedName: "MacBook M2", color: "#f97316", status: "online", lastSeenMs: now, look: { icon: "laptop" }, stats: stats(2, 2, 0, 0, 7, 4, "0.9.0-dev.32", 64), update: { side: "desktop", required: false, version: "0.9.0-dev.32" } },
        { id: "c", name: "Homelab", pairedName: "Homelab", color: "#14b8a6", status: "offline", lastSeenMs: now - 3600e3, look: { icon: "initials", initials: "HL" }, stats: stats(2, 0, 0, 1, 5, 3, "0.9.0-dev.31", 40) },
        { id: "d", name: "Tablet Android", pairedName: "Tablet Android", color: "#ec4899", status: "connecting", lastSeenMs: now - 86400e3, look: { icon: "android" }, stats: null }
      ],
      appearance: defaultAppearance(),
      palette: ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899"],
      themes: Object.keys(THEMES),
      uiFonts: ["Inter", "IBM Plex Sans", "Space Grotesk", "DM Sans", "Manrope", "Source Sans 3"],
      monoFonts: ["JetBrains Mono", "IBM Plex Mono", "Fira Code", "Source Code Pro", "Roboto Mono", "Ubuntu Mono"]
    };
  }

  fillIcons();
  bindCards();
  bindLook();
  bindAppearance();
  bindActions();
  state = readState();
  render();
})();
