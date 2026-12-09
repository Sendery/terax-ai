/**
 * Colours an agent may give a drawing: hex, `transparent`, or a name from
 * Excalidraw's own palette (`red`, `blue.1`). A bare name takes the shade
 * Excalidraw offers first: the strong one for strokes, the light one for
 * fills.
 */

/** Excalidraw's palette (open-color shades 0, 2, 4, 6, 8). */
export const PALETTE: Readonly<Record<string, readonly string[]>> = {
  gray: ["#f8f9fa", "#e9ecef", "#ced4da", "#868e96", "#343a40"],
  red: ["#fff5f5", "#ffc9c9", "#ff8787", "#fa5252", "#e03131"],
  pink: ["#fff0f6", "#fcc2d7", "#f783ac", "#e64980", "#c2255c"],
  grape: ["#f8f0fc", "#eebefa", "#da77f2", "#be4bdb", "#9c36b5"],
  violet: ["#f3f0ff", "#d0bfff", "#9775fa", "#7950f2", "#6741d9"],
  blue: ["#e7f5ff", "#a5d8ff", "#4dabf7", "#228be6", "#1971c2"],
  cyan: ["#e3fafc", "#99e9f2", "#3bc9db", "#15aabf", "#0c8599"],
  teal: ["#e6fcf5", "#96f2d7", "#38d9a9", "#12b886", "#099268"],
  green: ["#ebfbee", "#b2f2bb", "#69db7c", "#40c057", "#2f9e44"],
  yellow: ["#fff9db", "#ffec99", "#ffd43b", "#fab005", "#f08c00"],
  orange: ["#fff4e6", "#ffd8a8", "#ffa94d", "#fd7e14", "#e8590c"],
  bronze: ["#f8f1ee", "#eaddd7", "#d2bab0", "#a18072", "#846358"],
};

const FIXED: Readonly<Record<string, string>> = {
  black: "#1e1e1e",
  white: "#ffffff",
  transparent: "transparent",
};

const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export type ColorUse = "stroke" | "fill";

/** The colour Excalidraw should store, or null when the value is not one. */
export function resolveColor(value: unknown, use: ColorUse): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  if (HEX.test(text)) return text;
  if (text in FIXED) return FIXED[text];
  const [name, shade] = text.split(".", 2);
  const shades = PALETTE[name];
  if (!shades) return null;
  if (shade === undefined) return use === "stroke" ? shades[4] : shades[1];
  if (!/^[0-4]$/.test(shade)) return null;
  return shades[Number(shade)];
}

export const COLOR_HELP =
  "hex (#rgb, #rrggbb or #rrggbbaa), transparent, black, white, or a palette name (gray, red, pink, grape, violet, blue, cyan, teal, green, yellow, orange, bronze) with an optional shade .0 to .4";
