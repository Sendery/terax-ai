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
};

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
};

type CompanionWindow = Window & {
  TeraxCompanion?: Bridge;
  teraxReaderEvent?: (event: ReaderEvent) => void;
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
