import { currentWorkspaceEnv } from "@/modules/workspace";
import { invoke } from "@tauri-apps/api/core";

let hostname: string | null = null;
let asked = false;

/**
 * This machine's name, read once. Until it arrives `file://<host>/` links
 * are not links, which only matters for the first hover after launch.
 */
export function localHostname(): string | null {
  if (!asked) {
    asked = true;
    void invoke<string>("system_hostname")
      .then((name) => {
        hostname = typeof name === "string" && name ? name : null;
      })
      .catch(() => {});
  }
  return hostname;
}

/** Rust refuses a file that can run code until the user confirms it. */
export type SystemOpenRefusal = {
  code: "confirm" | "invalid" | "failed";
  message: string;
};

export function isSystemOpenRefusal(value: unknown): value is SystemOpenRefusal {
  if (!value || typeof value !== "object") return false;
  const { code, message } = value as Record<string, unknown>;
  return (
    (code === "confirm" || code === "invalid" || code === "failed") &&
    typeof message === "string"
  );
}

/** Opens a file with the operating system's default app for its type. */
export function openPathWithSystem(path: string, confirmed = false): Promise<void> {
  return invoke<void>("system_open_path", {
    path,
    confirmed,
    workspace: currentWorkspaceEnv(),
  });
}
