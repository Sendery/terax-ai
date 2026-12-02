import type { RemoteReaderDocument } from "@/modules/remote/lib/protocol";

/** Segments the page keeps rendered ahead of the one playing. */
export const READ_AHEAD = 6;

/**
 * The next run of segments to ask the desktop to render: the first segment
 * from `current` on that is not ready, through the read-ahead window. Null
 * when everything in the window is ready.
 */
export function prepareWindow(
  segments: RemoteReaderDocument["segments"],
  current: number,
  ready: ReadonlySet<number>,
  ahead: number = READ_AHEAD,
): { from: number; count: number } | null {
  const end = Math.min(segments.length, current + ahead);
  for (let i = Math.max(0, current); i < end; i++) {
    const segment = segments[i];
    if (segment && !segment.ready && !ready.has(segment.index))
      return { from: segment.index, count: end - i };
  }
  return null;
}

/**
 * The word being spoken, guessed from how far the segment's audio has
 * played: speech runs roughly in proportion to characters. Returns the
 * word's [start, end) in the text, or null for an empty text.
 */
export function wordAt(
  text: string,
  fraction: number,
): { start: number; end: number } | null {
  const words = [...text.matchAll(/\S+/g)];
  if (words.length === 0) return null;
  const clamped = Math.min(1, Math.max(0, fraction));
  const target = clamped * text.length;
  for (const word of words) {
    const start = word.index ?? 0;
    const end = start + word[0].length;
    if (target < end || word === words[words.length - 1]) return { start, end };
  }
  return null;
}

/** The document's speed as a multiplier, whether it came as 1.2 or 120. */
export function speedMultiplier(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 1;
  return speed > 4 ? speed / 100 : speed;
}

export const SPEEDS = [0.8, 1, 1.2, 1.4, 1.6, 2] as const;

export function nextSpeed(current: number): number {
  const at = SPEEDS.findIndex((s) => s > current + 1e-6);
  return at < 0 ? SPEEDS[0] : SPEEDS[at];
}

export function speedLabel(speed: number): string {
  return `${Number(speed.toFixed(2))}x`;
}

/** Overall progress through a document, from 0 to 1. */
export function documentProgress(
  segmentIndex: number,
  segments: number,
  withinSegment = 0,
): number {
  if (segments <= 0) return 0;
  return Math.min(
    1,
    Math.max(
      0,
      (segmentIndex + Math.min(1, Math.max(0, withinSegment))) / segments,
    ),
  );
}

/** Media route of one Reader segment (ids are checked again by the desktop). */
export function segmentPath(
  docId: string,
  voiceKey: string,
  key: string,
): string {
  const part = encodeURIComponent;
  return `/api/reader/${part(docId)}/${part(voiceKey)}/${part(key)}.wav`;
}
