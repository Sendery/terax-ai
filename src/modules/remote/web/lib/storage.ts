/**
 * Browser storage that never throws: a private window, a WebView without
 * DOM storage or a full quota all read as "nothing stored".
 */

type Area = "local" | "session";

function area(which: Area): Storage | null {
  try {
    return which === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

export function readJson<T>(key: string, which: Area = "local"): T | null {
  try {
    const raw = area(which)?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function writeJson(
  key: string,
  value: unknown,
  which: Area = "local",
): void {
  try {
    area(which)?.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is a convenience here; the page works without it.
  }
}
