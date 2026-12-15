import {
  type KeyBinding,
  SHORTCUTS,
  type ShortcutId,
} from "@/modules/shortcuts/shortcuts";
import type { CommandId } from "./registry";

/**
 * How an agent reaches each command palette entry and keyboard shortcut
 * action. `palette.run` runs only the entries marked `run`; the others name
 * the registry command to call instead (because it needs arguments or asks
 * the user first) or say why they stay out of reach. A palette entry that is
 * in none of these tables fails `paletteAccess.test.ts`, and the shortcut
 * table does not compile until a new shortcut is classified.
 */

/** What an entry acts on, so a caller knows what to put in front first. */
export type PaletteTarget =
  | "none"
  | "activeTab"
  | "activeTerminal"
  | "selection"
  | "reading";

export type PaletteAccess =
  | { run: PaletteTarget }
  | { command: CommandId; reason: string }
  | { excluded: string };

const run = (target: PaletteTarget = "none"): PaletteAccess => ({
  run: target,
});

/** Static palette entries (`command-palette/commands.ts`), by id. */
export const PALETTE_ENTRY_ACCESS: Readonly<Record<string, PaletteAccess>> = {
  "settings.open": run(),
  "theme.pick": {
    command: "theme.set",
    reason:
      "The palette opens a theme picker; pick the theme by id from theme.list.",
  },
  "shortcuts.open": run(),
  "spaces.overview": run(),
  "spaces.new": {
    command: "space.create",
    reason:
      "Creating a space opens a terminal in a directory, which asks first.",
  },
  "tab.new": run(),
  "tab.newBlock": run(),
  "tab.newPrivate": run(),
  "tab.newEditor": run(),
  "tab.newPreview": run(),
  "tab.newGraph": run(),
  "tab.newSketch": run(),
  "tab.close": {
    command: "tab.close",
    reason:
      "Closing a tab can end the processes running in it, which asks first.",
  },
  "pane.splitRight": run("activeTerminal"),
  "pane.splitDown": run("activeTerminal"),
  "pane.redraw": run(),
  "git.graph": run(),
  "git.source": run(),
  "search.content": {
    command: "search.content",
    reason:
      "The palette switches to a search box; pass the query and root instead.",
  },
  "history.open": {
    excluded:
      "Searches the user's shell history and types the pick at a prompt; shell history is private, and agents type through terminal.send, which asks first.",
  },
  "search.focus": run("activeTab"),
  "explorer.search": run(),
  "sidebar.toggle": run(),
  "notes.toggle": run(),
  "tasks.toggle": run(),
  "tasks.new": run(),
  "ai.toggle": run(),
  "ai.askSelection": run("selection"),
  "tts.speechBubble": {
    command: "tts.speak",
    reason: "Speech Bubble is a desktop text entry window. Agents can pass their own text to tts.speak.",
  },
  "tts.readSelection": run("selection"),
  "tts.readSelection.es": run("selection"),
  "tts.readSelection.en": run("selection"),
  "reader.readHere": run("activeTab"),
  "reader.readInNewTab": run("activeTab"),
  "reader.togglePanel": run("activeTab"),
  "reader.togglePlayback": run("reading"),
  "reader.resume": run(),
  "speech.stop": run(),
  "terminalLab.open": run(),
  "tts.settings": run(),
};

/** Palette entries generated per item, by id prefix. */
export const PALETTE_PREFIX_ACCESS: Readonly<Record<string, PaletteAccess>> = {
  "spaces.switch.": run(),
};

/** Every keyboard shortcut action, by shortcut id. */
export const SHORTCUT_ACCESS: Readonly<Record<ShortcutId, PaletteAccess>> = {
  "commandPalette.open": run(),
  "commandPalette.content": run(),
  "terminal.clearActive": {
    excluded:
      "Types Ctrl+L into the terminal that has keyboard focus; agents type through terminal.send, which asks first.",
  },
  "tab.new": run(),
  "tab.newBlock": run(),
  "tab.newPrivate": run(),
  "tab.newPreview": run(),
  "tab.newEditor": run(),
  "tab.close": {
    command: "tab.close",
    reason:
      "Closing a tab can end the processes running in it, which asks first.",
  },
  "tab.next": run(),
  "tab.prev": run(),
  "tab.selectByIndex": {
    command: "tab.focus",
    reason:
      "The shortcut reads the digit pressed; focus the tab by id instead.",
  },
  "space.next": run(),
  "space.prev": run(),
  "space.overview": run(),
  "pane.splitRight": run("activeTerminal"),
  "pane.splitDown": run("activeTerminal"),
  "pane.focusNext": run("activeTerminal"),
  "pane.focusPrev": run("activeTerminal"),
  "pane.source": run(),
  "terminal.clear": {
    excluded:
      "Erases the scrollback of the terminal that has keyboard focus, which cannot be undone.",
  },
  "terminal.toggleInput": run("activeTerminal"),
  "blocks.prev": run("activeTerminal"),
  "blocks.next": run("activeTerminal"),
  "search.focus": run("activeTab"),
  "explorer.search": run(),
  "explorer.focus": run(),
  "view.zoomIn": run(),
  "view.zoomOut": run(),
  "view.zoomReset": run(),
  "view.zenMode": run(),
  "ai.toggle": run(),
  "ai.toggleMini": run(),
  "ai.askSelection": run("selection"),
  "notes.addSelection": run("selection"),
  "tts.readSelection": run("selection"),
  "speech.stop": run(),
  "reader.togglePlayback": run("reading"),
  "reader.previous": run("reading"),
  "reader.next": run("reading"),
  "reader.faster": run("reading"),
  "reader.slower": run("reading"),
  "reader.readHere": run("activeTab"),
  "reader.togglePanel": run("activeTab"),
  "settings.open": run(),
  "sidebar.toggle": run(),
  "editor.undo": run("activeTab"),
  "editor.redo": run("activeTab"),
};

const SHORTCUT_IDS = new Set<string>(SHORTCUTS.map((s) => s.id));

function isShortcutId(id: string): id is ShortcutId {
  return SHORTCUT_IDS.has(id);
}

/** How an agent reaches an entry, or null when no table knows it. */
export function resolvePaletteAccess(id: string): PaletteAccess | null {
  const entry = PALETTE_ENTRY_ACCESS[id];
  if (entry) return entry;
  for (const [prefix, access] of Object.entries(PALETTE_PREFIX_ACCESS))
    if (id.startsWith(prefix) && id.length > prefix.length) return access;
  return isShortcutId(id) ? SHORTCUT_ACCESS[id] : null;
}

/** The part of a palette item an agent listing needs. */
export type PaletteItemView = {
  id: string;
  title: string;
  group: string;
  shortcutId?: ShortcutId;
  disabledReason?: string;
};

/** What is on screen now, for deciding whether an entry can act. */
export type PaletteState = {
  activeKind: string | null;
  activePrivate: boolean;
  hasSelection: boolean;
  hasReading: boolean;
};

export const PRIVATE_SELECTION_REASON =
  "A private terminal is in front; its selection is not available to agents";

/** Why an entry's target is missing right now, or undefined when it is there. */
export function unmetTarget(
  target: PaletteTarget,
  state: PaletteState,
): string | undefined {
  switch (target) {
    case "none":
      return undefined;
    case "activeTab":
      return state.activeKind ? undefined : "No tab in front";
    case "activeTerminal":
      return state.activeKind === "terminal"
        ? undefined
        : "No terminal tab in front";
    case "selection":
      if (state.activePrivate) return PRIVATE_SELECTION_REASON;
      return state.hasSelection ? undefined : "No selection";
    case "reading":
      return state.hasReading ? undefined : "No reading is loaded";
  }
}

export type PaletteListEntry = {
  id: string;
  title: string;
  group: string;
  source: "palette" | "shortcut";
  shortcut?: string;
  enabled: boolean;
  reason?: string;
  target?: PaletteTarget;
  access: "run" | "command" | "excluded";
  command?: CommandId;
};

/** Hard cap so a workspace with very many spaces still answers in one frame. */
export const PALETTE_LIST_MAX = 300;

const SHORTCUT_BY_ID = new Map(SHORTCUTS.map((s) => [s.id, s]));

/** A key binding as words an agent can repeat to the user: Cmd+Shift+T. */
export function describeBinding(binding: KeyBinding, mac: boolean): string {
  const parts: string[] = [];
  if (binding.ctrl) parts.push("Ctrl");
  if (binding.alt) parts.push(mac ? "Option" : "Alt");
  if (binding.shift) parts.push("Shift");
  if (binding.meta) parts.push(mac ? "Cmd" : "Win");
  const key = binding.key;
  parts.push(
    key === " " ? "Space" : key.length === 1 ? key.toUpperCase() : key,
  );
  return parts.join("+");
}

export type BindingLookup = (id: ShortcutId) => KeyBinding[] | undefined;

function shortcutText(
  id: ShortcutId | undefined,
  bindings: BindingLookup,
  mac: boolean,
): string | undefined {
  if (!id) return undefined;
  const list = bindings(id) ?? SHORTCUT_BY_ID.get(id)?.defaultBindings ?? [];
  if (id === "tab.selectByIndex") return mac ? "Cmd+1..9" : "Ctrl+1..9";
  return list.length
    ? list.map((b) => describeBinding(b, mac)).join(" or ")
    : undefined;
}

function accessFields(
  access: PaletteAccess | null,
  state: PaletteState,
  disabledReason: string | undefined,
): Pick<
  PaletteListEntry,
  "enabled" | "reason" | "target" | "access" | "command"
> {
  if (!access)
    return {
      enabled: false,
      reason: "Not classified for agents",
      access: "excluded",
    };
  if ("excluded" in access)
    return { enabled: false, reason: access.excluded, access: "excluded" };
  if ("command" in access)
    return {
      enabled: false,
      reason: access.reason,
      access: "command",
      command: access.command,
    };
  const reason = disabledReason ?? unmetTarget(access.run, state);
  return {
    enabled: !reason,
    ...(reason ? { reason } : {}),
    target: access.run,
    access: "run",
  };
}

/**
 * The live palette entries, then the shortcut actions no palette entry
 * covers, each with how an agent runs it and whether it can act right now.
 */
export function listPaletteEntries(
  items: readonly PaletteItemView[],
  state: PaletteState,
  bindings: BindingLookup,
  mac: boolean,
): PaletteListEntry[] {
  const covered = new Set<string>();
  const out: PaletteListEntry[] = [];
  for (const item of items) {
    covered.add(item.id);
    if (item.shortcutId) covered.add(item.shortcutId);
    const shortcut = shortcutText(item.shortcutId, bindings, mac);
    out.push({
      id: item.id,
      title: item.title,
      group: item.group,
      source: "palette",
      ...(shortcut ? { shortcut } : {}),
      ...accessFields(
        resolvePaletteAccess(item.id),
        state,
        item.disabledReason,
      ),
    });
  }
  for (const shortcut of SHORTCUTS) {
    if (covered.has(shortcut.id)) continue;
    const text = shortcutText(shortcut.id, bindings, mac);
    out.push({
      id: shortcut.id,
      title: shortcut.label,
      group: shortcut.group,
      source: "shortcut",
      ...(text ? { shortcut: text } : {}),
      ...accessFields(SHORTCUT_ACCESS[shortcut.id], state, undefined),
    });
  }
  return out.slice(0, PALETTE_LIST_MAX);
}

export type PaletteRunPlan =
  | { ok: true; via: "palette"; id: string }
  | { ok: true; via: "shortcut"; id: ShortcutId }
  | { ok: false; message: string };

/**
 * Decides how `palette.run` carries out an entry: the palette's own action
 * when the entry is in the live palette, else the shortcut's handler. Never
 * runs an entry the tables do not mark `run`.
 */
export function planPaletteRun(
  id: string,
  items: readonly PaletteItemView[],
  state: PaletteState,
): PaletteRunPlan {
  const access = resolvePaletteAccess(id);
  if (!access)
    return {
      ok: false,
      message: `No command palette entry or shortcut named ${id}; read palette.list`,
    };
  if ("excluded" in access)
    return {
      ok: false,
      message: `${id} is not available to agents: ${access.excluded}`,
    };
  if ("command" in access)
    return {
      ok: false,
      message: `Call ${access.command} for ${id} instead: ${access.reason}`,
    };
  const item = items.find((candidate) => candidate.id === id);
  const reason = item?.disabledReason ?? unmetTarget(access.run, state);
  if (reason) return { ok: false, message: `${id} cannot run now: ${reason}` };
  if (item) return { ok: true, via: "palette", id };
  if (isShortcutId(id)) return { ok: true, via: "shortcut", id };
  return {
    ok: false,
    message: `${id} is not in the command palette right now; read palette.list`,
  };
}
