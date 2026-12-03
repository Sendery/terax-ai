import { isRemoteNotStarted } from "@/modules/remote/lib/protocol";
import { QuietOpenError } from "@/modules/terminal/lib/openErrors";

/** Waits between attaches while a host pane starts: quick at first, then calmer. */
export const ATTACH_WAIT_MS = [400, 800, 1500, 2500] as const;

/** Thrown once the pane that was waiting closed; nobody shows it. */
export class AttachCancelled extends QuietOpenError {
  constructor() {
    super("The remote terminal closed before it started");
    this.name = "AttachCancelled";
  }
}

type Options<T> = {
  attach: () => Promise<T>;
  /** Asks the host to start the pane's shell; refused for a read-only device. */
  start: () => Promise<unknown>;
  isCancelled: () => boolean;
  /** Called while waiting: `starting` once the host agreed to start it. */
  onWaiting: (starting: boolean) => void;
  sleep?: (ms: number) => Promise<void>;
};

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Attaches to a host pane, and when it has not started yet (a restored tab
 * nobody opened since on the host) starts it once and attaches again as soon
 * as its shell is up, instead of failing. A device that may not start it
 * keeps waiting until someone opens the tab on the host. Any other refusal
 * is thrown as it came.
 */
export async function attachWhenStarted<T>({
  attach,
  start,
  isCancelled,
  onWaiting,
  sleep = delay,
}: Options<T>): Promise<T> {
  let asked = false;
  let starting = false;
  for (let attempt = 0; ; attempt++) {
    if (isCancelled()) throw new AttachCancelled();
    try {
      return await attach();
    } catch (error) {
      if (!isRemoteNotStarted(error)) throw error;
    }
    if (!asked) {
      asked = true;
      try {
        await start();
        starting = true;
      } catch {
        // Read-only, or the host refused: wait for it to start there.
      }
    }
    onWaiting(starting);
    await sleep(ATTACH_WAIT_MS[Math.min(attempt, ATTACH_WAIT_MS.length - 1)]);
  }
}
