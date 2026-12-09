/**
 * Who does the phone's speech: the desktop ("remote", as before) or the
 * companion app on the phone ("edge"), chosen per function in the app's
 * Settings. Pure: the shell reports the choice and whether its model is
 * installed; the page decides the route of each take and its fallback.
 */

export type SpeechMode = "remote" | "edge";
export type SpeechFunction = "dictation" | "listening";

export type SpeechChoice = {
  /** What the user picked in Settings. */
  mode: SpeechMode;
  /** The phone's model for this function is installed and its engine loads. */
  edgeReady: boolean;
};

export type SpeechSettings = Record<SpeechFunction, SpeechChoice>;

export type SpeechPlan = { first: SpeechMode; fallback: SpeechMode | null };

const REMOTE: SpeechChoice = { mode: "remote", edgeReady: false };

function choiceOf(raw: unknown): SpeechChoice {
  if (typeof raw !== "object" || raw === null) return REMOTE;
  const value = raw as Record<string, unknown>;
  return {
    mode: value.mode === "edge" ? "edge" : "remote",
    edgeReady: value.edgeReady === true,
  };
}

/** The shell's `speech()` JSON; anything missing means "remote, no model". */
export function parseSpeechSettings(raw: unknown): SpeechSettings {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  const object =
    typeof value === "object" && value !== null
      ? (value as Record<string, unknown>)
      : {};
  return {
    dictation: choiceOf(object.dictation),
    listening: choiceOf(object.listening),
  };
}

/**
 * The route of one take, and where it goes if that fails: the phone's model
 * when it was chosen and is installed (the desktop if it fails), otherwise
 * the desktop (the phone's model if the desktop cannot be reached and the
 * model is installed). The same rule as `SpeechRoute` in the Android app.
 */
export function planSpeech(choice: SpeechChoice): SpeechPlan {
  if (choice.mode === "edge" && choice.edgeReady)
    return { first: "edge", fallback: "remote" };
  return { first: "remote", fallback: choice.edgeReady ? "edge" : null };
}

/** Base64 of bytes, in slices so a long take does not overflow the stack. */
export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step)
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(binary);
}

/**
 * A failure that means the desktop cannot do it for this phone right now:
 * unreachable (status 0), overloaded (502 to 504), or refusing a device that
 * may only read (403).
 */
export function isUnreachable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const status = (error as { status?: unknown }).status;
  return (
    status === 0 ||
    status === 403 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

/**
 * Runs one take on its planned route and, when that fails, on the fallback:
 * the phone's model after the desktop could not be reached, or the desktop
 * after the phone's model failed. The first error is the one reported.
 */
export async function runSpeech<T>(
  plan: SpeechPlan,
  run: (mode: SpeechMode) => Promise<T>,
): Promise<T> {
  try {
    return await run(plan.first);
  } catch (error) {
    const fallback = plan.fallback;
    const retry =
      fallback !== null && (plan.first === "edge" || isUnreachable(error));
    if (!retry || fallback === null) throw error;
    try {
      return await run(fallback);
    } catch {
      throw error;
    }
  }
}
