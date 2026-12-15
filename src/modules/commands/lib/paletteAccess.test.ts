import {
  type CommandPaletteActionContext,
  createCommandItems,
} from "@/modules/command-palette/commands";
import { SHORTCUTS } from "@/modules/shortcuts/shortcuts";
import { describe, expect, it, vi } from "vitest";
import {
  describeBinding,
  listPaletteEntries,
  PALETTE_ENTRY_ACCESS,
  type PaletteState,
  PRIVATE_SELECTION_REASON,
  planPaletteRun,
  resolvePaletteAccess,
  SHORTCUT_ACCESS,
} from "./paletteAccess";
import { COMMAND_POLICY } from "./policy";
import { COMMAND_IDS, type CommandId } from "./registry";

/** A palette with every optional entry present, as the richest window has it. */
function fullContext(): CommandPaletteActionContext {
  const noop = vi.fn();
  return {
    tabs: [],
    activeId: 1,
    hasSelection: true,
    searchTarget: null,
    explorerRoot: "/tmp",
    home: "/Users/dev",
    openNewTab: noop,
    openNewBlock: noop,
    openNewPrivate: noop,
    openNewEditor: noop,
    openNewPreview: noop,
    openNewGraph: noop,
    openNewSketch: noop,
    openGitGraph: noop,
    toggleSourceControl: noop,
    closeActiveTabOrPane: noop,
    splitPaneRight: noop,
    splitPaneDown: noop,
    focusSearch: noop,
    focusExplorerSearch: noop,
    toggleSidebar: noop,
    toggleNotes: noop,
    toggleTasks: noop,
    newScheduledTask: noop,
    toggleAi: noop,
    askAiSelection: noop,
    readSelectionAloud: noop,
    readSelectionAloudSpanish: noop,
    readSelectionAloudEnglish: noop,
    readHere: noop,
    readInNewTab: noop,
    toggleReaderPanel: noop,
    toggleReaderPlayback: noop,
    resumeLastReader: noop,
    stopReading: noop,
    openVoiceSettings: noop,
    openSpeechBubble: noop,
    openSettings: noop,
    openKeyboardShortcuts: noop,
    spaces: [
      { id: "s1", name: "One" },
      { id: "s2", name: "Two" },
    ],
    activeSpaceId: "s1",
    openSpacesOverview: noop,
    newSpace: noop,
    switchSpace: noop,
    openTerminalLab: noop,
  };
}

const state: PaletteState = {
  activeKind: "terminal",
  activePrivate: false,
  hasSelection: true,
  hasReading: true,
};

const items = createCommandItems(fullContext());

describe("command palette agent access", () => {
  // The rule: a palette entry an agent cannot reach is a capability missing
  // from every agent surface. Classify a new entry in PALETTE_ENTRY_ACCESS,
  // as runnable, as a pointer to its registry command, or as excluded with
  // the reason.
  it("classifies every palette entry", () => {
    for (const item of items) {
      expect(resolvePaletteAccess(item.id), item.id).not.toBeNull();
    }
  });

  it("classifies every keyboard shortcut", () => {
    for (const shortcut of SHORTCUTS) {
      expect(SHORTCUT_ACCESS[shortcut.id], shortcut.id).toBeDefined();
    }
    expect(Object.keys(SHORTCUT_ACCESS).sort()).toEqual(
      SHORTCUTS.map((s) => s.id).sort(),
    );
  });

  it("keeps no stale entries for palette ids that are gone", () => {
    const live = new Set(items.map((item) => item.id));
    for (const id of Object.keys(PALETTE_ENTRY_ACCESS)) {
      expect(live.has(id), id).toBe(true);
    }
  });

  it("gives every exclusion a reason and every pointer a real command", () => {
    for (const access of [
      ...Object.values(PALETTE_ENTRY_ACCESS),
      ...Object.values(SHORTCUT_ACCESS),
    ]) {
      if ("excluded" in access)
        expect(access.excluded.length).toBeGreaterThan(20);
      if ("command" in access) {
        expect(COMMAND_IDS).toContain(access.command);
        expect(access.reason.length).toBeGreaterThan(20);
      }
    }
  });

  // palette.run is an act command. An entry that does what an approval-gated
  // command does must point at that command, never run, or the palette would
  // be the way around the approval.
  it("never runs an entry whose registry twin asks first", () => {
    expect(COMMAND_POLICY["palette.run"]).toBe("act");
    const ids = [
      ...Object.keys(PALETTE_ENTRY_ACCESS),
      ...Object.keys(SHORTCUT_ACCESS),
    ];
    for (const id of ids) {
      if (!(COMMAND_IDS as readonly string[]).includes(id)) continue;
      const access = resolvePaletteAccess(id);
      if (access && "run" in access)
        expect(COMMAND_POLICY[id as CommandId], id).not.toBe("approve");
    }
    for (const id of [
      "tab.close",
      "spaces.new",
      "history.open",
      "terminal.clear",
    ]) {
      expect("run" in (resolvePaletteAccess(id) ?? {}), id).toBe(false);
    }
  });
});

describe("listPaletteEntries", () => {
  const entries = listPaletteEntries(items, state, () => undefined, true);

  it("lists palette entries, then the shortcuts no entry covers", () => {
    const ids = entries.map((e) => e.id);
    expect(ids).toContain("tab.newSketch");
    expect(ids).toContain("spaces.switch.s2");
    expect(ids).toContain("view.zoomIn");
    expect(ids).toContain("tab.next");
    // git.source carries the pane.source shortcut, so it is not listed twice.
    expect(ids).not.toContain("pane.source");
    expect(new Set(ids).size).toBe(ids.length);
    expect(entries.find((e) => e.id === "view.zoomIn")?.source).toBe(
      "shortcut",
    );
  });

  it("describes bindings in words, with the user's own binding first", () => {
    const zoom = entries.find((e) => e.id === "tab.new");
    const tabNew = SHORTCUTS.find((s) => s.id === "tab.new");
    expect(zoom?.shortcut).toBe(
      describeBinding(tabNew?.defaultBindings[0] ?? { key: "t" }, true),
    );
    expect(zoom?.shortcut).toMatch(/^(Cmd|Ctrl)\+T$/);
    const custom = listPaletteEntries(
      items,
      state,
      (id) =>
        id === "tab.new" ? [{ key: "n", ctrl: true, shift: true }] : undefined,
      false,
    );
    expect(custom.find((e) => e.id === "tab.new")?.shortcut).toBe(
      "Ctrl+Shift+N",
    );
    expect(describeBinding({ key: " ", alt: true }, true)).toBe("Option+Space");
  });

  it("says how each entry is reached", () => {
    const close = entries.find((e) => e.id === "tab.close");
    expect(close).toMatchObject({
      access: "command",
      command: "tab.close",
      enabled: false,
    });
    const history = entries.find((e) => e.id === "history.open");
    expect(history?.access).toBe("excluded");
    const sketch = entries.find((e) => e.id === "tab.newSketch");
    expect(sketch).toMatchObject({
      access: "run",
      enabled: true,
      target: "none",
    });
  });

  it("reports a missing target as the reason an entry cannot run", () => {
    const empty = listPaletteEntries(
      items,
      {
        activeKind: "editor",
        activePrivate: false,
        hasSelection: false,
        hasReading: false,
      },
      () => undefined,
      true,
    );
    expect(empty.find((e) => e.id === "pane.focusNext")).toMatchObject({
      enabled: false,
      reason: "No terminal tab in front",
    });
    expect(empty.find((e) => e.id === "reader.faster")?.enabled).toBe(false);
  });
});

describe("planPaletteRun", () => {
  it("runs palette entries through the palette and the rest through shortcuts", () => {
    expect(planPaletteRun("tab.newSketch", items, state)).toEqual({
      ok: true,
      via: "palette",
      id: "tab.newSketch",
    });
    expect(planPaletteRun("view.zenMode", items, state)).toEqual({
      ok: true,
      via: "shortcut",
      id: "view.zenMode",
    });
    expect(planPaletteRun("spaces.switch.s2", items, state).ok).toBe(true);
  });

  it("refuses entries that need approval, are excluded or are unknown", () => {
    const close = planPaletteRun("tab.close", items, state);
    expect(close.ok).toBe(false);
    if (!close.ok) expect(close.message).toContain("tab.close");
    expect(planPaletteRun("terminal.clear", items, state).ok).toBe(false);
    expect(planPaletteRun("nope.nothing", items, state).ok).toBe(false);
  });

  it("refuses entries the palette has disabled", () => {
    const current = planPaletteRun("spaces.switch.s1", items, state);
    expect(current).toMatchObject({ ok: false });
    if (!current.ok) expect(current.message).toContain("Current space");
  });

  it("keeps a private terminal's selection away from agents", () => {
    const plan = planPaletteRun("ai.askSelection", items, {
      ...state,
      activePrivate: true,
    });
    expect(plan).toMatchObject({ ok: false });
    if (!plan.ok) expect(plan.message).toContain(PRIVATE_SELECTION_REASON);
    expect(
      planPaletteRun("notes.addSelection", items, {
        ...state,
        activePrivate: true,
      }).ok,
    ).toBe(false);
  });
});
