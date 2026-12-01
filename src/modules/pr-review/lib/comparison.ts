export const GIT_COMPARISON_MODES = ["merge-base", "direct"] as const;
export type GitComparisonMode = (typeof GIT_COMPARISON_MODES)[number];
export type GitComparison = {
  base: string;
  head: string;
  compareMode?: GitComparisonMode;
};

/** Mirrors the Rust-side check, so a revision cannot reach git as a flag. */
export function isGitComparisonRef(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 255 &&
    !value.startsWith("-") &&
    !value.endsWith(".") &&
    !value.includes("..") &&
    value.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".lock")) &&
    !value.includes("@{") &&
    !/[\s~^:?*[\\]|[\u0000-\u001f\u007f]/.test(value)
  );
}

export function prReviewTitle({ base, head, compareMode }: GitComparison): string {
  const shortRef = (ref: string) => /^[0-9a-f]{40,64}$/i.test(ref) ? ref.slice(0, 8) : ref;
  return compareMode ? `Compare ${shortRef(base)} → ${shortRef(head)}` : `Review ${head}`;
}
