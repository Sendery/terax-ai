/**
 * Debounce with a ceiling: a change is saved `delayMs` after things go quiet,
 * but never later than `maxWaitMs` after the first unsaved change. Without the
 * ceiling a busy agent pane, whose title changes several times a second,
 * pushed the save back forever.
 */
export type SaveScheduler = {
  /** Records a change and (re)arms the timer. */
  touch: () => void;
  /** Runs the save now if one is due, cancelling the timer. */
  flushNow: () => void;
  cancel: () => void;
};

export function createSaveScheduler(
  run: () => void,
  delayMs: number,
  maxWaitMs: number,
  now: () => number = Date.now,
): SaveScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstChangeAt: number | null = null;

  const fire = () => {
    timer = null;
    firstChangeAt = null;
    run();
  };

  return {
    touch() {
      const at = now();
      firstChangeAt ??= at;
      const wait = Math.max(
        0,
        Math.min(delayMs, firstChangeAt + maxWaitMs - at),
      );
      if (timer) clearTimeout(timer);
      timer = setTimeout(fire, wait);
    },
    flushNow() {
      if (timer) clearTimeout(timer);
      fire();
    },
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
      firstChangeAt = null;
    },
  };
}
