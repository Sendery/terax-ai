import { backStack } from "@/modules/remote/web/lib/back";
import { type PointerEvent, useCallback, useEffect, useRef } from "react";

/** Registers a back-button handler while `enabled`; newest runs first. */
export function useBack(handler: () => boolean, enabled = true): void {
  const latest = useRef(handler);
  useEffect(() => {
    latest.current = handler;
  }, [handler]);
  useEffect(() => {
    if (!enabled) return;
    return backStack.push(() => latest.current());
  }, [enabled]);
}

const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;

/**
 * Pointer handlers that call `onLongPress` after a still press. Moving the
 * finger (a scroll) cancels it; the browser's own context menu is suppressed.
 */
export function useLongPress(onLongPress: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);

  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  return {
    onPointerDown: (event: PointerEvent) => {
      if (event.button !== 0) return;
      fired.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      timer.current = setTimeout(() => {
        fired.current = true;
        timer.current = null;
        onLongPress();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event: PointerEvent) => {
      const from = start.current;
      if (!from) return;
      if (
        Math.abs(event.clientX - from.x) > MOVE_CANCEL_PX ||
        Math.abs(event.clientY - from.y) > MOVE_CANCEL_PX
      )
        cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onPointerLeave: cancel,
    onContextMenu: (event: { preventDefault: () => void }) =>
      event.preventDefault(),
    /** True right after a long press, so a click that follows is ignored. */
    consumed: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
  };
}
