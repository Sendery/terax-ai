import { TAB_COLOR_CSS } from "@/modules/tabs/lib/tabColors";

const ALIASES: Record<string, string> = { violet: "purple" };
const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * A user colour as CSS: one of the tab colour names (the palette the
 * companion app also offers) or a hex value. Anything else is null, so a
 * stray string never reaches a style attribute.
 */
export function colorValue(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (HEX.test(trimmed)) return trimmed;
  const name = ALIASES[trimmed.toLowerCase()] ?? trimmed.toLowerCase();
  return (TAB_COLOR_CSS as Record<string, string>)[name] ?? null;
}
