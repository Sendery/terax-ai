import { IS_MAC } from "@/lib/platform";
import type { RemoteTerminalInput } from "@/modules/remote/lib/protocol";
import type { TerminalRenderer } from "@/modules/terminal/gl/gridRenderer";
import { wheelRows } from "@/modules/terminal/gl/keyInput";
import {
  nativeClipboardAction,
  nativeKeyEvent,
} from "@/modules/terminal/gl/nativeKeyboard";
import { readTerminalClipboard } from "@/modules/terminal/lib/terminalClipboard";

type Target = {
  send: (event: RemoteTerminalInput) => void;
  grid: () => { cols: number; rows: number } | null;
  onFocus: (focused: boolean) => void;
  /** Whether this pane is the one input goes to (its tab is shown). */
  canInput: () => boolean;
};

export type RemoteInputBinding = { focus: () => void; dispose: () => void };

const MODIFIER_KEY = /^(Shift|Control|Alt|Meta|CapsLock|NumLock)$/;

/**
 * Keyboard, paste and wheel for one remote pane, producing the same
 * `NativeKeyEvent` shapes a local pane sends to its engine (`nativeKeyEvent`),
 * so the host encodes them exactly as if typed there.
 */
export function bindRemoteInput(
  host: HTMLElement,
  renderer: TerminalRenderer,
  target: Target,
): RemoteInputBinding {
  const textarea = document.createElement("textarea");
  textarea.setAttribute("aria-label", "Remote terminal input");
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("autocomplete", "off");
  textarea.setAttribute("autocorrect", "off");
  textarea.spellcheck = false;
  textarea.style.cssText =
    "position:absolute;left:0;top:0;width:2px;height:1em;opacity:0;padding:0;border:0;margin:0;resize:none;overflow:hidden;white-space:nowrap;pointer-events:none;caret-color:transparent;";
  host.appendChild(textarea);
  const pressed = new Set<string>();
  let composing = false;
  let wheelCarry = 0;

  const text = (value: string) => {
    if (value) target.send({ kind: "key", event: { code: "Unidentified", text: value } });
  };
  const paste = (value: string) => {
    if (value && target.canInput()) target.send({ kind: "paste", text: value });
  };
  const scroll = (rows: number) => {
    if (rows) target.send({ kind: "scroll", delta: rows });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (!target.canInput()) {
      event.preventDefault();
      return;
    }
    if (composing || event.isComposing || event.keyCode === 229) return;
    const clipboard = nativeClipboardAction(event, IS_MAC);
    if (clipboard === "paste") {
      // WebKit must see Cmd+V itself; its paste event brings the text once.
      if (IS_MAC) return;
      event.preventDefault();
      void readTerminalClipboard().then(paste, () => {});
      return;
    }
    if (clipboard === "copy") return;
    if (
      event.shiftKey &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      (event.code === "PageUp" || event.code === "PageDown")
    ) {
      event.preventDefault();
      const rows = target.grid()?.rows ?? 24;
      scroll((event.code === "PageUp" ? -1 : 1) * rows);
      return;
    }
    const native = nativeKeyEvent(event, IS_MAC);
    if (!native) return;
    event.preventDefault();
    pressed.add(event.code);
    target.send({
      kind: "key",
      event: {
        ...native,
        legacyShiftEnter:
          event.key === "Enter" &&
          event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey,
      },
    });
    if (!MODIFIER_KEY.test(event.key)) textarea.value = "";
  };
  const onKeyUp = (event: KeyboardEvent) => {
    if (!pressed.delete(event.code)) return;
    const native = nativeKeyEvent(event, IS_MAC);
    if (native && target.canInput()) target.send({ kind: "key", event: native });
  };
  const onInput = (event: Event) => {
    if ((event as InputEvent).isComposing || composing) return;
    const value = textarea.value;
    textarea.value = "";
    if (target.canInput()) text(value);
  };
  const onCompositionStart = () => {
    composing = true;
  };
  const onCompositionEnd = (event: CompositionEvent) => {
    composing = false;
    textarea.value = "";
    if (target.canInput()) text(event.data);
  };
  const onPaste = (event: ClipboardEvent) => {
    if (event.defaultPrevented) return;
    event.preventDefault();
    paste(event.clipboardData?.getData("text/plain") ?? "");
  };
  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const next = wheelRows(
      wheelCarry,
      event.deltaY,
      event.deltaMode,
      renderer.cellSize.height,
      target.grid()?.rows ?? 24,
    );
    wheelCarry = next.carry;
    scroll(next.rows);
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    textarea.focus();
  };
  const onFocus = () => {
    target.onFocus(true);
    target.send({ kind: "focus", focused: true });
  };
  const onBlur = () => {
    for (const code of pressed)
      target.send({ kind: "key", event: { code, action: "release" } });
    pressed.clear();
    composing = false;
    target.onFocus(false);
    target.send({ kind: "focus", focused: false });
  };

  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("keyup", onKeyUp);
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("compositionstart", onCompositionStart);
  textarea.addEventListener("compositionend", onCompositionEnd);
  textarea.addEventListener("paste", onPaste);
  textarea.addEventListener("focus", onFocus);
  textarea.addEventListener("blur", onBlur);
  host.addEventListener("wheel", onWheel, { passive: false });
  host.addEventListener("pointerdown", onPointerDown);

  return {
    focus: () => textarea.focus({ preventScroll: true }),
    dispose: () => {
      textarea.removeEventListener("keydown", onKeyDown);
      textarea.removeEventListener("keyup", onKeyUp);
      textarea.removeEventListener("input", onInput);
      textarea.removeEventListener("compositionstart", onCompositionStart);
      textarea.removeEventListener("compositionend", onCompositionEnd);
      textarea.removeEventListener("paste", onPaste);
      textarea.removeEventListener("focus", onFocus);
      textarea.removeEventListener("blur", onBlur);
      host.removeEventListener("wheel", onWheel);
      host.removeEventListener("pointerdown", onPointerDown);
      textarea.remove();
    },
  };
}
