import type { NativeKeyEvent } from "@/modules/terminal/gl/engineSession";
import type { RemoteKey } from "./protocol";

const SHIFT = 1;
const CTRL = 4;

function ctrl(letter: string): NativeKeyEvent {
  return {
    code: `Key${letter.toUpperCase()}`,
    text: letter,
    unshifted: letter,
    mods: CTRL,
  };
}

/**
 * Each phone key as the physical key the desktop keyboard would press. The
 * pane's encoder turns it into bytes for the terminal's current modes, so a
 * program that turned on the Kitty keyboard protocol (Claude Code does) gets
 * Shift+Tab, Escape or Ctrl+C exactly as from the Mac's keyboard.
 */
export const REMOTE_KEY_EVENTS: Record<RemoteKey, NativeKeyEvent> = {
  enter: { code: "Enter" },
  escape: { code: "Escape" },
  tab: { code: "Tab" },
  "shift-tab": { code: "Tab", mods: SHIFT },
  backspace: { code: "Backspace" },
  up: { code: "ArrowUp" },
  down: { code: "ArrowDown" },
  right: { code: "ArrowRight" },
  left: { code: "ArrowLeft" },
  home: { code: "Home" },
  end: { code: "End" },
  "page-up": { code: "PageUp" },
  "page-down": { code: "PageDown" },
  "ctrl-a": ctrl("a"),
  "ctrl-c": ctrl("c"),
  "ctrl-d": ctrl("d"),
  "ctrl-e": ctrl("e"),
  "ctrl-k": ctrl("k"),
  "ctrl-l": ctrl("l"),
  "ctrl-r": ctrl("r"),
  "ctrl-u": ctrl("u"),
  "ctrl-w": ctrl("w"),
  "ctrl-z": ctrl("z"),
};
