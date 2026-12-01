import type { GitComparison, GitComparisonMode } from "./lib/comparison";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import {
  native,
  type GitBranchList,
  type GitCommitFileChange,
  type GitLogEntry,
  type GitRangeFile,
  type GitRangeSummary,
} from "@/modules/ai/lib/native";
import {
  ArrowDown01Icon,
  GitBranchIcon,
  RefreshIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import {
  PrReviewDiff,
  PrReviewDiffLoading,
  usePrReviewThemeExt,
} from "./PrReviewDiff";
import {
  DEFAULT_DIFF_PREFS,
  type DiffContext,
  type DiffLayout,
  type DiffViewPrefs,
} from "./lib/diffView";
import {
  basePointsAtRemote,
  fileDiffRequest,
  nextScopeAfterCommits,
  type FileDiffRequest,
  type ReviewScope,
} from "./lib/reviewScope";

const COMMIT_PAGE_SIZE = 75;
const FULL_RANGE: ReviewScope = { kind: "branch" };

type Props = GitComparison & {
  repoRoot: string;
  onComparisonChange: (comparison: GitComparison) => void;
};

type RangeState = {
  summary: GitRangeSummary;
  commits: GitLogEntry[];
  historyError: string | null;
  loadingMore: boolean;
};

function ComparisonPicker({ base, head, compareMode, branches, onComparisonChange }: GitComparison & {
  branches: readonly string[];
  onComparisonChange: Props["onComparisonChange"];
}) {
  const [open, setOpen] = useState(false);
  const [baseInput, setBaseInput] = useState(base);
  const [headInput, setHeadInput] = useState(head);
  const [mode, setMode] = useState<GitComparisonMode>(compareMode ?? "merge-base");
  const refsId = useId();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" className="h-6 min-w-0 gap-1 px-1.5 font-mono text-[11px]"
          aria-label="Edit Git comparison" title={`${base} → ${head}`}>
          <span className="truncate">{base} → {head}</span>
          <HugeiconsIcon icon={ArrowDown01Icon} size={11} strokeWidth={2} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 space-y-2">
        <form className="flex flex-col gap-3" onSubmit={(event) => {
          event.preventDefault();
          if (!baseInput.trim() || !headInput.trim()) return;
          onComparisonChange({
            base: baseInput.trim(),
            head: headInput.trim(),
            compareMode: mode,
          });
          setOpen(false);
        }}>
          <datalist id={refsId}>
            {branches.map((name) => <option key={name} value={name} />)}
          </datalist>
          <label className="grid gap-1 text-xs" htmlFor={`${refsId}-base`}>
            Base ref
            <Input id={`${refsId}-base`} value={baseInput} onChange={(event) => setBaseInput(event.target.value)}
              list={refsId} placeholder="main or commit SHA" required maxLength={255} />
          </label>
          <label className="grid gap-1 text-xs" htmlFor={`${refsId}-head`}>
            Head ref
            <Input id={`${refsId}-head`} value={headInput} onChange={(event) => setHeadInput(event.target.value)}
              list={refsId} placeholder="HEAD, a branch or a commit SHA" required maxLength={255} />
          </label>
          <label className="grid gap-1 text-xs">
            Compare
            <select className="h-8 rounded-md border border-input bg-background px-2"
              value={mode} onChange={(event) => setMode(event.target.value === "direct" ? "direct" : "merge-base")}>
              <option value="merge-base">From the common ancestor</option>
              <option value="direct">Between these exact revisions</option>
            </select>
          </label>
          <Button type="submit" size="sm" className="self-end">Compare</Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

type DiffState = { request: FileDiffRequest } & (
  | {
      kind: "loaded";
      originalContent: string;
      modifiedContent: string;
      isBinary: boolean;
      fallbackPatch: string;
    }
  | { kind: "error"; message: string }
);

function statusTone(status: string): string {
  switch (status.toUpperCase()) {
    case "A":
      return "text-emerald-600 dark:text-emerald-400";
    case "D":
      return "text-rose-600 dark:text-rose-400";
    case "R":
    case "C":
      return "text-violet-600 dark:text-violet-400";
    default:
      return "text-amber-600 dark:text-amber-400";
  }
}

function fileName(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? path : path.slice(index + 1);
}

function dirName(path: string): string {
  const index = path.lastIndexOf("/");
  return index === -1 ? "" : path.slice(0, index);
}

/** The commit-scoped file list, shaped like the branch-scoped one. */
function asRangeFiles(files: GitCommitFileChange[]): GitRangeFile[] {
  return files.map((f) => ({
    path: f.path,
    originalPath: f.originalPath,
    status: f.status,
    statusLabel: f.statusLabel,
    added: f.added,
    removed: f.removed,
    isBinary: f.isBinary,
  }));
}

export function PrReviewPane({ repoRoot, head, base, compareMode, onComparisonChange }: Props) {
  const themeExt = usePrReviewThemeExt();

  const [branches, setBranches] = useState<GitBranchList | null>(null);
  const [range, setRange] = useState<RangeState | null>(null);
  const [scope, setScope] = useState<ReviewScope>(FULL_RANGE);
  const [commitFiles, setCommitFiles] = useState<{
    sha: string;
    files: GitRangeFile[];
    error?: string;
  } | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [diff, setDiff] = useState<DiffState | null>(null);
  const [prefs, setPrefs] = useState<DiffViewPrefs>(DEFAULT_DIFF_PREFS);
  const [refreshCount, setRefreshCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [phase, setPhase] = useState<"fetching" | "reading" | "refreshing">("reading");
  const [fetchNote, setFetchNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const summary = range?.summary ?? null;
  const activeScope = scope.kind === "commit" && range?.commits.some(({ sha }) => sha === scope.sha)
    ? scope
    : FULL_RANGE;
  const selectedCommit = activeScope.kind === "commit" ? activeScope.sha : null;
  const activeCommitFiles = commitFiles?.sha === selectedCommit ? commitFiles : null;
  const scopeFiles = selectedCommit && summary ? activeCommitFiles?.files : summary?.files;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const readingPhase = refreshCount ? "refreshing" : "reading";
    setPhase(readingPhase);
    setError(null);
    setFetchNote(null);
    setRange(null);
    setCommitFiles(null);
    setDiff(null);
    async function load() {
      try {
        const branchList = native.gitBranches(repoRoot);
        void branchList.then((list) => {
          if (!cancelled) setBranches(list);
        }).catch(() => {});
        // The existing Source Control review still refreshes its remote base.
        // Explicit comparisons, including ones from an agent, use local refs.
        if (compareMode === undefined) {
          const list = await branchList;
          if (cancelled) return;
          if (basePointsAtRemote(base, list.remote)) {
            setPhase("fetching");
            try {
              await native.gitFetch(repoRoot);
            } catch (cause) {
              if (!cancelled) setFetchNote(String(cause));
            }
            if (cancelled) return;
          }
        }
        setPhase(readingPhase);
        const next = await native.gitRangeSummary(repoRoot, { base, head, compareMode });
        if (!cancelled) setRange({ summary: next, commits: [], historyError: null, loadingMore: false });
      } catch (cause) {
        if (!cancelled) setError(String(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [repoRoot, base, head, compareMode, refreshCount]);

  const loadCommits = useCallback(async (summary: GitRangeSummary, offset: number) => {
    setRange((current) => current?.summary === summary
      ? { ...current, historyError: null, loadingMore: true }
      : current);
    try {
      const page = await native.gitRangeLog(repoRoot, summary, offset, COMMIT_PAGE_SIZE);
      setRange((current) => current?.summary === summary && current.commits.length === offset
        ? {
          ...current,
          commits: [...current.commits, ...page],
          loadingMore: false,
          historyError: page.length === 0 && offset < summary.ahead ? "No further commits were returned." : null,
        }
        : current);
    } catch (cause) {
      setRange((current) => current?.summary === summary
        ? { ...current, historyError: String(cause), loadingMore: false }
        : current);
    }
  }, [repoRoot]);

  useEffect(() => {
    if (summary && summary.ahead > 0) void loadCommits(summary, 0);
  }, [summary, loadCommits]);

  useEffect(() => {
    if (!range || (range.commits.length === 0 && range.summary.ahead > 0)) return;
    setScope((current) => nextScopeAfterCommits(current, range.commits.map(({ sha }) => sha)));
  }, [range]);

  useEffect(() => {
    if (!selectedCommit || !summary) return;
    let cancelled = false;
    setCommitFiles(null);
    void native.gitCommitFiles(repoRoot, selectedCommit).then((files) => {
      if (!cancelled) setCommitFiles({ sha: selectedCommit, files: asRangeFiles(files) });
    }).catch((cause) => {
      if (!cancelled) setCommitFiles({ sha: selectedCommit, files: [], error: String(cause) });
    });
    return () => {
      cancelled = true;
    };
  }, [repoRoot, selectedCommit, summary]);

  // Keep a selection that still exists, so switching scope lands somewhere.
  useEffect(() => {
    if (!scopeFiles) return;
    setSelectedPath((current) =>
      current && scopeFiles.some((f) => f.path === current)
        ? current
        : (scopeFiles[0]?.path ?? null),
    );
  }, [scopeFiles]);

  const selected = useMemo(
    () => scopeFiles?.find((f) => f.path === selectedPath) ?? null,
    [scopeFiles, selectedPath],
  );

  const diffRequest = useMemo(() => {
    if (!selected || !summary) return null;
    return fileDiffRequest(activeScope, selected, {
      baseRev: summary.diffBase,
      headRev: summary.headSha,
    });
  }, [activeScope, selected, summary]);
  const shownDiff = diff?.request === diffRequest ? diff : null;

  useEffect(() => {
    if (!diffRequest) return;
    let cancelled = false;
    const request = diffRequest;
    const load =
      request.kind === "range"
        ? native.gitRangeFileDiff({
            repoRoot,
            baseRev: request.baseRev,
            headRev: request.headRev,
            path: request.path,
            originalPath: request.originalPath,
          })
        : native.gitCommitFileDiff(
            repoRoot,
            request.sha,
            request.path,
            request.originalPath,
          );
    void load
      .then((result) => {
        if (cancelled) return;
        setDiff({
          kind: "loaded",
          request,
          originalContent: result.originalContent,
          modifiedContent: result.modifiedContent,
          isBinary: result.isBinary,
          fallbackPatch: result.fallbackPatch,
        });
      })
      .catch((cause) => {
        if (cancelled) return;
        setDiff({
          kind: "error",
          request,
          message: cause instanceof Error ? cause.message : String(cause),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [repoRoot, diffRequest]);

  const refresh = () => setRefreshCount((count) => count + 1);

  const baseOptions = useMemo(
    () => [...new Set(["HEAD", ...(branches?.remote ?? []), ...(branches?.local ?? [])])],
    [branches],
  );

  const totals = useMemo(() => {
    const files = scopeFiles ?? [];
    return files.reduce(
      (acc, f) => ({
        added: acc.added + f.added,
        removed: acc.removed + f.removed,
      }),
      { added: 0, removed: 0 },
    );
  }, [scopeFiles]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <header className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-1 text-xs">
        <HugeiconsIcon
          icon={GitBranchIcon}
          size={13}
          strokeWidth={1.75}
          className="shrink-0 text-muted-foreground"
        />
        <ComparisonPicker
          key={JSON.stringify([base, head, compareMode])}
          base={base}
          head={head}
          compareMode={compareMode}
          branches={baseOptions}
          onComparisonChange={onComparisonChange}
        />
        <span title={summary?.diffBase} className="shrink-0 text-[10.5px] text-muted-foreground">
          {compareMode === "direct" ? "Direct" : "Common ancestor"}
        </span>

        {fetchNote ? (
          <span
            className="shrink-0 text-[10.5px] text-amber-600 dark:text-amber-400"
            title={`Could not reach the remote: ${fetchNote}`}
          >
            offline
          </span>
        ) : null}

        {summary ? (
          <span className="shrink-0 tabular-nums text-[10.5px] text-muted-foreground">
            {summary.ahead} ahead
            {summary.behind > 0 ? `, ${summary.behind} behind` : ""}
          </span>
        ) : null}

        <span className="flex-1" />

        <fieldset
          className="m-0 flex shrink-0 rounded-md border-0 bg-muted/50 p-0.5"
          aria-label="Diff layout"
        >
          {(["unified", "split"] as DiffLayout[]).map((layout) => (
            <button
              key={layout}
              type="button"
              aria-pressed={prefs.layout === layout}
              onClick={() => setPrefs((p) => ({ ...p, layout }))}
              className={cn(
                "rounded px-2 py-0.5 text-[10px] font-medium capitalize transition-colors",
                prefs.layout === layout
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {layout === "split" ? "Side by side" : "Unified"}
            </button>
          ))}
        </fieldset>

        <fieldset
          className="m-0 flex shrink-0 rounded-md border-0 bg-muted/50 p-0.5"
          aria-label="Diff context"
        >
          {(["changes", "full"] as DiffContext[]).map((context) => (
            <button
              key={context}
              type="button"
              aria-pressed={prefs.context === context}
              onClick={() => setPrefs((p) => ({ ...p, context }))}
              className={cn(
                "rounded px-2 py-0.5 text-[10px] font-medium transition-colors",
                prefs.context === context
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {context === "changes" ? "Changes" : "Whole file"}
            </button>
          ))}
        </fieldset>

        <Button
          size="icon"
          variant="ghost"
          className="size-6 shrink-0"
          onClick={refresh}
          aria-label="Reload the comparison"
        >
          <HugeiconsIcon icon={RefreshIcon} size={13} strokeWidth={1.9} />
        </Button>
      </header>

      {error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
          <p className="text-[13px] font-medium">Could not compare the revisions</p>
          <p className="max-w-md text-[11px] text-muted-foreground">{error}</p>
          <Button size="sm" onClick={refresh}>
            Retry
          </Button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside
            className="flex w-72 shrink-0 flex-col overflow-hidden border-r border-border/50"
            aria-label="Comparison contents"
          >
            {/* Two independently scrolling lists. A long branch has hundreds of
                commits, and letting them share one scroller buries the files,
                which are what a review actually works through. */}
            <div className="flex max-h-[40%] min-h-24 shrink-0 flex-col overflow-y-auto border-b border-border/50">
              <div className="px-2 pt-2 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">
                Scope
              </div>
              <button
                type="button"
                onClick={() => setScope(FULL_RANGE)}
                aria-current={activeScope.kind === "branch" ? "true" : undefined}
                className={cn(
                  "flex w-full cursor-pointer items-center justify-between gap-2 px-2 py-1.5 text-left text-[11.5px] hover:bg-accent",
                  activeScope.kind === "branch" && "bg-accent/60 font-medium",
                )}
              >
                <span>All changes</span>
                <span className="tabular-nums text-[10px] text-muted-foreground">
                  {summary?.files.length ?? 0} files
                </span>
              </button>
              {range?.commits.map((commit) => (
                <button
                  key={commit.sha}
                  type="button"
                  onClick={() => setScope({ kind: "commit", sha: commit.sha })}
                  aria-current={
                    selectedCommit === commit.sha
                      ? "true"
                      : undefined
                  }
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2 px-2 py-1.5 text-left hover:bg-accent",
                    selectedCommit === commit.sha &&
                      "bg-accent/60",
                  )}
                >
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {commit.shortSha}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px]">
                    {commit.subject || "(no subject)"}
                  </span>
                </button>
              ))}
              {range?.historyError ? (
                <p role="status" className="px-2 py-1 text-[11px] text-destructive">{range.historyError}</p>
              ) : null}
              {range && range.commits.length < range.summary.ahead ? (
                <Button variant="ghost" size="sm" className="m-1 self-start"
                  disabled={range.loadingMore}
                  onClick={() => void loadCommits(range.summary, range.commits.length)}>
                  {range.loadingMore ? "Loading commits…" : range.historyError ? "Retry commits" : "Load more commits"}
                </Button>
              ) : null}
            </div>

            <div className="flex items-baseline justify-between px-2 pt-2 pb-1">
              <span className="text-[9.5px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">
                Files
              </span>
              <span className="font-mono text-[10px] tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">
                  +{totals.added}
                </span>{" "}
                <span className="text-rose-600 dark:text-rose-400">
                  −{totals.removed}
                </span>
              </span>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {activeCommitFiles?.error ? (
                <p role="status" className="px-2 py-3 text-[11px] text-destructive">{activeCommitFiles.error}</p>
              ) : (loading || selectedCommit) && !scopeFiles ? (
                <div className="flex items-center gap-2 px-2 py-3 text-[11px] text-muted-foreground">
                  <Spinner className="size-3" />
                  {phase === "fetching"
                    ? "Fetching the base…"
                    : phase === "refreshing" ? "Refreshing changes…" : "Reading changes…"}
                </div>
              ) : (scopeFiles?.length ?? 0) === 0 ? (
                <p className="px-2 py-3 text-[11px] text-muted-foreground">
                  No files changed here.
                </p>
              ) : (
                scopeFiles?.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    aria-current={
                      file.path === selectedPath ? "true" : undefined
                    }
                    title={
                      file.originalPath
                        ? `${file.statusLabel}: ${file.originalPath} → ${file.path}`
                        : `${file.statusLabel}: ${file.path}`
                    }
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2 px-2 py-1 text-left hover:bg-accent",
                      file.path === selectedPath && "bg-accent/60",
                    )}
                  >
                    <span
                      className={cn(
                        "w-3 shrink-0 font-mono text-[10px] font-bold",
                        statusTone(file.status),
                      )}
                    >
                      {file.status.charAt(0)}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[11.5px] leading-tight">
                        {fileName(file.path)}
                      </span>
                      {dirName(file.path) ? (
                        <span className="truncate text-[9.5px] leading-tight text-muted-foreground">
                          {dirName(file.path)}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 font-mono text-[9.5px] tabular-nums text-muted-foreground">
                      {file.isBinary
                        ? "bin"
                        : `+${file.added} −${file.removed}`}
                    </span>
                  </button>
                ))
              )}
            </div>
          </aside>

          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            aria-label="File diff"
          >
            {selected ? (
              <div className="flex h-7 shrink-0 items-center gap-2 border-b border-border/50 px-3 text-[11px]">
                <span
                  className={cn(
                    "font-mono font-bold",
                    statusTone(selected.status),
                  )}
                >
                  {selected.status.charAt(0)}
                </span>
                <span className="truncate font-mono text-muted-foreground">
                  {selected.originalPath
                    ? `${selected.originalPath} → ${selected.path}`
                    : selected.path}
                </span>
              </div>
            ) : null}
            <div className="min-h-0 flex-1">
              {diffRequest && !shownDiff ? (
                <PrReviewDiffLoading />
              ) : shownDiff?.kind === "error" ? (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {shownDiff.message}
                </p>
              ) : shownDiff?.kind === "loaded" && selected ? (
                <PrReviewDiff
                  key={`${selected.path}:${prefs.layout}:${prefs.context}`}
                  path={selected.path}
                  originalContent={shownDiff.originalContent}
                  modifiedContent={shownDiff.modifiedContent}
                  isBinary={shownDiff.isBinary}
                  fallbackPatch={shownDiff.fallbackPatch}
                  prefs={prefs}
                  themeExt={themeExt}
                />
              ) : (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  Select a file to review it.
                </p>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
