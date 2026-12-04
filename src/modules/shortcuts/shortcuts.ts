import { IS_MAC, MOD_PROP } from "@/lib/platform";

/**
 * Single source of truth for keyboard shortcuts.
 */

export type ShortcutId =
  | "commandPalette.open"
  | "commandPalette.content"
  | "terminal.clearActive"
  | "tab.new"
  | "tab.newBlock"
  | "tab.newPrivate"
  | "tab.newPreview"
  | "tab.newEditor"
  | "tab.close"
  | "tab.next"
  | "tab.prev"
  | "tab.selectByIndex"
  | "space.next"
  | "space.prev"
  | "space.overview"
  | "pane.splitRight"
  | "pane.splitDown"
  | "pane.focusNext"
  | "pane.focusPrev"
  | "pane.source"
  | "terminal.clear"
  | "terminal.toggleInput"
  | "blocks.prev"
  | "blocks.next"
  | "search.focus"
  | "explorer.search"
  | "explorer.focus"
  | "view.zoomIn"
  | "view.zoomOut"
  | "view.zoomReset"
  | "view.zenMode"
  | "ai.toggle"
  | "ai.toggleMini"
  | "ai.askSelection"
  | "notes.addSelection"
  | "tts.readSelection"
  | "speech.stop"
  | "reader.togglePlayback"
  | "reader.previous"
  | "reader.next"
  | "reader.faster"
  | "reader.slower"
  | "reader.readHere"
  | "reader.togglePanel"
  | "settings.open"
  | "sidebar.toggle"
  | "editor.undo"
  | "editor.redo";

export type ShortcutGroup =
  | "General"
  | "Tabs"
  | "Spaces"
  | "Panes"
  | "Terminal"
  | "Search"
  | "AI"
  | "Notes"
  | "Voice"
  | "View"
  | "Editor";

export type KeyBinding = {
  key: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  meta?: boolean;
};

export type Shortcut = {
  id: ShortcutId;
  label: string;
  group: ShortcutGroup;
  defaultBindings: KeyBinding[];
  allowRepeat?: boolean;
};

export const SHORTCUTS: Shortcut[] = [
  {
    id: "commandPalette.open",
    label: "Open command palette",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "p" }],
  },
  {
    id: "commandPalette.content",
    label: "Find in files",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "p" }],
  },
  {
    id: "settings.open",
    label: "Open settings",
    group: "General",
    defaultBindings: [{ [MOD_PROP]: true, key: "," }],
  },
  {
    id: "terminal.clearActive",
    label: "Clear active terminal",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: ";" }],
  },
  {
    id: "tab.new",
    label: "New tab",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "t" }],
  },
  {
    id: "tab.newBlock",
    label: "New Blocks terminal",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "t" }],
  },
  {
    id: "tab.newPrivate",
    label: "New private terminal",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "r" }],
  },
  {
    id: "tab.newPreview",
    label: "New web preview",
    group: "Tabs",
    // Cmd/Ctrl+P now opens the command palette, so web preview moves here.
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "o" }],
  },
  {
    id: "tab.newEditor",
    label: "New editor tab",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "e" }],
  },
  {
    id: "tab.close",
    label: "Close tab or pane",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "w" }],
  },
  {
    id: "pane.splitRight",
    label: "Split pane right",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "d" }],
  },
  {
    id: "pane.splitDown",
    label: "Split pane down",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "d" }],
  },
  {
    id: "pane.focusNext",
    label: "Focus next pane",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "]" }],
  },
  {
    id: "pane.focusPrev",
    label: "Focus previous pane",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "[" }],
  },
  {
    id: "pane.source",
    label: "Toggle source panel",
    group: "Panes",
    defaultBindings: [{ [MOD_PROP]: true, key: "g" }],
  },
  {
    id: "terminal.clear",
    label: "Clear terminal",
    group: "Terminal",
    // macOS Terminal's ⌘K (clear scrollback, keep the prompt). Default only on
    // macOS — on other platforms Ctrl+K is readline's kill-line, so we leave it
    // unbound and let users assign their own in settings.
    defaultBindings: IS_MAC ? [{ meta: true, key: "k" }] : [],
  },
  {
    id: "terminal.toggleInput",
    label: "Toggle Shell / AI input",
    group: "Terminal",
    defaultBindings: [{ [MOD_PROP]: true, key: "u" }],
  },
  {
    id: "blocks.prev",
    label: "Previous command block",
    group: "Terminal",
    defaultBindings: [{ [MOD_PROP]: true, key: "ArrowUp" }],
    allowRepeat: true,
  },
  {
    id: "blocks.next",
    label: "Next command block",
    group: "Terminal",
    defaultBindings: [{ [MOD_PROP]: true, key: "ArrowDown" }],
    allowRepeat: true,
  },
  {
    id: "tab.next",
    label: "Next tab",
    group: "Tabs",
    defaultBindings: [{ ctrl: true, key: "Tab" }],
  },
  {
    id: "tab.prev",
    label: "Previous tab",
    group: "Tabs",
    defaultBindings: [{ ctrl: true, shift: true, key: "Tab" }],
  },
  {
    id: "tab.selectByIndex",
    label: "Jump to tab 1–9",
    group: "Tabs",
    defaultBindings: [{ [MOD_PROP]: true, key: "1" }],
  },
  {
    id: "space.next",
    label: "Next space",
    group: "Spaces",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "]" }],
  },
  {
    id: "space.prev",
    label: "Previous space",
    group: "Spaces",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "[" }],
  },
  {
    id: "space.overview",
    label: "Open spaces",
    group: "Spaces",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "s" }],
  },
  {
    id: "explorer.search",
    label: "Search files",
    group: "Search",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "f" }],
  },
  {
    id: "search.focus",
    label: "Find in terminal",
    group: "Search",
    defaultBindings: [{ [MOD_PROP]: true, key: "f" }],
  },
  {
    id: "ai.toggle",
    label: "Toggle AI agent",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, key: "i" }],
  },
  {
    id: "ai.toggleMini",
    label: "Toggle AI chat window",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "i" }],
  },
  {
    id: "ai.askSelection",
    label: "Ask AI about selection",
    group: "AI",
    defaultBindings: [{ [MOD_PROP]: true, key: "j" }],
  },
  {
    id: "notes.addSelection",
    label: "Add selection to notes",
    group: "Notes",
    defaultBindings: [{ [MOD_PROP]: true, key: "l" }],
  },
  {
    id: "tts.readSelection",
    label: "Speak selection",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "r" }],
  },
  {
    id: "speech.stop",
    label: "Stop (speech or the Reader)",
    group: "Voice",
    // Both encodings of the same chord: `e.key` is the shifted character on a
    // US layout and the unshifted one on layouts where Shift+. stays a period.
    defaultBindings: [
      { [MOD_PROP]: true, shift: true, key: "." },
      { [MOD_PROP]: true, shift: true, key: ">" },
    ],
  },
  // Reader: Mod+Option chords, free in the terminal, the editor and the
  // shells' own keymaps, and usable from any tab while a reading is open.
  {
    id: "reader.togglePlayback",
    label: "Reader: play or pause",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "p" }],
  },
  {
    id: "reader.previous",
    label: "Reader: previous sentence",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowLeft" }],
    allowRepeat: true,
  },
  {
    id: "reader.next",
    label: "Reader: next sentence",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "ArrowRight" }],
    allowRepeat: true,
  },
  {
    id: "reader.faster",
    label: "Reader: faster",
    group: "Voice",
    defaultBindings: [
      { [MOD_PROP]: true, alt: true, key: "=" },
      { [MOD_PROP]: true, alt: true, shift: true, key: "=" },
    ],
  },
  {
    id: "reader.slower",
    label: "Reader: slower",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "-" }],
  },
  {
    id: "reader.readHere",
    label: "Read here",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "r" }],
  },
  {
    id: "reader.togglePanel",
    label: "Reader: show or hide the panel",
    group: "Voice",
    defaultBindings: [{ [MOD_PROP]: true, alt: true, key: "b" }],
  },
  {
    id: "sidebar.toggle",
    label: "Toggle file explorer",
    group: "View",
    // Plain Mod+B toggles the sidebar everywhere EXCEPT a focused terminal,
    // where it's handed to the shell / Claude Code (its "run in background"
    // key). Mod+Shift+B always toggles, including from inside a terminal.
    defaultBindings: [
      { [MOD_PROP]: true, key: "b" },
      { [MOD_PROP]: true, shift: true, key: "b" },
    ],
  },
  {
    id: "explorer.focus",
    label: "Toggle file explorer focus",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "e" }],
  },
  // Text size: the terminal's font when a terminal (or a remote Terax) is in
  // front, the whole UI's zoom elsewhere. One symmetric trio, Mod + "+" / "-"
  // / "0", matched whatever Shift and the layout do (see TEXT_SIZE_KEYS).
  {
    id: "view.zoomIn",
    label: "Bigger text",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, key: "+" }],
    allowRepeat: true,
  },
  {
    id: "view.zoomOut",
    label: "Smaller text",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, key: "-" }],
    allowRepeat: true,
  },
  {
    id: "view.zoomReset",
    label: "Reset text size",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, key: "0" }],
  },
  {
    id: "view.zenMode",
    label: "Toggle zen mode",
    group: "View",
    defaultBindings: [{ [MOD_PROP]: true, shift: true, key: "'" }],
  },
  // Editor entries are display-only: CodeMirror's historyKeymap binds these
  // keys natively. We register them here so the shortcuts dialog can surface
  // them — they don't have App-level handlers, so `useGlobalShortcuts` falls
  // through without `preventDefault`, leaving CodeMirror to handle the event.
  // Also excluded from the customization UI in ShortcutsSection.
  {
    id: "editor.undo",
    label: "Undo",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "z" }],
  },
  {
    id: "editor.redo",
    label: "Redo",
    group: "Editor",
    defaultBindings: [{ [MOD_PROP]: true, key: "y" }],
  },
];

/**
 * Ids renamed since a user could have customized them. `tts.stop` became
 * `speech.stop` when it started stopping the Reader too, and the bridge
 * command of the same old name kept meaning "stop the engine".
 */
const RENAMED_SHORTCUT_IDS: Record<string, ShortcutId> = {
  "tts.stop": "speech.stop",
};

/**
 * Carries customized bindings stored under a renamed id over to the new id.
 * A binding already stored under the new id wins; unknown ids pass through
 * untouched, so nothing a user set is dropped.
 */
export function migrateShortcutOverrides<T>(
  stored: Record<string, T> | null | undefined,
): Record<string, T> | null | undefined {
  if (!stored) return stored;
  let changed = false;
  const out: Record<string, T> = { ...stored };
  for (const [oldId, newId] of Object.entries(RENAMED_SHORTCUT_IDS)) {
    if (!(oldId in out)) continue;
    if (!(newId in out)) out[newId] = out[oldId];
    delete out[oldId];
    changed = true;
  }
  return changed ? out : stored;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  "General",
  "Tabs",
  "Spaces",
  "Panes",
  "Terminal",
  "View",
  "Search",
  "AI",
  "Notes",
  "Voice",
  "Editor",
];

/**
 * Matching logic: checks if a KeyboardEvent matches a KeyBinding.
 */
const CODE_TO_KEY: Record<string, string> = {
  Backslash: "\\",
  Slash: "/",
  BracketLeft: "[",
  BracketRight: "]",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Space: " ",
};

// Option and Shift combinations rewrite e.key (macOS Option gives "«", "…",
// dead keys; Shift turns "." into ">"); the physical key survives in e.code.
function keyFromCode(code: string): string | null {
  if (code.startsWith("Key")) return code.slice(3).toLowerCase();
  if (code.startsWith("Digit")) return code.slice(5);
  return CODE_TO_KEY[code] ?? null;
}

/** Which of the text-size keys a binding names; older bindings used "=" and "_". */
const TEXT_SIZE_FAMILY: Readonly<Record<string, "+" | "-" | "0">> = {
  "+": "+",
  "=": "+",
  "-": "-",
  _: "-",
  "0": "0",
};

/**
 * Which text-size key an event is. "+" sits under Shift on US layouts (the
 * "=" key) and on a key of its own elsewhere (ES, DE), so these go by the
 * character or the physical key, keypad included, and ignore Shift.
 */
export function textSizeKey(
  e: Pick<KeyboardEvent, "key" | "code">,
): "+" | "-" | "0" | null {
  if (
    e.key === "+" ||
    (e.code === "Equal" && e.key === "=") ||
    e.code === "NumpadAdd"
  )
    return "+";
  if (
    e.key === "-" ||
    (e.code === "Minus" && e.key === "_") ||
    e.code === "NumpadSubtract"
  )
    return "-";
  if (e.key === "0" || e.code === "Numpad0") return "0";
  return null;
}

function matchTextSize(e: KeyboardEvent, binding: KeyBinding): boolean | null {
  const family = TEXT_SIZE_FAMILY[binding.key];
  if (!family) return null;
  return (
    textSizeKey(e) === family &&
    !!e.ctrlKey === !!binding.ctrl &&
    !!e.altKey === !!binding.alt &&
    !!e.metaKey === !!binding.meta
  );
}

export function matchBinding(
  e: KeyboardEvent,
  binding: KeyBinding,
  id?: ShortcutId,
): boolean {
  if (
    id === "view.zoomIn" ||
    id === "view.zoomOut" ||
    id === "view.zoomReset"
  ) {
    const sized = matchTextSize(e, binding);
    if (sized !== null) return sized;
  }
  const eventKey = e.key.toLowerCase();
  const bindingKey = binding.key.toLowerCase();

  // Special case for Jump to Tab 1-9
  if (id === "tab.selectByIndex") {
    if (!/^[1-9]$/.test(e.key)) return false;
  } else if (eventKey !== bindingKey) {
    if (!binding.alt && !binding.shift) return false;
    if (keyFromCode(e.code) !== bindingKey) return false;
  }

  return (
    !!e.ctrlKey === !!binding.ctrl &&
    !!e.shiftKey === !!binding.shift &&
    !!e.altKey === !!binding.alt &&
    !!e.metaKey === !!binding.meta
  );
}

/**
 * Display helpers
 */
export function getBindingTokens(binding?: KeyBinding): string[] {
  if (!binding) return [];
  const tokens: string[] = [];
  if (IS_MAC) {
    if (binding.ctrl) tokens.push("⌃");
    if (binding.alt) tokens.push("⌥");
    if (binding.shift) tokens.push("⇧");
    if (binding.meta) tokens.push("⌘");
  } else {
    if (binding.ctrl) tokens.push("Ctrl");
    if (binding.alt) tokens.push("Alt");
    if (binding.shift) tokens.push("Shift");
    if (binding.meta) tokens.push("Win");
  }

  let keyLabel = binding.key;
  if (keyLabel === " ") keyLabel = "Space";
  else if (keyLabel === "ArrowUp") keyLabel = "↑";
  else if (keyLabel === "ArrowDown") keyLabel = "↓";
  else if (keyLabel === "ArrowLeft") keyLabel = "←";
  else if (keyLabel === "ArrowRight") keyLabel = "→";
  else if (keyLabel.length === 1) keyLabel = keyLabel.toUpperCase();

  tokens.push(keyLabel);
  return tokens;
}
