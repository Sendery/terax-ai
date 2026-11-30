import { renderSVG } from "uqr";

/** A pairing payload as an image the settings window can show. */
export function pairingQrDataUrl(payload: string): string {
  const svg = renderSVG(payload, { ecc: "M", border: 3 });
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function secondsLeft(expiresAtMs: number, now: number): number {
  return Math.max(0, Math.ceil((expiresAtMs - now) / 1000));
}
