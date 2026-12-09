import type { AgyPermissions } from "./agy";
import type { ChatImage } from "@/modules/ai/lib/attachments";
import { Channel, invoke } from "@tauri-apps/api/core";
import { currentWorkspaceEnv } from "@/modules/workspace";
import type { CliSpawnEvent } from "./types";

let nextSpawnId = 1;
export function allocateSpawnId(): number {
  // u32 on the Rust side; wrap well below the limit.
  nextSpawnId = (nextSpawnId % 0x7fff_ffff) + 1;
  return nextSpawnId;
}

/** Map of requested binary names to their resolved absolute path (or null). */
export function detectCliAgents(
  bins: string[],
): Promise<Record<string, string | null>> {
  return invoke<Record<string, string | null>>("agent_cli_which", { bins });
}

export type PiDefaultsResult = {
  defaultProvider?: string;
  defaultModel?: string;
  defaultThinkingLevel?: string;
};

export type McpServerLaunch = { command: string; discovery?: string };

/** How to start this instance's `terax --mcp`, or null when unknown. */
export function readMcpServerLaunch(): Promise<McpServerLaunch | null> {
  return invoke<McpServerLaunch>("mcp_server_command").catch(() => null);
}

/** Antigravity's own permission rules, or null when they cannot be read. */
export function readAgyPermissions(): Promise<AgyPermissions | null> {
  return invoke<AgyPermissions | null>("agent_cli_agy_permissions").catch(
    () => null,
  );
}

/** Pi's configured default provider/model, read from its settings file. */
export function readPiDefaults(): Promise<PiDefaultsResult | null> {
  return invoke<PiDefaultsResult | null>("agent_cli_pi_defaults").catch(
    () => null,
  );
}

/** The installed build of a CLI (resolved binary, size, mtime), or null when
 *  it is not installed. Changes when the CLI is upgraded. */
export function readCliFingerprint(bin: string): Promise<string | null> {
  return invoke<string | null>("agent_cli_fingerprint", { bin }).catch(() => null);
}

export function killCliAgent(id: number): Promise<void> {
  return invoke<void>("agent_cli_kill", { id }).catch(() => {});
}

type RunHandlers = {
  onStdout: (line: string) => void;
  onStderr?: (line: string) => void;
};

/**
 * Spawn a CLI agent and stream its line output. Resolves with the exit code
 * once the process ends; rejects only if the spawn itself fails before any
 * output. `id` should come from `allocateSpawnId()` so the caller can cancel.
 */
export function runCliAgent(
  args: {
    id: number;
    argv: string[];
    cwd: string | null;
    stdin?: string;
    images?: ChatImage[];
    bridge?: boolean;
  },
  handlers: RunHandlers,
): Promise<{ code: number | null }> {
  return new Promise((resolve, reject) => {
    let started = false;
    const channel = new Channel<CliSpawnEvent>();
    channel.onmessage = (event) => {
      switch (event.kind) {
        case "stdout":
          started = true;
          handlers.onStdout(event.line);
          break;
        case "stderr":
          started = true;
          handlers.onStderr?.(event.line);
          break;
        case "exit":
          resolve({ code: event.code });
          break;
        case "error":
          if (started) resolve({ code: null });
          else reject(new Error(event.message));
          break;
      }
    };

    invoke<void>("agent_cli_spawn", {
      id: args.id,
      argv: args.argv,
      cwd: args.cwd ?? undefined,
      workspace: currentWorkspaceEnv(),
      options: { stdin: args.stdin, images: args.images, bridge: args.bridge ?? false },
      onEvent: channel,
    }).catch((e) => {
      if (started) return;
      reject(e instanceof Error ? e : new Error(String(e)));
    });
  });
}
