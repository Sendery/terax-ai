import { renderSVG } from "uqr";

/** A pairing payload as an image the settings window can show. */
export function pairingQrDataUrl(payload: string): string {
  // The address alone is ~180 characters; low correction keeps the code coarse
  // enough for a phone camera to read off a screen.
  const svg = renderSVG(payload, { ecc: "L", border: 4 });
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function secondsLeft(expiresAtMs: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
}
