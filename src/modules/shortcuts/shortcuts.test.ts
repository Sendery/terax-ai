import { describe, expect, it } from "vitest";
import {
  getBindingTokens,
  type KeyBinding,
  matchBinding,
  migrateShortcutOverrides,
  SHORTCUTS,
} from "./shortcuts";

// These tests run in the vitest node environment, where the Tauri OS plugin is
// unavailable so `IS_MAC` resolves to false. That makes the non-mac token
// branch deterministic across host platforms.

function event(over: Partial<KeyboardEvent>): KeyboardEvent {
  return {
    key: "",
    code: "",
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    metaKey: false,
    ...over,
  } as KeyboardEvent;
}

describe("getBindingTokens", () => {
  it("returns nothing for an undefined binding", () => {
    expect(getBindingTokens(undefined)).toEqual([]);
  });

  it("lists modifiers in order, then the key", () => {
    const binding: KeyBinding = { key: "k", ctrl: true, shift: true };
    expect(getBindingTokens(binding)).toEqual(["Ctrl", "Shift", "K"]);
  });

  it("labels space and arrow keys", () => {
    expect(getBindingTokens({ key: " ", meta: true })).toEqual([
      "Win",
      "Space",
    ]);
    expect(getBindingTokens({ key: "ArrowUp", alt: true })).toEqual([
      "Alt",
      "↑",
    ]);
  });

  it("uppercases a single-character key", () => {
    expect(getBindingTokens({ key: "c" })).toEqual(["C"]);
  });
});

describe("matchBinding", () => {
  it("matches when key and all modifiers agree", () => {
    expect(
      matchBinding(event({ key: "c", ctrlKey: true }), {
        key: "c",
        ctrl: true,
      }),
    ).toBe(true);
  });

  it("matches the key case-insensitively", () => {
    expect(
      matchBinding(event({ key: "C", ctrlKey: true }), {
        key: "c",
        ctrl: true,
      }),
    ).toBe(true);
  });

  it("fails when a required modifier is missing", () => {
    expect(matchBinding(event({ key: "c" }), { key: "c", ctrl: true })).toBe(
      false,
    );
  });

  it("fails when an extra modifier is pressed", () => {
    expect(
      matchBinding(event({ key: "c", ctrlKey: true, shiftKey: true }), {
        key: "c",
        ctrl: true,
      }),
    ).toBe(false);
  });

  it("falls back to the physical code for alt combinations", () => {
    // Alt often rewrites e.key (here to "ç"); the binding still matches via e.code.
    expect(
      matchBinding(event({ key: "ç", code: "KeyC", altKey: true }), {
        key: "c",
        alt: true,
      }),
    ).toBe(true);
    expect(
      matchBinding(event({ key: "ç", code: "KeyD", altKey: true }), {
        key: "c",
        alt: true,
      }),
    ).toBe(false);
  });

  it("only accepts digit keys for the jump-to-tab shortcut", () => {
    expect(
      matchBinding(event({ key: "3" }), { key: "1" }, "tab.selectByIndex"),
    ).toBe(true);
    expect(
      matchBinding(event({ key: "x" }), { key: "1" }, "tab.selectByIndex"),
    ).toBe(false);
  });
});

describe("text size keys", () => {
  const bigger = { key: "+", meta: true };
  const smaller = { key: "-", meta: true };
  const reset = { key: "0", meta: true };

  it("grow with Mod and +, with or without Shift, on any layout or the keypad", () => {
    // US: "=" unshifted, "+" with Shift.
    expect(
      matchBinding(
        event({ key: "=", code: "Equal", metaKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "+", code: "Equal", metaKey: true, shiftKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(true);
    // ES / DE: "+" is a key of its own.
    expect(
      matchBinding(
        event({ key: "+", code: "BracketRight", metaKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "+", code: "NumpadAdd", metaKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(true);
    // The ES key at "Equal" is "¡", not "+".
    expect(
      matchBinding(
        event({ key: "¡", code: "Equal", metaKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(false);
    expect(
      matchBinding(event({ key: "=", code: "Equal" }), bigger, "view.zoomIn"),
    ).toBe(false);
  });

  it("shrink and reset the same way", () => {
    expect(
      matchBinding(
        event({ key: "-", code: "Minus", metaKey: true }),
        smaller,
        "view.zoomOut",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "_", code: "Minus", metaKey: true, shiftKey: true }),
        smaller,
        "view.zoomOut",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "-", code: "Slash", metaKey: true }),
        smaller,
        "view.zoomOut",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "-", code: "NumpadSubtract", metaKey: true }),
        smaller,
        "view.zoomOut",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "0", code: "Digit0", metaKey: true }),
        reset,
        "view.zoomReset",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "0", code: "Numpad0", metaKey: true }),
        reset,
        "view.zoomReset",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "+", code: "Equal", metaKey: true }),
        smaller,
        "view.zoomOut",
      ),
    ).toBe(false);
  });

  it("keep working for bindings saved with the old keys", () => {
    expect(
      matchBinding(
        event({ key: "+", code: "BracketRight", ctrlKey: true }),
        { key: "=", ctrl: true },
        "view.zoomIn",
      ),
    ).toBe(true);
    expect(
      matchBinding(
        event({ key: "-", code: "Minus", ctrlKey: true }),
        { key: "_", ctrl: true, shift: true },
        "view.zoomOut",
      ),
    ).toBe(true);
  });

  it("leave the Reader's Option chords alone", () => {
    expect(
      matchBinding(
        event({ key: "≠", code: "Equal", metaKey: true, altKey: true }),
        bigger,
        "view.zoomIn",
      ),
    ).toBe(false);
  });
});

describe("default bindings", () => {
  it("never give one chord to two shortcuts", () => {
    const seen = new Map<string, string>();
    for (const shortcut of SHORTCUTS) {
      for (const b of shortcut.defaultBindings) {
        const chord = [
          b.ctrl ? "ctrl" : "",
          b.alt ? "alt" : "",
          b.shift ? "shift" : "",
          b.meta ? "meta" : "",
          b.key.toLowerCase(),
        ].join("+");
        expect(
          seen.get(chord),
          `${shortcut.id} and ${seen.get(chord)}`,
        ).toBeUndefined();
        seen.set(chord, shortcut.id);
      }
    }
  });

  it("reaches the Reader chords through Option on macOS", () => {
    const toggle = SHORTCUTS.find((s) => s.id === "reader.togglePlayback");
    expect(toggle).toBeDefined();
    const binding = toggle?.defaultBindings[0] as KeyBinding;
    const pressed = event({
      key: "π",
      code: "KeyP",
      altKey: true,
      metaKey: binding.meta === true,
      ctrlKey: binding.ctrl === true,
    });
    expect(matchBinding(pressed, binding)).toBe(true);
  });
});

describe("migrateShortcutOverrides", () => {
  it("moves a customized tts.stop binding to speech.stop", () => {
    const binding = [{ meta: true, key: "s" }];
    expect(migrateShortcutOverrides({ "tts.stop": binding })).toEqual({
      "speech.stop": binding,
    });
  });

  it("keeps a binding already stored under the new id", () => {
    const old = [{ meta: true, key: "s" }];
    const current = [{ meta: true, key: "x" }];
    expect(
      migrateShortcutOverrides({ "tts.stop": old, "speech.stop": current }),
    ).toEqual({ "speech.stop": current });
  });

  it("leaves everything else untouched", () => {
    const stored = { "tab.new": [{ meta: true, key: "t" }] };
    expect(migrateShortcutOverrides(stored)).toBe(stored);
    expect(migrateShortcutOverrides(undefined)).toBeUndefined();
    expect(migrateShortcutOverrides(null)).toBeNull();
  });

  it("registers speech.stop and no tts.stop shortcut", () => {
    const ids = SHORTCUTS.map((s) => s.id as string);
    expect(ids).toContain("speech.stop");
    expect(ids).not.toContain("tts.stop");
  });
});
