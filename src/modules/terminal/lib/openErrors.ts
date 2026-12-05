/**
 * Thrown by a pane's opener that already shows why it failed (a remote pane's
 * overlay, a closed pane), so the pane itself shows nothing more.
 */
export class QuietOpenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QuietOpenError";
  }
}

/**
 * Readable text of anything an opener or a pane action threw. Remote and
 * registry refusals are plain `{code, message}` objects, which `String()`
 * turns into "[object Object]".
 */
export function errorText(cause: unknown): string {
  if (cause instanceof Error) return cause.message || cause.name;
  if (typeof cause === "string") return cause;
  if (typeof cause === "object" && cause !== null && "message" in cause) {
    const message = (cause as { message: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  try {
    const json = JSON.stringify(cause);
    if (json && json !== "{}") return json;
  } catch {
    // Not serialisable: fall through.
  }
  return "The terminal could not be opened";
}
