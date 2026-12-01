import type { GitComparison } from "@/modules/pr-review/lib/comparison";
import type { PrReviewTab, Tab } from "@/modules/tabs";

import { PrReviewPane } from "./PrReviewPane";

type Props = {
  tabs: Tab[];
  activeId: number;
  onComparisonChange: (tabId: number, comparison: GitComparison) => void;
};

export function PrReviewStack({ tabs, activeId, onComparisonChange }: Props) {
  const active = tabs.find(
    (t): t is PrReviewTab => t.kind === "pr-review" && t.id === activeId,
  );
  if (!active) return null;
  return (
    <PrReviewPane
      key={active.id}
      repoRoot={active.repoRoot}
      head={active.head}
      base={active.base}
      compareMode={active.compareMode}
      onComparisonChange={(comparison) => onComparisonChange(active.id, comparison)}
    />
  );
}
