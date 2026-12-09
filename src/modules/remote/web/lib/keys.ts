import { isRemoteKey, type RemoteKey } from "@/modules/remote/lib/protocol";

export type KeyButton = { key: RemoteKey; label: string; name: string };

/** The big bar under a terminal; Ctrl and "more" are drawn around these. */
export const MAIN_KEYS: readonly KeyButton[] = [
  { key: "escape", label: "esc", name: "Escape" },
  { key: "tab", label: "tab", name: "Tab" },
  {
    key: "shift-tab",
    label: "⇧tab",
    name: "Shift Tab. In Claude Code it switches the mode",
  },
  { key: "up", label: "↑", name: "Up" },
  { key: "down", label: "↓", name: "Down" },
  { key: "enter", label: "⏎", name: "Enter" },
];

/** Everything else, behind "⋯". */
export const MORE_KEYS: readonly KeyButton[] = [
  { key: "left", label: "←", name: "Left" },
  { key: "right", label: "→", name: "Right" },
  { key: "backspace", label: "bksp", name: "Backspace" },
  { key: "home", label: "home", name: "Home" },
  { key: "end", label: "end", name: "End" },
  { key: "page-up", label: "pgup", name: "Page up" },
  { key: "page-down", label: "pgdn", name: "Page down" },
  { key: "ctrl-c", label: "^C", name: "Control C" },
  { key: "ctrl-d", label: "^D", name: "Control D" },
  { key: "ctrl-z", label: "^Z", name: "Control Z" },
  { key: "ctrl-r", label: "^R", name: "Control R" },
  { key: "ctrl-l", label: "^L", name: "Control L" },
  { key: "ctrl-a", label: "^A", name: "Control A" },
  { key: "ctrl-e", label: "^E", name: "Control E" },
  { key: "ctrl-u", label: "^U", name: "Control U" },
  { key: "ctrl-w", label: "^W", name: "Control W" },
  { key: "ctrl-k", label: "^K", name: "Control K" },
];

/**
 * The key a letter makes while Ctrl is held: `c` gives `ctrl-c`. Only the
 * control keys the bridge knows; anything else is null.
 */
export function ctrlKeyFor(char: string): RemoteKey | null {
  if (!/^[a-z]$/i.test(char)) return null;
  const name = `ctrl-${char.toLowerCase()}`;
  return isRemoteKey(name) ? name : null;
}

/** The single character typed into a field, given its old and new value. */
export function typedChar(before: string, after: string): string | null {
  if (after.length !== before.length + 1) return null;
  for (let i = 0; i < after.length; i++)
    if (after[i] !== before[i]) return after[i];
  return null;
}

/**
 * What the terminal field sends when the user submits it: its text (several
 * lines stay one paste on the desktop) with Enter after it, or a bare Enter
 * when it is empty. Line breaks become `\n`; trailing ones are dropped, since
 * the Enter after the text already ends the last line.
 */
export function draftInput(
  draft: string,
): { text: string; submit: true } | { key: "enter" } {
  const text = draft.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return text ? { text, submit: true } : { key: "enter" };
}

/** Lines in a draft, for the note that a paste goes as one. */
export function draftLines(draft: string): number {
  const text = draft.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return text ? text.split("\n").length : 0;
}

/**
 * Whether a key press in the terminal field submits it: any Enter, unless an
 * IME is composing. The field takes line breaks only from a paste.
 */
export function submitsField(event: {
  key: string;
  isComposing?: boolean;
  keyCode?: number;
}): boolean {
  if (event.key !== "Enter") return false;
  // 229: the key went to an IME composition, not to the field.
  return !event.isComposing && event.keyCode !== 229;
}

/** Whether a `beforeinput` is the field's Enter (IMEs that send no key). */
export function insertsLineBreak(inputType: string): boolean {
  return inputType === "insertLineBreak" || inputType === "insertParagraph";
}
