import type { RemoteTerminalInput } from "@/modules/remote/lib/protocol";

export type InputSender = (events: RemoteTerminalInput[]) => Promise<void>;

type Options = {
  /** Runs `flush` soon; a microtask by default, so one keystroke burst is one request. */
  schedule?: (flush: () => void) => void;
  onError?: (error: unknown) => void;
  maxEvents?: number;
  /** Rough JSON size of one request; the bridge caps bodies at 64 KiB. */
  maxBytes?: number;
};

export const REMOTE_PASTE_MAX_CHARS = 48_000;
const DEFAULT_MAX_EVENTS = 128;
const DEFAULT_MAX_BYTES = 56 * 1024;

function weight(event: RemoteTerminalInput): number {
  // JSON escaping can double a character; count generously.
  switch (event.kind) {
    case "paste":
      return 32 + event.text.length * 2;
    case "key":
      return 96 + (event.event.text?.length ?? 0) * 2;
    default:
      return 48;
  }
}

/**
 * Input for one remote session, in order, one request in flight at a time.
 * Events that arrive while a request is out go in the next batch; consecutive
 * scrolls merge into one. A failed batch is dropped and reported, and later
 * input still goes out.
 */
export class InputBatcher {
  private queue: RemoteTerminalInput[] = [];
  private sending = false;
  private scheduled = false;
  private disposed = false;
  private readonly schedule: (flush: () => void) => void;
  private readonly maxEvents: number;
  private readonly maxBytes: number;

  constructor(
    private readonly send: InputSender,
    private readonly options: Options = {},
  ) {
    this.schedule = options.schedule ?? ((flush) => queueMicrotask(flush));
    this.maxEvents = options.maxEvents ?? DEFAULT_MAX_EVENTS;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  }

  push(event: RemoteTerminalInput): void {
    if (this.disposed) return;
    if (event.kind === "scroll") {
      if (!Number.isFinite(event.delta) || event.delta === 0) return;
      const last = this.queue[this.queue.length - 1];
      if (last?.kind === "scroll") {
        last.delta += event.delta;
        if (last.delta === 0) this.queue.pop();
        this.kick();
        return;
      }
    }
    if (event.kind === "paste") {
      if (!event.text) return;
      if (event.text.length > REMOTE_PASTE_MAX_CHARS) {
        this.options.onError?.({
          code: "too_large",
          message: "That paste is too large to send to the remote Terax.",
        });
        return;
      }
    }
    this.queue.push(event.kind === "scroll" ? { ...event } : event);
    this.kick();
  }

  get pending(): number {
    return this.queue.length;
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
  }

  private kick(): void {
    if (this.scheduled || this.sending || this.disposed) return;
    this.scheduled = true;
    this.schedule(() => {
      this.scheduled = false;
      void this.flush();
    });
  }

  /** Sends what is queued, batch after batch, until the queue is empty. */
  async flush(): Promise<void> {
    if (this.sending || this.disposed) return;
    this.sending = true;
    try {
      while (this.queue.length > 0 && !this.disposed) {
        const batch = this.take();
        try {
          await this.send(batch);
        } catch (error) {
          this.options.onError?.(error);
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private take(): RemoteTerminalInput[] {
    let bytes = 0;
    let count = 0;
    while (count < this.queue.length && count < this.maxEvents) {
      const next = weight(this.queue[count]);
      if (count > 0 && bytes + next > this.maxBytes) break;
      bytes += next;
      count++;
    }
    return this.queue.splice(0, Math.max(1, count));
  }
}
