import {
  parseSpeechSettings,
  type SpeechSettings,
  toBase64,
} from "@/modules/remote/web/lib/speech";

/**
 * The Android shell's bridge (`window.TeraxCompanion`, see
 * docs/remote-companion-ui.md). Every method is optional: the page also runs
 * in a plain browser behind a tunnel, where none of this exists.
 */

export type CompanionAppearance = {
  mode: "dark" | "light" | "system";
  followDesktop: boolean;
  theme: string;
  accent: string | null;
  uiFont: string;
  monoFont: string;
  textScale: number;
};

export type CompanionDesktop = {
  id: string;
  name: string;
  color: string | null;
  icon: string | null;
};

export type ReaderPlayRequest = {
  docId: string;
  title: string;
  voiceKey: string;
  speed: number;
  start: number;
  segments: { index: number; key: string; text: string }[];
  /** "edge": the phone's own voice reads it; absent or "remote": the desktop's. */
  engine?: "edge" | "remote";
};

/** What the phone's own recognizer heard. */
export type EdgeTranscript = { text: string; audioMs: number };
/** A clip the phone's own voice rendered, served by the shell on the page's origin. */
export type EdgeClip = { url: string; durationMs: number };

type SpeechEvent =
  | { id: string; type: "text"; text: string; audioMs?: number }
  | { id: string; type: "audio"; url: string; durationMs?: number }
  | { id: string; type: "error"; message?: string };

export type ReaderEvent = {
  docId?: string;
  segmentIndex: number;
  playing: boolean;
  positionMs: number;
  mark?: boolean | { label?: string } | null;
  /** The shell's player ended or was stopped from outside the page. */
  stopped?: boolean;
  speed?: number;
};

type Bridge = {
  appearance?: () => string;
  desktop?: () => string;
  readerPlay?: (json: string) => void;
  readerControl?: (op: string) => void;
  openHome?: () => void;
  openSettings?: () => void;
  speech?: () => string;
  transcribe?: (json: string) => void;
  speak?: (json: string) => void;
  cancelSpeech?: (id: string) => void;
};

type CompanionWindow = Window & {
  TeraxCompanion?: Bridge;
  teraxReaderEvent?: (event: ReaderEvent) => void;
  teraxSpeechEvent?: (event: SpeechEvent) => void;
};

function bridge(): Bridge | null {
  if (typeof window === "undefined") return null;
  return (window as CompanionWindow).TeraxCompanion ?? null;
}

function objectOf(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const str = (value: unknown, fallback: string): string =>
  typeof value === "string" && value.trim() ? value : fallback;

const optStr = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

/** The shell's appearance JSON, with anything malformed replaced by a default. */
export function parseAppearance(raw: unknown): CompanionAppearance | null {
  const value = objectOf(raw);
  if (!value) return null;
  const mode =
    value.mode === "light" || value.mode === "system" ? value.mode : "dark";
  const scale = Number(value.textScale);
  return {
    mode,
    followDesktop: value.followDesktop === true,
    theme: str(value.theme, ""),
    accent: optStr(value.accent),
    uiFont: str(value.uiFont, ""),
    monoFont: str(value.monoFont, ""),
    textScale:
      Number.isFinite(scale) && scale > 0
        ? Math.min(2, Math.max(0.7, scale))
        : 1,
  };
}

export function parseDesktop(raw: unknown): CompanionDesktop | null {
  const value = objectOf(raw);
  if (!value) return null;
  const id = optStr(value.id);
  const name = optStr(value.name);
  if (!id && !name) return null;
  return {
    id: id ?? (name as string),
    name: name ?? (id as string),
    color: optStr(value.color),
    icon: optStr(value.icon),
  };
}

function call<T>(run: (b: Bridge) => T | undefined): T | null {
  const b = bridge();
  if (!b) return null;
  try {
    return run(b) ?? null;
  } catch {
    return null;
  }
}

/** Long takes and long texts take a while on a phone's CPU. */
const SPEECH_TIMEOUT_MS = 180_000;
const pending = new Map<string, (event: SpeechEvent) => void>();
let speechSeq = 0;

function speechRequest<T>(
  method: "transcribe" | "speak",
  payload: Record<string, unknown>,
  accept: (event: SpeechEvent) => T | null,
): Promise<T> {
  const b = bridge();
  const run = b?.[method];
  if (!b || typeof run !== "function")
    return Promise.reject(
      new Error("This app has no speech engine of its own"),
    );
  const target = window as CompanionWindow;
  if (!target.teraxSpeechEvent)
    target.teraxSpeechEvent = (event: SpeechEvent) => {
      if (event && typeof event.id === "string") pending.get(event.id)?.(event);
    };
  speechSeq += 1;
  const id = `s${Date.now().toString(36)}${speechSeq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      call((x) => x.cancelSpeech?.(id));
      reject(new Error("The phone took too long"));
    }, SPEECH_TIMEOUT_MS);
    pending.set(id, (event) => {
      pending.delete(id);
      clearTimeout(timer);
      const value = event.type === "error" ? null : accept(event);
      if (value !== null) resolve(value);
      else
        reject(
          new Error(
            event.type === "error" && event.message
              ? event.message
              : "The phone could not do it",
          ),
        );
    });
    try {
      run.call(b, JSON.stringify({ id, ...payload }));
    } catch {
      pending.delete(id);
      clearTimeout(timer);
      reject(new Error("The phone could not do it"));
    }
  });
}

export const companion = {
  appearance: (): CompanionAppearance | null =>
    parseAppearance(call((b) => b.appearance?.())),
  desktop: (): CompanionDesktop | null =>
    parseDesktop(call((b) => b.desktop?.())),
  canGoHome: (): boolean => typeof bridge()?.openHome === "function",
  openHome: (): void => {
    call((b) => b.openHome?.());
  },
  canOpenSettings: (): boolean => typeof bridge()?.openSettings === "function",
  /** The shell's Settings: app version and updates, voice, appearance. */
  openSettings: (): void => {
    call((b) => b.openSettings?.());
  },
  hasNativeReader: (): boolean => typeof bridge()?.readerPlay === "function",
  readerPlay: (request: ReaderPlayRequest): void => {
    call((b) => b.readerPlay?.(JSON.stringify(request)));
  },
  readerControl: (op: string): void => {
    call((b) => b.readerControl?.(op));
  },
  /** Dictation and listening: remote or edge, and whether the phone's models are ready. */
  speech: (): SpeechSettings => parseSpeechSettings(call((b) => b.speech?.())),
  /** Transcribes a mono 16 kHz WAV with the phone's own model. */
  transcribe: (wav: Uint8Array, language?: string): Promise<EdgeTranscript> =>
    speechRequest(
      "transcribe",
      { wav: toBase64(wav), ...(language ? { language } : {}) },
      (event) =>
        event.type === "text"
          ? { text: event.text ?? "", audioMs: event.audioMs ?? 0 }
          : null,
    ),
  /** Renders text with the phone's own voice; the clip is fetched from `url`. */
  speak: (text: string): Promise<EdgeClip> =>
    speechRequest("speak", { text }, (event) =>
      event.type === "audio" && typeof event.url === "string"
        ? { url: event.url, durationMs: event.durationMs ?? 0 }
        : null,
    ),
  /** The audio of a clip the shell rendered (served on the page's own origin). */
  clipBlob: async (clip: EdgeClip): Promise<Blob> => {
    const response = await fetch(clip.url, { cache: "no-store" });
    if (!response.ok) throw new Error("The phone's clip is gone");
    return response.blob();
  },
  /** Listens for the shell's reader callbacks; returns the unsubscribe. */
  onReaderEvent: (listener: (event: ReaderEvent) => void): (() => void) => {
    const target = window as CompanionWindow;
    const handler = (event: ReaderEvent) => listener(event);
    target.teraxReaderEvent = handler;
    return () => {
      if (target.teraxReaderEvent === handler)
        target.teraxReaderEvent = undefined;
    };
  },
};
