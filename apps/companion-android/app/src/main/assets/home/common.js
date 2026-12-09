/*
 * What the connections and settings pages share: icons, escaping and the app's appearance
 * (theme resolution and the CSS variables it sets). Exposed as window.TeraxUi.
 */
(function () {
  "use strict";

  var THEMES = window.TERAX_THEMES || {};
  var THEME_NAMES = window.TERAX_THEME_NAMES || {};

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
    text: '<path d="M5 6h14M12 6v13M8 19h8"/>',
    download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
    speaker: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>'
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

  function defaultAppearance() {
    return { mode: "system", followDesktop: true, theme: "tokyo-night", accent: null,
      uiFont: "Inter", monoFont: "JetBrains Mono", textScale: 1, systemDark: true };
  }

  function isLight(a) {
    return a.mode === "light" || (a.mode === "system" && !a.systemDark);
  }

  /** The theme a page draws with: the fixed theme, switched to its light or dark variant. */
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

  function timeLabel(ms) {
    if (!ms) return "";
    var d = new Date(ms), now = new Date();
    var hm = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    var yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    if (d.toDateString() === now.toDateString()) return "today " + hm;
    if (d.toDateString() === yesterday.toDateString()) return "yesterday " + hm;
    return d.toLocaleDateString([], { day: "numeric", month: "short" }) + " " + hm;
  }

  function fillIcons() {
    document.querySelectorAll("[data-icon]").forEach(function (el) {
      el.innerHTML = icon(el.getAttribute("data-icon"), el.classList.contains("icon-btn") ? 20 : 16) + el.innerHTML;
    });
  }

  window.TeraxUi = {
    THEMES: THEMES,
    ICONS: ICONS,
    icon: icon,
    esc: esc,
    defaultAppearance: defaultAppearance,
    isLight: isLight,
    resolveTheme: resolveTheme,
    themeName: themeName,
    applyAppearance: applyAppearance,
    timeLabel: timeLabel,
    fillIcons: fillIcons
  };
})();
