/*
 * Connections screen of the Terax companion. Data and actions come from the Android shell
 * through window.TeraxHome; state updates arrive through window.teraxHomeEvent. Without the
 * shell (a desktop browser) it renders sample data so the page can be worked on directly.
 */
(function () {
  "use strict";

  var bridge = window.TeraxHome || null;
  var ui = window.TeraxUi;
  var ICONS = ui.ICONS;
  var icon = ui.icon;
  var esc = ui.esc;
  var ICON_LABELS = {
    monitor: "Desktop", laptop: "Laptop", server: "Server", linux: "Linux",
    windows: "Windows", android: "Android", chip: "Board"
  };
  var LONG_PRESS_MS = 480;

  function $(id) { return document.getElementById(id); }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /* ------------------------------------------------------------------ state */

  var state = null;
  var editing = null;

  var defaultAppearance = ui.defaultAppearance;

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
    return false;
  };

  var applyAppearance = ui.applyAppearance;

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

  var timeLabel = ui.timeLabel;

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

  /* -------------------------------------------------------------------- wiring */

  function bindActions() {
    document.body.addEventListener("click", function (e) {
      var target = e.target.closest("[data-action]");
      if (!target) return;
      var action = target.getAttribute("data-action");
      if (action === "scan") { $("pair-scrim").hidden = true; call("scan"); }
      else if (action === "paste") { $("pair-scrim").hidden = true; call("paste"); }
      else if (action === "close-sheet") { if (!$("look-scrim").hidden) closeLook(); $("pair-scrim").hidden = true; }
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
    $("open-settings").addEventListener("click", function () { call("openSettings"); });
    document.addEventListener("visibilitychange", function () {
      if (!document.hidden) { state = readState(); render(); }
    });
  }

  var fillIcons = ui.fillIcons;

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
      palette: ["#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899"]
    };
  }

  fillIcons();
  bindCards();
  bindLook();
  bindActions();
  state = readState();
  render();
})();
