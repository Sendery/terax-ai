import type { GitComparison } from "@/modules/pr-review/lib/comparison";
import { invoke } from "@tauri-apps/api/core";
import type {
  NotificationTone,
  SessionDigest,
} from "@/modules/agents/lib/types";
import type { SessionAgent } from "@/modules/session-graph/lib/entries";
import { currentWorkspaceEnv } from "@/modules/workspace";

export type ReadResult =
  | { kind: "text"; content: string; size: number }
  | { kind: "binary"; size: number }
  | { kind: "toolarge"; size: number; limit: number };

export type DirEntry = {
  name: string;
  kind: "file" | "dir" | "symlink";
  size: number;
  mtime: number;
  gitignored: boolean;
};

export type CommandOutput = {
  stdout: string;
  stderr: string;
  exit_code: number | null;
  timed_out: boolean;
  truncated: boolean;
};

export type GrepHit = {
  path: string;
  rel: string;
  line: number;
  text: string;
};

export type GrepResponse = {
  hits: GrepHit[];
  truncated: boolean;
  files_scanned: number;
};

export type GlobHit = { path: string; rel: string };
export type GlobResponse = { hits: GlobHit[]; truncated: boolean };

export type GitRepoInfo = {
  repoRoot: string;
  branch: string;
  upstream: string | null;
  isDetached: boolean;
};

export type GitChangedFile = {
  path: string;
  originalPath: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  untracked: boolean;
  statusLabel: string;
  added: number;
  removed: number;
  isBinary: boolean;
};

export type GitStatusSnapshot = {
  repoRoot: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  isDetached: boolean;
  truncated: boolean;
  changedFiles: GitChangedFile[];
};

export type GitDiffResult = {
  diffText: string;
  truncated: boolean;
};

export type GitDiffContentResult = {
  originalContent: string;
  modifiedContent: string;
  isBinary: boolean;
  fallbackPatch: string;
  truncated: boolean;
};

export type GitCommitResult = {
  commitSha: string;
  summary: string;
};

export type GitPushResult = {
  remote: string | null;
  branch: string | null;
  pushed: boolean;
};

export type GitRefKind = "branch" | "remote" | "tag" | "other";

export type GitRef = {
  /** Branch, remote branch or tag name, without its ref prefix. */
  name: string;
  kind: GitRefKind;
  /** True when HEAD points here. */
  isHead: boolean;
};

export type GitLogEntry = {
  sha: string;
  shortSha: string;
  author: string;
  authorEmail: string;
  timestampSecs: number;
  parents: string[];
  subject: string;
  /** Commit message beyond the subject. Empty when there is none. */
  body: string;
  refs: GitRef[];
  filesChanged: number;
  insertions: number;
  deletions: number;
};

export type GitBranchList = {
  /** Checked-out branch, absent on a detached HEAD. */
  current: string | null;
  local: string[];
  remote: string[];
  /** Branch a review should default to comparing against. */
  defaultBase: string | null;
};

export type GitRangeFile = {
  path: string;
  /** Previous path when the change is a rename or copy. */
  originalPath: string | null;
  /** Porcelain status letter: A, M, D, R, C or T. */
  status: string;
  statusLabel: string;
  added: number;
  removed: number;
  isBinary: boolean;
};

export type GitRangeSummary = {
  diffBase: string;
  baseSha: string;
  headSha: string;
  ahead: number;
  behind: number;
  files: GitRangeFile[];
};

export type GitCommitFileChange = {
  path: string;
  originalPath: string | null;
  status: string;
  statusLabel: string;
  added: number;
  removed: number;
  isBinary: boolean;
};

export type GitPanelSnapshot = {
  repo: GitRepoInfo | null;
  status: GitStatusSnapshot | null;
};

export type GitDiscardEntry = {
  path: string;
  untracked: boolean;
};

export const native = {
  workspaceCurrentDir: () => invoke<string>("workspace_current_dir"),
  workspaceAuthorize: (path: string) =>
    invoke<string>("workspace_authorize", {
      path,
      workspace: currentWorkspaceEnv(),
    }),
  readFile: (path: string) =>
    invoke<ReadResult>("fs_read_file", {
      path,
      workspace: currentWorkspaceEnv(),
    }),
  writeFile: (path: string, content: string) =>
    invoke<void>("fs_write_file", {
      path,
      content,
      workspace: currentWorkspaceEnv(),
    }),
  canonicalize: (path: string) =>
    invoke<string>("fs_canonicalize", {
      path,
      workspace: currentWorkspaceEnv(),
    }),
  createFile: (path: string) =>
    invoke<void>("fs_create_file", { path, workspace: currentWorkspaceEnv() }),
  createDir: (path: string) =>
    invoke<void>("fs_create_dir", { path, workspace: currentWorkspaceEnv() }),
  // AI tooling never sees dot-prefixed entries regardless of the user's
  // explorer preference — keeps .git / .env / .ssh out of agent context.
  readDir: (path: string) =>
    invoke<DirEntry[]>("fs_read_dir", {
      path,
      showHidden: false,
      workspace: currentWorkspaceEnv(),
    }),
  grep: (params: {
    pattern: string;
    root: string;
    glob?: string[];
    caseInsensitive?: boolean;
    maxResults?: number;
  }) =>
    invoke<GrepResponse>("fs_grep", {
      pattern: params.pattern,
      root: params.root,
      glob: params.glob ?? null,
      caseInsensitive: params.caseInsensitive ?? null,
      maxResults: params.maxResults ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  glob: (params: { pattern: string; root: string; maxResults?: number }) =>
    invoke<GlobResponse>("fs_glob", {
      pattern: params.pattern,
      root: params.root,
      maxResults: params.maxResults ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  runCommand: (
    command: string,
    cwd?: string | null,
    timeoutSecs?: number,
  ) =>
    invoke<CommandOutput>("shell_run_command", {
      command,
      cwd: cwd ?? null,
      timeoutSecs: timeoutSecs ?? null,
      workspace: currentWorkspaceEnv(),
    }),

  shellSessionOpen: (cwd?: string | null) =>
    invoke<number>("shell_session_open", {
      cwd: cwd ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  shellSessionRun: (
    id: number,
    command: string,
    cwd?: string | null,
    timeoutSecs?: number,
  ) =>
    invoke<{
      stdout: string;
      stderr: string;
      exit_code: number | null;
      timed_out: boolean;
      truncated: boolean;
      cwd_after: string;
    }>("shell_session_run", {
      id,
      command,
      cwd: cwd ?? null,
      timeoutSecs: timeoutSecs ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  shellSessionClose: (id: number) =>
    invoke<void>("shell_session_close", { id }),
  shellBgSpawn: (command: string, cwd?: string | null) =>
    invoke<number>("shell_bg_spawn", {
      command,
      cwd: cwd ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  shellBgLogs: (handle: number, sinceOffset?: number) =>
    invoke<{
      bytes: string;
      next_offset: number;
      dropped: number;
      exited: boolean;
      exit_code: number | null;
    }>("shell_bg_logs", { handle, sinceOffset: sinceOffset ?? null }),
  shellBgKill: (handle: number) => invoke<void>("shell_bg_kill", { handle }),
  piSessionOffset: (sessionId: string) =>
    invoke<number>("pi_session_offset", { sessionId }),
  piSessionUsage: (sessionId: string, fromOffset: number) =>
    invoke<{
      usage: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
        reasoning: number;
        totalTokens: number;
        costTotal: number;
      };
      nextOffset: number;
      assistantMessages: number;
      stopReason: string | null;
      model: string | null;
      path: string | null;
    }>("pi_session_usage", { sessionId, fromOffset }),
  piSessionsList: (limit?: number) =>
    invoke<
      {
        id: string;
        cwd: string | null;
        path: string;
        modifiedMs: number;
        sizeBytes: number;
      }[]
    >("pi_sessions_list", { limit: limit ?? null }),
  /**
   * Reads a transcript slice for the session-graph panel. Payloads are projected
   * down to what a row renders, so pass the previous `nextOffset` to follow a
   * live transcript instead of re-reading it.
   */
  agentSessionRead: (
    agent: SessionAgent,
    sessionId: string,
    fromOffset: number,
  ) =>
    invoke<{
      jsonl: string;
      nextOffset: number;
      totalBytes: number;
      truncated: boolean;
    }>("agent_session_read", { agent, sessionId, fromOffset }),
  /**
   * Writes a new pi session holding the path from the root to one entry, and
   * returns it. Additive: the original transcript is only read, so this is safe
   * while an agent is running.
   */
  agentSessionBranch: (sessionId: string, entryId: string) =>
    invoke<{ sessionId: string; path: string; entryCount: number }>(
      "agent_session_branch",
      { sessionId, entryId },
    ),
  /**
   * Live digest of a session's transcript: name, recap, pending question,
   * running tasks, PRs and artifacts. Incremental on the Rust side, so a call
   * costs only what was appended since the previous one.
   */
  agentSessionDigest: (
    agent: "claude" | "pi" | "codex",
    sessionId: string | null,
    cwd: string | null,
  ) =>
    invoke<SessionDigest | null>("agent_session_digest", {
      agent,
      sessionId,
      cwd,
    }),
  /**
   * Posts a notification with a subtitle, a colour badge and a click target.
   * Resolves false where no rich path exists, so the caller falls back.
   */
  agentNotify: (notification: {
    title: string;
    subtitle?: string;
    body?: string;
    accent?: string;
    /** PNG bytes of the composite icon (`notificationBadge.ts`), shown in place of the app icon. */
    icon?: number[];
    tone: NotificationTone;
    leafId?: number;
    tabId?: number;
  }) => invoke<boolean>("agent_notify", { notification }),
  /** Which Terax this is: the installed app, or a sandbox on a copy of its data. */
  appProfile: () => invoke<"production" | "sandbox">("app_profile"),
  /** Replaces the sandbox's data with a fresh copy on the next launch. */
  sandboxResetFromInstalled: () => invoke<void>("sandbox_reset_from_installed"),
  agentSessionsList: (agent: SessionAgent, cwd?: string, limit?: number) =>
    invoke<
      {
        id: string;
        agent: SessionAgent;
        cwd: string | null;
        modifiedMs: number;
        sizeBytes: number;
        parentSessionId: string | null;
      }[]
    >("agent_sessions_list", {
      agent,
      cwd: cwd ?? null,
      limit: limit ?? null,
    }),
  shellBgList: () =>
    invoke<
      {
        handle: number;
        command: string;
        cwd: string | null;
        started_at_ms: number;
        exited: boolean;
        exited_at_ms: number | null;
        exit_code: number | null;
      }[]
    >("shell_bg_list"),
  gitResolveRepo: (cwd: string) =>
    invoke<GitRepoInfo | null>("git_resolve_repo", {
      cwd,
      workspace: currentWorkspaceEnv(),
    }),
  gitPanelSnapshot: (cwd: string) =>
    invoke<GitPanelSnapshot>("git_panel_snapshot", {
      cwd,
      workspace: currentWorkspaceEnv(),
    }),
  gitStatus: (repoRoot: string) =>
    invoke<GitStatusSnapshot>("git_status", {
      repoRoot,
      workspace: currentWorkspaceEnv(),
    }),
  gitDiff: (repoRoot: string, path: string | null, staged: boolean) =>
    invoke<GitDiffResult>("git_diff", {
      repoRoot,
      path,
      staged,
      workspace: currentWorkspaceEnv(),
    }),
  gitDiffContent: (
    repoRoot: string,
    path: string,
    staged: boolean,
    originalPath?: string | null,
  ) =>
    invoke<GitDiffContentResult>("git_diff_content", {
      repoRoot,
      path,
      staged,
      originalPath: originalPath ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  gitStage: (repoRoot: string, paths: string[]) =>
    invoke<void>("git_stage", {
      repoRoot,
      paths,
      workspace: currentWorkspaceEnv(),
    }),
  gitUnstage: (repoRoot: string, paths: string[]) =>
    invoke<void>("git_unstage", {
      repoRoot,
      paths,
      workspace: currentWorkspaceEnv(),
    }),
  gitDiscard: (repoRoot: string, entries: GitDiscardEntry[]) =>
    invoke<void>("git_discard", {
      repoRoot,
      entries,
      workspace: currentWorkspaceEnv(),
    }),
  gitCommit: (repoRoot: string, message: string) =>
    invoke<GitCommitResult>("git_commit", {
      repoRoot,
      message,
      workspace: currentWorkspaceEnv(),
    }),
  gitFetch: (repoRoot: string) =>
    invoke<void>("git_fetch", {
      repoRoot,
      workspace: currentWorkspaceEnv(),
    }),
  gitPullFfOnly: (repoRoot: string) =>
    invoke<void>("git_pull_ff_only", {
      repoRoot,
      workspace: currentWorkspaceEnv(),
    }),
  gitPush: (repoRoot: string) =>
    invoke<GitPushResult>("git_push", {
      repoRoot,
      workspace: currentWorkspaceEnv(),
    }),
  gitLog: (repoRoot: string, options?: { limit?: number; beforeSha?: string }) =>
    invoke<GitLogEntry[]>("git_log", {
      repoRoot,
      limit: options?.limit ?? null,
      beforeSha: options?.beforeSha ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  gitShowCommit: (repoRoot: string, sha: string) =>
    invoke<GitDiffResult>("git_show_commit", {
      repoRoot,
      sha,
      workspace: currentWorkspaceEnv(),
    }),
  gitCommitFiles: (repoRoot: string, sha: string) =>
    invoke<GitCommitFileChange[]>("git_commit_files", {
      repoRoot,
      sha,
      workspace: currentWorkspaceEnv(),
    }),
  gitCommitFileDiff: (
    repoRoot: string,
    sha: string,
    path: string,
    originalPath?: string | null,
  ) =>
    invoke<GitDiffContentResult>("git_commit_file_diff", {
      repoRoot,
      sha,
      path,
      originalPath: originalPath ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  gitBranches: (repoRoot: string) =>
    invoke<GitBranchList>("git_branches", {
      repoRoot,
      workspace: currentWorkspaceEnv(),
    }),
  gitRangeSummary: (repoRoot: string, comparison: GitComparison) =>
    invoke<GitRangeSummary>("git_range_summary", {
      repoRoot,
      ...comparison,
      workspace: currentWorkspaceEnv(),
    }),
  gitRangeLog: (
    repoRoot: string,
    range: Pick<GitRangeSummary, "baseSha" | "headSha">,
    offset: number,
    limit: number,
  ) =>
    invoke<GitLogEntry[]>("git_range_log", {
      repoRoot,
      baseSha: range.baseSha,
      headSha: range.headSha,
      offset,
      limit,
      workspace: currentWorkspaceEnv(),
    }),
  gitRangeFileDiff: (params: {
    repoRoot: string;
    baseRev: string;
    headRev: string;
    path: string;
    originalPath?: string | null;
  }) =>
    invoke<GitDiffContentResult>("git_range_file_diff", {
      repoRoot: params.repoRoot,
      baseRev: params.baseRev,
      headRev: params.headRev,
      path: params.path,
      originalPath: params.originalPath ?? null,
      workspace: currentWorkspaceEnv(),
    }),
  gitRemoteUrl: (repoRoot: string, name?: string) =>
    invoke<string | null>("git_remote_url", {
      repoRoot,
      name: name ?? null,
      workspace: currentWorkspaceEnv(),
    }),
};
