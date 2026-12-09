/**
 * What crosses the remote bridge, shared by the desktop that answers and the
 * page a phone loads. Pure types and tables: nothing here imports the app.
 */

export const REMOTE_COMMAND_EVENT = "terax:remote-command";

/**
 * Commands of the app's own registry a paired device may send. The tab and
 * terminal writes (docs/remote-peers.md) pass the webview's remote gate
 * first, which refuses private and non-terminal tabs and shell commands.
 * `sketch.open` opens an empty drawing, with at most a title.
 */
export const REMOTE_REGISTRY_COMMANDS = [
  "terminal.list",
  "terminal.read",
  "space.list",
  "terminal.focus",
  "terminal.open",
  "terminal.split",
  "terminal.close",
  "tab.close",
  "tab.focus",
  "tab.rename",
  "tab.setColor",
  "sketch.open",
] as const;

/** Registry commands that reach the registry only through the remote gate. */
export const REMOTE_GATED_REGISTRY_COMMANDS = [
  "terminal.open",
  "terminal.split",
  "terminal.close",
  "tab.close",
  "tab.focus",
  "tab.rename",
  "tab.setColor",
  "sketch.open",
] as const satisfies readonly (typeof REMOTE_REGISTRY_COMMANDS)[number][];

/** Commands that exist only for the remote bridge. */
export const REMOTE_ONLY_COMMANDS = [
  "remote.agents",
  "remote.terminal.input",
  "remote.flow.snapshot",
  "remote.flow.trace",
  "remote.terminal.read",
  "remote.tabs",
  "remote.chat.state",
  "remote.chat.send",
  "remote.chat.configure",
  "remote.chat.approve",
  "remote.chat.stop",
  "remote.chat.new",
  "remote.chat.switch",
  "remote.chat.rename",
  "remote.chat.delete",
  "remote.voice.transcribe",
  "remote.voice.speak",
  "remote.reader.list",
  "remote.reader.open",
  "remote.reader.document",
  "remote.reader.prepare",
  "remote.reader.progress",
  "remote.reader.delete",
  "remote.terminal.attach",
  "remote.terminal.start",
  "remote.terminal.paste",
  "remote.tab.view",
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
  "terminal.open",
  "terminal.split",
  "terminal.close",
  "tab.close",
  "tab.focus",
  "tab.rename",
  "tab.setColor",
  // Opens an empty drawing tab on the desktop.
  "sketch.open",
  "remote.terminal.input",
  // Unredacted, unlike terminal.read: replicating a pane needs Can type.
  "remote.terminal.attach",
  // Starts a shell on the desktop.
  "remote.terminal.start",
  "remote.chat.send",
  "remote.chat.configure",
  "remote.chat.approve",
  "remote.chat.stop",
  "remote.chat.new",
  "remote.chat.switch",
  "remote.chat.rename",
  "remote.chat.delete",
  "remote.voice.transcribe",
  "remote.reader.open",
  "remote.reader.prepare",
  "remote.reader.progress",
  "remote.reader.delete",
  "remote.terminal.paste",
];

/* ------------------------------------------------------------------------ */
/* Binary transfers. The JSON command route stays capped at 64 KiB; images  */
/* and audio travel on their own routes, with the same bearer token.        */
/*                                                                          */
/*   POST /api/upload            raw body, Content-Type image/png|jpeg|webp */
/*                               |gif or audio/wav, at most 16 MiB; needs a  */
/*                               write device. Answers RemoteUpload.        */
/*                               With X-Terax-File-Name (percent-encoded)   */
/*                               any type is kept under that name, for      */
/*                               remote.terminal.paste.                     */
/*   GET  /api/media/<mediaId>   audio/wav the desktop rendered for the     */
/*                               phone (remote.voice.speak).                */
/*   GET  /api/reader/<docId>/<voiceKey>/<segmentKey>.wav                   */
/*                               one Reader segment, straight from the      */
/*                               Reader store; 404 until it is generated.   */
/*                                                                          */
/* Ids are 32 lowercase hex chars; Reader ids and keys are checked by Rust  */
/* against [A-Za-z0-9_-]{1,96} before any path is built.                    */
/* ------------------------------------------------------------------------ */

export const REMOTE_UPLOAD_MAX_BYTES = 16 * 1024 * 1024;

export type RemoteUpload = {
  uploadId: string;
  mime: string;
  bytes: number;
  /** The name the desktop kept a terminal file under. */
  name?: string;
};

/** Makes an upload a named file of any type, for a terminal. */
export const REMOTE_FILE_NAME_HEADER = "X-Terax-File-Name";

export const REMOTE_PASTE_MAX_FILES = 10;

/**
 * remote.terminal.paste: uploaded files pasted into a pane as shell-quoted
 * paths, the way dropping files on a desktop terminal does. Agent CLIs take
 * an image path pasted this way as an attached image.
 */
export type RemotePastePayload = { leafId: number; uploads: string[] };

/* ----------------------------- Tabs (remote.tabs) ----------------------- */

export type RemotePaneLayout =
  | { kind: "leaf"; leafId: number }
  | { kind: "split"; dir: "row" | "col"; children: RemotePaneLayout[] };

export type RemoteTabPane = {
  leafId: number;
  title: string;
  cwd: string | null;
  started: boolean;
  focused: boolean;
  agent: {
    agent: string;
    harness: string;
    status: "working" | "waiting";
    reason: string | null;
    pendingQuestion: string | null;
  } | null;
};

export type RemoteTab = {
  tabId: number;
  spaceId: string;
  title: string;
  /** Hex colour of the tab, from TAB_COLOR_CSS, or null. */
  color: string | null;
  active: boolean;
  layout: RemotePaneLayout;
  panes: RemoteTabPane[];
};

export type RemoteTabsResult = {
  spaces: { id: string; name: string; color: string | null; active: boolean }[];
  tabs: RemoteTab[];
  privateTerminals: number;
  /** Drawings and diagrams, shown read-only; absent from older desktops. */
  views?: RemoteViewTab[];
};

/* ------------------ Drawings and diagrams (remote.tab.view) ------------- */

/** Tabs the phone shows read-only, beside the terminals. */
export const REMOTE_VIEW_KINDS = ["sketch", "mermaid", "graphx"] as const;
export type RemoteViewKind = (typeof REMOTE_VIEW_KINDS)[number];

export type RemoteViewTab = {
  tabId: number;
  spaceId: string;
  kind: RemoteViewKind;
  title: string;
  color: string | null;
  active: boolean;
  /** The text a GraphX tab was converted from, when it was. */
  origin: "mermaid" | "plantuml" | null;
};

/**
 * remote.tab.view: what a drawing or diagram tab shows now. `since` is the
 * `version` the phone already has: the answer is then `unchanged` without a
 * render. `dark` renders a drawing or Mermaid diagram for a dark screen.
 */
export type RemoteTabViewPayload = {
  tabId: number;
  since?: string;
  dark?: boolean;
};

/** A rendered picture: SVG, or PNG when the SVG would be too large. */
export type RemoteViewImage = {
  mime: "image/svg+xml" | "image/png";
  /** Base64 of the file. */
  data: string;
  width: number;
  height: number;
};

type RemoteTabViewBase = {
  tabId: number;
  kind: RemoteViewKind;
  title: string;
  /** Changes whenever what the tab shows changes. */
  version: string;
};

export type RemoteTabView =
  | (RemoteTabViewBase & { unchanged: true })
  | (RemoteTabViewBase & {
      kind: "sketch" | "mermaid";
      /** Null for a drawing with nothing on it yet. */
      image: RemoteViewImage | null;
      /** The PNG was drawn smaller than the drawing to fit the size cap. */
      reduced?: boolean;
    })
  | (RemoteTabViewBase & {
      kind: "graphx";
      /** The GraphX document as the desktop's GraphX tab validated it, JSON;
       *  drawn on the phone by the desktop's own sandboxed GraphX frame
       *  (`/graphx/index.html`). */
      spec: string;
    });

/** The largest picture remote.tab.view sends, before base64. */
export const REMOTE_VIEW_MAX_BYTES = 4 * 1024 * 1024;
/** The largest GraphX document it sends (the desktop's own cap is 48 KiB). */
export const REMOTE_VIEW_MAX_SPEC_CHARS = 256 * 1024;
/**
 * Static files of the GraphX frame the bridge serves without a token, as it
 * serves the page's own assets: `GET /graphx/<file>`.
 */
export const REMOTE_GRAPHX_FILES = [
  "index.html",
  "frame.js",
  "engine.js",
] as const;

/* ------------------------- Pi-Terax chat (remote.chat.*) ---------------- */

/**
 * What the phone draws of a message. Text is Markdown as the model wrote it
 * (GFM: tables, task lists, fenced code); the page renders it.
 */
export type RemoteChatPart =
  | { type: "text"; text: string }
  /** The model's visible reasoning, shown collapsed. */
  | { type: "reasoning"; text: string }
  | { type: "image"; mediaType: string }
  /** Any other attachment: a PDF, a text file. */
  | { type: "file"; mediaType: string; name: string | null }
  /** A web source the reply cites; only http(s) URLs are sent. */
  | { type: "source"; url: string; title: string | null }
  | {
      type: "tool";
      name: string;
      state: string;
      /** Set while the tool waits for the user. */
      approvalId: string | null;
      summary: string | null;
      /** The tool's error, when its state is output-error. */
      error?: string | null;
    };

export type RemoteChatMessage = {
  id: string;
  role: "user" | "assistant";
  parts: RemoteChatPart[];
};

export type RemoteChatState = {
  sessions: { id: string; title: string; updatedAt: number }[];
  sessionId: string | null;
  /** The newest messages of the session, oldest first (at most 60). */
  messages: RemoteChatMessage[];
  status: "idle" | "thinking" | "streaming" | "awaiting-approval" | "error";
  error: string | null;
  agents: { id: string; name: string; description: string }[];
  agentId: string | null;
  models: { id: string; label: string; provider: string }[];
  modelId: string;
};

/** remote.chat.state */
export type RemoteChatStatePayload = { sessionId?: string };
/** remote.chat.send: text plus images uploaded through /api/upload. */
export type RemoteChatSendPayload = {
  sessionId?: string;
  text: string;
  uploads?: string[];
};
/** remote.chat.configure */
export type RemoteChatConfigurePayload = { agentId?: string; modelId?: string };
/** remote.chat.approve */
export type RemoteChatApprovePayload = {
  approvalId: string;
  approved: boolean;
};
/** remote.chat.new answers { sessionId }; remote.chat.stop answers {}. */
/**
 * remote.chat.switch makes a conversation the desktop's open one;
 * remote.chat.delete removes it with its messages. Both answer
 * RemoteChatSessionResult, the conversation open afterwards (deleting the
 * last one leaves a new, empty one).
 */
export type RemoteChatSessionPayload = { sessionId: string };
export type RemoteChatSessionResult = { sessionId: string | null };
/** remote.chat.rename answers {}. */
export type RemoteChatRenamePayload = { sessionId: string; title: string };

/* ------------------------------- Voice ---------------------------------- */

/** remote.voice.transcribe: an audio/wav upload, transcribed on the desktop. */
export type RemoteTranscribePayload = { uploadId: string; language?: string };
export type RemoteTranscribeResult = { text: string; audioMs: number };

/** remote.voice.speak: rendered with the desktop's voice, never played there. */
export type RemoteSpeakPayload = { text: string; voiceId?: string };
export type RemoteSpeakResult = {
  mediaId: string;
  durationMs: number;
  /** Set when only the start of a long text was rendered in time. */
  truncated?: boolean;
};

/* ------------------------------- Reader --------------------------------- */

export type RemoteReaderSummary = {
  docId: string;
  title: string;
  updatedAt: number;
  /** Where the reader left off, by segment. */
  segmentIndex: number;
  segments: number;
};

export type RemoteReaderListResult = { documents: RemoteReaderSummary[] };

/** remote.reader.open: a new reading from text (e.g. a chat reply). */
export type RemoteReaderOpenPayload = { text: string; title?: string };
export type RemoteReaderOpenResult = { docId: string };

export type RemoteReaderDocument = {
  docId: string;
  title: string;
  voiceKey: string;
  speed: number;
  segmentIndex: number;
  segments: { index: number; text: string; key: string; ready: boolean }[];
  marks: { segmentIndex: number; label: string | null }[];
};

/** remote.reader.prepare: render segments [from, from + count) ahead. */
export type RemoteReaderPreparePayload = {
  docId: string;
  from: number;
  count: number;
};
export type RemoteReaderPrepareResult = { ready: number[] };

/** remote.reader.progress: remember the position, optionally add a mark. */
export type RemoteReaderProgressPayload = {
  docId: string;
  segmentIndex: number;
  mark?: { label?: string };
};

/** remote.reader.delete: removes a reading and its audio; answers {}. */
export type RemoteReaderDeletePayload = { docId: string };

/* ---------------------- Desktop peers (docs/remote-peers.md) ------------ */
/*                                                                          */
/* A second Terax pairs as a device of kind "desktop" and replicates this   */
/* one's terminals: it runs its own terminal fed the bytes this terminal    */
/* parses, and sends back the bytes its own encoder produced.               */
/*                                                                          */
/*   remote.terminal.attach   JSON command (frontend), grants the session  */
/*   GET  /api/terminal/<session>/stream?after=<offset>&wait=<ms>          */
/*        [&enc=deflate]                                                   */
/*        binary, long-poll (wait <= 25000): zero or more records, each a  */
/*        u8 type, a u32 little-endian length and that many bytes (see     */
/*        RemoteStreamRecordType). `after` omitted, 0, or no longer in the */
/*        host's log (about 2 MiB) gets a snapshot first. Header           */
/*        X-Terax-Offset: the next `after`. 204 when nothing changed       */
/*        within wait; 410 when the session ended. With enc=deflate an     */
/*        answer of 1 KiB or more may come as one deflate record holding   */
/*        the others; offsets always count the records inside.             */
/*   POST /api/terminal/<session>/input   JSON RemoteTerminalInput[];      */
/*        needs Can type. The bytes are written to the PTY as typed. At    */
/*        most 256 chunks, 48 KiB decoded and a 64 KiB body per request.   */
/*        Answers {ok: true}.                                               */
/*                                                                          */
/* Both routes accept only a session this device attached, while its pane  */
/* is still public and open: 403 not_attached means attach again, 410 that  */
/* the session ended. Offsets count bytes of the record stream and only    */
/* grow; a client keeps no state but the last offset.                       */
/* ------------------------------------------------------------------------ */

export type RemoteDeviceKind = "phone" | "desktop";

/** The bridge protocol; `PROTOCOL` in server.rs (allowlistParity.test.ts). */
export const REMOTE_PROTOCOL = 1;

/**
 * Header every client sends with `GET /api/hello`: `<kind>/<version>`, for
 * example `companion-android/0.9.0-dev.33` or `desktop/0.9.0-dev.33`. The
 * host keeps the version per device; a hello without it is still answered.
 */
export const REMOTE_CLIENT_HEADER = "X-Terax-Client";
export type RemoteClientKind = "companion-android" | "desktop";

/** POST /api/pair body. `kind` defaults to "phone". */
export type RemotePairRequest = {
  code: string;
  name: string;
  clientKey: string;
  kind?: RemoteDeviceKind;
  /** The pairing app's version; absent from clients older than the exchange. */
  appVersion?: string;
};

/**
 * What every refusal for a pane that has no shell yet says, a restored tab
 * nobody opened since; `remote.terminal.start` starts it.
 */
export const REMOTE_NOT_STARTED_TEXT = "has not started yet";

export function remoteNotStartedMessage(leafId: number): string {
  return `Terminal pane ${leafId} ${REMOTE_NOT_STARTED_TEXT}`;
}

/** Whether a refusal is for a pane that has not started (see above). */
export function isRemoteNotStarted(error: unknown): boolean {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? (error as { message: unknown }).message
      : null;
  return (
    typeof message === "string" && message.includes(REMOTE_NOT_STARTED_TEXT)
  );
}

/** remote.terminal.start: starts a pane's shell without moving the desktop's focus. */
export type RemoteTerminalStartPayload = { leafId: number };
export type RemoteTerminalStartResult = {
  leafId: number;
  tabId: number;
  /** False when it was already running. */
  started: boolean;
};

/** remote.terminal.attach */
export type RemoteTerminalAttachPayload = { leafId: number };
export type RemoteTerminalAttachResult = {
  leafId: number;
  tabId: number;
  /** The engine session id on the host; only valid for the terminal routes. */
  session: number;
  cols: number;
  rows: number;
};

/** Bytes the client's replica encoded (keys, paste, focus, mouse), base64. */
export type RemoteTerminalInput = { kind: "bytes"; data: string };

/** The `u8` type of a record of `/api/terminal/<session>/stream`. */
export const RemoteStreamRecordType = {
  /** A JSON line (`RemoteStreamSnapshotHeader`), `\n`, then VT bytes that
   *  rebuild the terminal, history included, in an empty one of that size. */
  snapshot: 1,
  /** Bytes the host's terminal parsed, in order. */
  output: 2,
  /** JSON `{cols, rows}`: the host's grid changed here. */
  resize: 3,
  /** JSON `{code}`: the session ended; `code` is null when unknown. */
  exit: 4,
  /** Raw deflate of a run of the records above; only with `enc=deflate`. */
  deflate: 5,
} as const;

export type RemoteStreamSnapshotHeader = {
  cols: number;
  rows: number;
  /** The stream offset the snapshot stands for. */
  offset: number;
  /** Only the alternate screen was serialized; returning to the primary
   *  screen comes with a new snapshot. */
  alt: boolean;
};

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
/** A text of several lines (a paste) may be longer than a typed line. */
export const REMOTE_INPUT_PASTE_MAX_CHARS = 12_000;
/**
 * How long the desktop waits between the text and the Enter that submits it.
 * Agent CLIs (Claude Code, Codex) take a carriage return that arrives in the
 * same burst as the text as part of a paste, a new line, not a submit.
 */
export const REMOTE_SUBMIT_DELAY_MS = 90;

export type RemoteInputPayload = {
  leafId: number;
  /**
   * One line is typed as is. Several lines (separated by `\n`; tabs allowed)
   * go as one bracketed paste, and only to a program that turned bracketed
   * paste on, so a shell never runs them one by one. No other control
   * characters.
   */
  text?: string;
  /** Press Enter after the text, as its own key a moment later. */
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
  /** The host's app version and bridge protocol: the client compares both. */
  version: string;
  protocol: number;
  device: {
    id: string;
    name: string;
    write: boolean;
    /** Absent from desktops older than desktop peers. */
    kind?: RemoteDeviceKind;
  };
};

const KEY_NAMES: ReadonlySet<string> = new Set(Object.keys(REMOTE_KEYS));

export function isRemoteKey(value: unknown): value is RemoteKey {
  return typeof value === "string" && KEY_NAMES.has(value);
}
