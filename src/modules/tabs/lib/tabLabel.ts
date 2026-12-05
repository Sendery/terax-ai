import type { Tab } from "./useTabs";

/**
 * The label shown on a tab. Custom names override the derived label; terminal
 * tabs then fall back to the last segment of the cwd. Keeping this pure makes
 * the "custom name survives a cd" invariant testable without rendering the bar.
 */
export function labelFor(t: Tab): string {
  if (t.customTitle) return t.customTitle;
  if (t.kind === "editor") return t.title;
  if (t.kind === "preview") return t.title;
  if (t.kind === "markdown") return t.title;
  if (t.kind === "graphx") return t.title;
  if (t.kind === "mermaid") return t.title;
  if (t.kind === "ai-diff") return t.title;
  if (t.kind === "git-diff") return t.title;
  if (t.kind === "git-history") return t.title;
  if (t.kind === "pr-review") return t.title;
  if (t.kind === "reader" || t.kind === "agent-flow" || t.kind === "sketch")
    return t.title;
  if (t.kind === "git-commit-file") return t.title;
  if (!t.cwd) return t.title;
  const parts = t.cwd.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "/";
}
