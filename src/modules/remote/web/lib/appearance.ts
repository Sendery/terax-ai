import { colorValue } from "@/modules/remote/web/lib/colors";
import {
  type CompanionAppearance,
  companion,
} from "@/modules/remote/web/lib/companion";
import { applyTheme } from "@/modules/theme/applyTheme";
import { getBuiltinTheme, getDefaultTheme } from "@/modules/theme/themes";
import type { Theme, ThemeMode } from "@/modules/theme/types";

export type ResolvedAppearance = {
  themeId: string;
  mode: ThemeMode;
  accent: string | null;
  uiFont: string | null;
  monoFont: string | null;
  textScale: number;
};

const LIGHT_SUFFIX = "-light";

/**
 * What the page should look like. The shell names themes as the companion's
 * picker lists them: a Terax theme id, or that id plus `-light` for its light
 * variant, which also forces light mode. Without the shell the page keeps the
 * desktop's default dark theme.
 */
export function resolveAppearance(
  appearance: CompanionAppearance | null,
  prefersDark: boolean,
  known: (id: string) => boolean,
  defaultId: string,
): ResolvedAppearance {
  if (!appearance)
    return {
      themeId: defaultId,
      mode: "dark",
      accent: null,
      uiFont: null,
      monoFont: null,
      textScale: 1,
    };
  let themeId = appearance.theme;
  let mode: ThemeMode =
    appearance.mode === "system"
      ? prefersDark
        ? "dark"
        : "light"
      : appearance.mode;
  if (themeId.endsWith(LIGHT_SUFFIX) && !known(themeId)) {
    themeId = themeId.slice(0, -LIGHT_SUFFIX.length);
    mode = "light";
  }
  if (!known(themeId)) themeId = defaultId;
  return {
    themeId,
    mode,
    accent: colorValue(appearance.accent),
    uiFont: appearance.uiFont || null,
    monoFont: appearance.monoFont || null,
    textScale: appearance.textScale,
  };
}

const quoted = (font: string) => `"${font.replace(/["\\]/g, "")}"`;

function applyResolved(resolved: ResolvedAppearance): void {
  const theme: Theme = getBuiltinTheme(resolved.themeId) ?? getDefaultTheme();
  const root = document.documentElement;
  root.classList.toggle("dark", resolved.mode === "dark");
  root.dataset.mode = resolved.mode;
  applyTheme(theme, resolved.mode);
  const set = (name: string, value: string | null) => {
    if (value) root.style.setProperty(name, value);
    else root.style.removeProperty(name);
  };
  set("--r-accent-override", resolved.accent);
  set(
    "--r-sans",
    resolved.uiFont
      ? `${quoted(resolved.uiFont)}, system-ui, -apple-system, Roboto, sans-serif`
      : null,
  );
  set(
    "--r-mono",
    resolved.monoFont
      ? `${quoted(resolved.monoFont)}, "JetBrains Mono", ui-monospace, monospace`
      : null,
  );
  root.style.fontSize = `${16 * resolved.textScale}px`;
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="color-scheme"]',
  );
  if (meta) meta.content = resolved.mode;
}

/**
 * Applies the shell's appearance now, and again when the system switches
 * between light and dark while the shell asks to follow it.
 */
export function startAppearance(): ResolvedAppearance {
  const appearance = companion.appearance();
  const query =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  const known = (id: string) => getBuiltinTheme(id) !== undefined;
  const resolve = () =>
    resolveAppearance(
      appearance,
      query?.matches ?? true,
      known,
      getDefaultTheme().id,
    );
  const first = resolve();
  applyResolved(first);
  if (appearance?.mode === "system")
    query?.addEventListener?.("change", () => applyResolved(resolve()));
  return first;
}
