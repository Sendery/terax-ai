/**
 * What crosses the remote bridge, shared by the desktop that answers and the
 * page a phone loads. Pure types and tables: nothing here imports the app.
 */

export const REMOTE_COMMAND_EVENT = "terax:remote-command";

/** Commands of the app's own registry a paired device may send. */
export const REMOTE_REGISTRY_COMMANDS = [
  "terminal.list",
  "terminal.read",
  "space.list",
  "terminal.focus",
] as const;

/** Commands that exist only for the remote bridge. */
export const REMOTE_ONLY_COMMANDS = [
  "remote.agents",
  "remote.terminal.input",
  "remote.flow.snapshot",
  "remote.flow.trace",
  "remote.terminal.read",
] as const;

export const REMOTE_READ_DEFAULT_LINES = 200;
export const REMOTE_READ_MAX_LINES = 2000;
export const REMOTE_READ_MAX_CHARS = 48_000;

/** The pane's text plus the grid it is drawn in, so the phone can match it. */
export type RemoteTerminalScreen = {
  leafId: number;
  tabId: number;
  text: string;
  truncated: boolean;
  cols: number | null;
  rows: number | null;
  /** Row of the cursor within the visible grid, when the engine reports it. */
  cursorRow: number | null;
};

export type RemoteFlowSnapshotPayload = { refresh?: boolean };

export type RemoteFlowTracePayload = {
  provider: string;
  id: string;
  offset: number;
};

export type RemoteCommand =
  | (typeof REMOTE_REGISTRY_COMMANDS)[number]
  | (typeof REMOTE_ONLY_COMMANDS)[number];

/** Commands a read-only device is refused. */
export const REMOTE_WRITE_COMMANDS: readonly RemoteCommand[] = [
  "terminal.focus",
  "remote.terminal.input",
];

/**
 * Keys a phone keyboard cannot type, as the bytes a terminal expects. Arrows
 * use the normal cursor encoding, which shells and the agent CLIs accept.
 */
export const REMOTE_KEYS = {
  enter: "\r",
  escape: "\x1b",
  tab: "\t",
  "shift-tab": "\x1b[Z",
  backspace: "\x7f",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  home: "\x1b[H",
  end: "\x1b[F",
  "page-up": "\x1b[5~",
  "page-down": "\x1b[6~",
  "ctrl-a": "\x01",
  "ctrl-c": "\x03",
  "ctrl-d": "\x04",
  "ctrl-e": "\x05",
  "ctrl-k": "\x0b",
  "ctrl-l": "\x0c",
  "ctrl-r": "\x12",
  "ctrl-u": "\x15",
  "ctrl-w": "\x17",
  "ctrl-z": "\x1a",
} as const;

export type RemoteKey = keyof typeof REMOTE_KEYS;

export const REMOTE_INPUT_MAX_CHARS = 4000;

export type RemoteInputPayload = {
  leafId: number;
  /** Typed as is; one line, no control characters. */
  text?: string;
  /** Press Enter after the text. */
  submit?: boolean;
  key?: RemoteKey;
};

export type RemoteInputResult = { leafId: number; tabId: number };

export type RemoteAgent = {
  leafId: number;
  tabId: number;
  agent: string;
  harness: string;
  status: "working" | "waiting";
  /** Why it waits, when its hook said: permission, question or idle. */
  reason: string | null;
  startedAt: number;
  lastActivityAt: number;
  attentionSince: number | null;
  name: string | null;
  recap: string | null;
  pendingQuestion: string | null;
  lastReply: string | null;
  tasks: { kind: string; label: string }[];
  prs: { number: number; url: string }[];
};

export type RemoteAgentsResult = { agents: RemoteAgent[] };

export type RemoteHello = {
  ok: true;
  desktopName: string;
  version: string;
  protocol: number;
  device: { id: string; name: string; write: boolean };
};

const KEY_NAMES: ReadonlySet<string> = new Set(Object.keys(REMOTE_KEYS));

export function isRemoteKey(value: unknown): value is RemoteKey {
  return typeof value === "string" && KEY_NAMES.has(value);
}
