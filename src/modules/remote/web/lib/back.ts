/**
 * The Android back button. The shell calls `window.teraxBack()` and leaves
 * the desktop only when it answers false. Whatever is open on top (a modal,
 * a sheet, the Reader) registers a handler; the newest one runs first and
 * answers whether it consumed the press.
 */

export type BackHandler = () => boolean;

export type BackStack = {
  push: (handler: BackHandler) => () => void;
  press: () => boolean;
};

export function createBackStack(): BackStack {
  const handlers: BackHandler[] = [];
  return {
    push(handler) {
      handlers.push(handler);
      return () => {
        const at = handlers.lastIndexOf(handler);
        if (at >= 0) handlers.splice(at, 1);
      };
    },
    press() {
      for (let i = handlers.length - 1; i >= 0; i--) {
        try {
          if (handlers[i]()) return true;
        } catch {
          // A broken handler must not trap the user on the page.
        }
      }
      return false;
    },
  };
}

export const backStack = createBackStack();
