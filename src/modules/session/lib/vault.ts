import { invoke } from "@tauri-apps/api/core";

/**
 * The two documents a relaunch restores, as the Rust session vault stores
 * them (`src-tauri/src/modules/session_vault`): written atomically, read back,
 * kept in generations. See `docs/session-restore.md`.
 */
export type VaultKind = "spaces" | "agents";

export type VaultReason =
  | "change"
  | "quit"
  | "update"
  | "manual"
  | "restore"
  | "close";

export type VaultWriteReport = {
  kind: VaultKind;
  seq: number;
  savedAt: number;
  reason: VaultReason;
  bytes: number;
  path: string;
  verified: boolean;
  generation: string | null;
  durationMs: number;
};

export type VaultRejected = { file: string; reason: string };

export type VaultSource = "primary" | "generation" | "legacy" | "none";

export type VaultLoadReport = {
  kind: VaultKind;
  source: VaultSource;
  file: string | null;
  seq: number;
  savedAt: number;
  appVersion: string;
  format: "vault" | "legacy";
  rejected: VaultRejected[];
  quarantined: string | null;
  launchGeneration: string | null;
  legacyBackup: string | null;
  payload: unknown;
};

export type VaultFlushRecord = {
  reason: string;
  at: number;
  acked: boolean;
  ok: boolean;
  detail: unknown;
  durationMs: number;
};

export function vaultLoad(
  kind: VaultKind,
  skip: readonly string[] = [],
): Promise<VaultLoadReport> {
  return invoke<VaultLoadReport>("session_vault_load", {
    kind,
    skip: [...skip],
  });
}

export function vaultWrite(
  kind: VaultKind,
  payload: unknown,
  reason: VaultReason,
): Promise<VaultWriteReport> {
  return invoke<VaultWriteReport>("session_vault_write", {
    kind,
    payload,
    reason,
  });
}

export function vaultStatus(): Promise<unknown> {
  return invoke("session_vault_status");
}

export function vaultFlushAck(
  id: number,
  ok: boolean,
  detail: unknown,
): Promise<void> {
  return invoke("session_vault_flush_ack", { id, ack: { ok, detail } });
}

/**
 * Asks the main window to save every document now and waits for it. Usable
 * from any window: the updater runs in Settings.
 */
export function vaultSaveAll(reason: VaultReason): Promise<VaultFlushRecord> {
  return invoke<VaultFlushRecord>("session_vault_save_all", { reason });
}

/** Quits the way Cmd-Q does, or relaunches the way an update does. */
export function vaultQuit(relaunch: boolean): Promise<void> {
  return invoke("session_vault_quit", { relaunch });
}

/**
 * Loads `kind`, asking the vault for the next older snapshot while `accept`
 * refuses the one it got, so a document this build cannot use never stops the
 * launch from reaching one it can. Refusals are reported with the vault's own.
 */
export async function loadUsable<T>(
  kind: VaultKind,
  accept: (
    report: VaultLoadReport,
  ) => { ok: true; value: T } | { ok: false; reason: string },
  load: typeof vaultLoad = vaultLoad,
  maxAttempts = 24,
): Promise<{
  report: VaultLoadReport;
  value: T | null;
  rejected: VaultRejected[];
}> {
  const skip: string[] = [];
  const rejected: VaultRejected[] = [];
  let report = await load(kind, skip);
  for (let attempt = 0; ; attempt++) {
    rejected.push(
      ...report.rejected.filter(
        (r) => !rejected.some((x) => x.file === r.file),
      ),
    );
    if (report.source === "none" || !report.file) {
      return { report, value: null, rejected };
    }
    const verdict = accept(report);
    if (verdict.ok) return { report, value: verdict.value, rejected };
    rejected.push({ file: report.file, reason: verdict.reason });
    if (attempt + 1 >= maxAttempts) return { report, value: null, rejected };
    skip.push(report.file);
    report = await load(kind, skip);
  }
}
