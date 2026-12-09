import type { CommandResult } from "@/modules/commands";
import type { Tab } from "@/modules/tabs";
import { hasLeaf } from "@/modules/terminal/lib/panes";
import {
  fail,
  invalid,
  payloadObject,
  type RemoteHandlers,
} from "./commandKit";
import {
  type RemoteTerminalAttachResult,
  type RemoteTerminalStartResult,
  remoteNotStartedMessage,
} from "./protocol";

/**
 * The remote gate for registry writes, which any device with Can type may
 * send (a desktop peer, docs/remote-peers.md, or a phone): attach a pane to
 * replicate its terminal, open, split, close, focus, rename and colour
 * terminals and tabs, and open an empty drawing. Every command acts only on
 * what `remote.tabs` shows a device: public terminal tabs. Registry writes are
 * checked here and then run by the registry itself; a shell command is never
 * carried along.
 */
export type PeerCommandDeps = {
  getTabs: () => readonly Tab[];
  isMounted: (leafId: number) => boolean;
  /** The engine session behind a started pane and its grid. */
  engineOf: (
    leafId: number,
  ) => { session: number; cols: number; rows: number } | null;
  callRegistry: (id: string, payload: unknown) => Promise<CommandResult>;
  /** Spawns a restored tab's shells where it sits, without focusing it. */
  warmTab: (tabId: number) => void;
};

type TerminalTab = Extract<Tab, { kind: "terminal" }>;

const TITLE_MAX_CHARS = 80;
const CWD_MAX_CHARS = 4096;

function id(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    invalid(`${name} must be an id`);
  return value;
}

function only(payload: Record<string, unknown>, keys: readonly string[]) {
  for (const key of Object.keys(payload))
    if (!keys.includes(key))
      invalid(
        key === "command"
          ? "A remote device cannot run a command this way; type it instead"
          : `Unexpected field ${key}`,
      );
}

function paneTab(tabs: readonly Tab[], leafId: number): TerminalTab {
  const tab = tabs.find(
    (t): t is TerminalTab =>
      t.kind === "terminal" && hasLeaf(t.paneTree, leafId),
  );
  if (!tab) fail("command_failed", `Terminal pane ${leafId} not found`);
  if (tab.private) fail("command_failed", `Terminal pane ${leafId} is private`);
  return tab;
}

/** A tab a device can see; anything else reads as missing. */
function visibleTab(tabs: readonly Tab[], tabId: number): TerminalTab {
  const tab = tabs.find((t) => t.id === tabId);
  if (tab?.kind !== "terminal" || tab.private)
    fail("command_failed", `Tab ${tabId} not found`);
  return tab;
}

export function createPeerHandlers(deps: PeerCommandDeps): RemoteHandlers {
  async function forward(command: string, payload: unknown): Promise<unknown> {
    const result = await deps.callRegistry(command, payload);
    if (!result.ok) throw result.error;
    return result.value;
  }

  function attach(payload: unknown): RemoteTerminalAttachResult {
    const body = payloadObject(payload);
    only(body, ["leafId"]);
    const leafId = id(body.leafId, "leafId");
    const tab = paneTab(deps.getTabs(), leafId);
    if (tab.cold || !deps.isMounted(leafId))
      fail("command_failed", remoteNotStartedMessage(leafId));
    const engine = deps.engineOf(leafId);
    // Mounted but still spawning: as good as not started for a client, which
    // waits and attaches again.
    if (!engine) fail("command_failed", remoteNotStartedMessage(leafId));
    return {
      leafId,
      tabId: tab.id,
      session: engine.session,
      cols: engine.cols,
      rows: engine.rows,
    };
  }

  /**
   * Starts the shells of a restored tab nobody opened since, so a client can
   * attach to it, without switching the desktop to that tab.
   */
  function start(payload: unknown): RemoteTerminalStartResult {
    const body = payloadObject(payload);
    only(body, ["leafId"]);
    const leafId = id(body.leafId, "leafId");
    const tab = paneTab(deps.getTabs(), leafId);
    if (!tab.cold) return { leafId, tabId: tab.id, started: false };
    deps.warmTab(tab.id);
    return { leafId, tabId: tab.id, started: true };
  }

  return {
    "remote.terminal.attach": attach,
    "remote.terminal.start": start,

    "terminal.open": (payload) => {
      const body = payloadObject(payload);
      only(body, ["cwd", "title"]);
      const { cwd, title } = body;
      if (
        cwd !== undefined &&
        (typeof cwd !== "string" || cwd.length > CWD_MAX_CHARS)
      )
        invalid("cwd must be a path");
      if (
        title !== undefined &&
        (typeof title !== "string" ||
          title.trim().length === 0 ||
          title.length > TITLE_MAX_CHARS)
      )
        invalid(`title must be 1 to ${TITLE_MAX_CHARS} characters`);
      return forward("terminal.open", {
        ...(cwd !== undefined ? { cwd } : {}),
        ...(title !== undefined ? { title } : {}),
      });
    },

    "terminal.split": (payload) => {
      const body = payloadObject(payload);
      only(body, ["leafId", "direction"]);
      const leafId = id(body.leafId, "leafId");
      paneTab(deps.getTabs(), leafId);
      return forward("terminal.split", {
        leafId,
        direction: body.direction,
      });
    },

    "terminal.close": (payload) => {
      const body = payloadObject(payload);
      only(body, ["leafId"]);
      const leafId = id(body.leafId, "leafId");
      paneTab(deps.getTabs(), leafId);
      return forward("terminal.close", { leafId });
    },

    "tab.close": (payload) => {
      const body = payloadObject(payload);
      only(body, ["tabId"]);
      // Required here: the registry's default is whatever tab is active.
      const tabId = id(body.tabId, "tabId");
      visibleTab(deps.getTabs(), tabId);
      return forward("tab.close", { tabId });
    },

    "tab.focus": (payload) => {
      const body = payloadObject(payload);
      only(body, ["tabId"]);
      const tabId = id(body.tabId, "tabId");
      visibleTab(deps.getTabs(), tabId);
      return forward("tab.focus", { tabId });
    },

    "tab.rename": (payload) => {
      const body = payloadObject(payload);
      only(body, ["tabId", "title"]);
      const tabId = id(body.tabId, "tabId");
      visibleTab(deps.getTabs(), tabId);
      return forward("tab.rename", { tabId, title: body.title });
    },

    // A new, empty drawing: a title at most, never a source to draw. It opens
    // as its own tab, since the phone shows one tab and opens it right away.
    "sketch.open": (payload) => {
      const body = payloadObject(payload);
      only(body, ["title"]);
      const { title } = body;
      if (
        title !== undefined &&
        (typeof title !== "string" ||
          title.trim().length === 0 ||
          title.length > TITLE_MAX_CHARS)
      )
        invalid(`title must be 1 to ${TITLE_MAX_CHARS} characters`);
      return forward(
        "sketch.open",
        title !== undefined
          ? { title: title.trim(), open: "tab" }
          : { open: "tab" },
      );
    },

    "tab.setColor": (payload) => {
      const body = payloadObject(payload);
      only(body, ["tabId", "color"]);
      const tabId = id(body.tabId, "tabId");
      visibleTab(deps.getTabs(), tabId);
      return forward("tab.setColor", { tabId, color: body.color });
    },
  };
}
