export const WORKSPACE_COMMAND_IDS = [
  "tab.link",
  "tab.unlink",
  "tab.resizeLinked",
  "agent-flow.show",
  "agent-flow.filter",
  "agent-flow.replay",
  "chat.attachFile",
  "chat.responses",
  "chat.readResponse",
  "space.create",
  "space.rename",
  "space.remove",
  "git.status",
  "git.stage",
  "git.unstage",
  "git.commit",
  "git.push",
] as const;

export type WorkspaceCommandPayloads = {
  "tab.link": { tabId: number; partnerTabId: number };
  "tab.unlink": { tabId: number };
  "tab.resizeLinked": { tabId: number; percent: number };
  "agent-flow.show": { placement?: "tab" | "window" };
  "agent-flow.filter": { scope: "active" | "all"; tabId?: number; leafId?: number };
  "agent-flow.replay": { op: "play" | "pause" | "live" | "seek"; at?: number };
  "chat.attachFile": { path: string };
  "chat.responses": undefined;
  "chat.readResponse": { messageId?: string; voiceId?: string };
  "space.create": { name: string; root?: string };
  "space.rename": { spaceId: string; name: string };
  "space.remove": { spaceId: string };
  "git.status": { repoRoot: string; offset?: number };
  "git.stage": { repoRoot: string; path: string };
  "git.unstage": { repoRoot: string; path: string };
  "git.commit": { repoRoot: string; message: string };
  "git.push": { repoRoot: string };
};

export type WorkspaceCommandId = (typeof WORKSPACE_COMMAND_IDS)[number];
export type WorkspaceCommandHandlers = {
  [Id in WorkspaceCommandId]: (payload: WorkspaceCommandPayloads[Id]) => unknown;
};

export const WORKSPACE_COMMAND_SPECS = {
  "tab.link": {
    description: "Link two eligible tabs in one space and open their side-by-side view.",
    params: [
      { name: "tabId", type: "integer", required: true, description: "Tab ID from the app snapshot.", min: 0 },
      { name: "partnerTabId", type: "integer", required: true, description: "ID of the second tab in the same space.", min: 0 },
    ],
  },
  "tab.unlink": {
    description: "Separate linked tabs, keeping both tabs open.",
    params: [
      { name: "tabId", type: "integer", required: true, description: "Tab ID from the app snapshot.", min: 0 },
    ],
  },
  "tab.resizeLinked": {
    description: "Set the left side of a linked pair to 20–80 percent.",
    params: [
      { name: "tabId", type: "integer", required: true, description: "Tab ID from the app snapshot.", min: 0 },
      { name: "percent", type: "integer", required: true, description: "Width of the left pane as a percentage.", min: 20, max: 80 },
    ],
  },
  "agent-flow.show": {
    description: "Open Agent Flow in a tab or a separate window. Defaults to a tab.",
    params: [
      { name: "placement", type: "enum", required: false, description: "Show Agent Flow in a tab or a separate window.", values: ["tab","window"] },
    ],
  },
  "agent-flow.filter": {
    description: "Set the Agent Flow session scope and optionally show only a public terminal tab or shell. Omit both ids for all sources.",
    params: [
      { name: "scope", type: "enum", required: true, description: "Show active or all recorded sessions.", values: ["active","all"] },
      { name: "tabId", type: "integer", required: false, description: "Tab ID from the app snapshot.", min: 0 },
      { name: "leafId", type: "integer", required: false, description: "Public terminal pane ID from terminal.list.", min: 0 },
    ],
  },
  "agent-flow.replay": {
    description: "Play or pause Agent Flow replay, seek to a Unix timestamp in milliseconds, or return to live activity.",
    params: [
      { name: "op", type: "enum", required: true, description: "Playback operation.", values: ["play","pause","live","seek"] },
      { name: "at", type: "integer", required: false, description: "Unix timestamp in milliseconds, required for seek.", min: 0, max: 8640000000000000 },
    ],
  },
  "chat.attachFile": {
    description: "Attach an authorized local image or UTF-8 file to the active chat draft without sending it.",
    params: [
      { name: "path", type: "string", required: true, description: "Chat: authorized file path. Git: path relative to the worktree root.", maxLength: 4096, nonEmpty: true, typed: true },
    ],
  },
  "chat.responses": {
    description: "List the active Terax AI chat's completed response IDs for Read here, without returning message contents.",
    params: [],
  },
  "chat.readResponse": {
    description: "Play a completed response in the active Terax AI chat. Omit messageId for the latest response.",
    params: [
      { name: "messageId", type: "string", required: false, description: "Completed response ID from chat.responses.", maxLength: 256, nonEmpty: true, typed: true },
      { name: "voiceId", type: "string", required: false, description: "Optional voice ID from tts.voices.", maxLength: 120, nonEmpty: true, typed: true },
    ],
  },
  "space.create": {
    description: "Create and switch to a space with a terminal, optionally in an authorized directory.",
    params: [
      { name: "name", type: "string", required: true, description: "Space name.", maxLength: 120, nonEmpty: true, typed: true },
      { name: "root", type: "string", required: false, description: "Authorized directory for the new space.", maxLength: 4096, nonEmpty: true, typed: true },
    ],
  },
  "space.rename": {
    description: "Rename an existing space.",
    params: [
      { name: "spaceId", type: "string", required: true, description: "Space ID from space.list.", maxLength: 120, nonEmpty: true, typed: true },
      { name: "name", type: "string", required: true, description: "Space name.", maxLength: 120, nonEmpty: true, typed: true },
    ],
  },
  "space.remove": {
    description: "Remove a space and close its tabs. Spaces with private terminals cannot be removed by an agent.",
    params: [
      { name: "spaceId", type: "string", required: true, description: "Space ID from space.list.", maxLength: 120, nonEmpty: true, typed: true },
    ],
  },
  "git.status": {
    description: "Read staged, unstaged and untracked paths in an authorized Git worktree.",
    params: [
      { name: "repoRoot", type: "string", required: true, description: "Authorized Git repository or worktree directory.", maxLength: 4096, nonEmpty: true, typed: true },
      { name: "offset", type: "integer", required: false, description: "Start at the last page's nextOffset.", min: 0 },
    ],
  },
  "git.stage": {
    description: "Stage an explicit path relative to the Git worktree root.",
    params: [
      { name: "repoRoot", type: "string", required: true, description: "Authorized Git repository or worktree directory.", maxLength: 4096, nonEmpty: true, typed: true },
      { name: "path", type: "string", required: true, description: "Chat: authorized file path. Git: path relative to the worktree root.", maxLength: 4096, nonEmpty: true, typed: true },
    ],
  },
  "git.unstage": {
    description: "Unstage an explicit path while keeping the working file.",
    params: [
      { name: "repoRoot", type: "string", required: true, description: "Authorized Git repository or worktree directory.", maxLength: 4096, nonEmpty: true, typed: true },
      { name: "path", type: "string", required: true, description: "Chat: authorized file path. Git: path relative to the worktree root.", maxLength: 4096, nonEmpty: true, typed: true },
    ],
  },
  "git.commit": {
    description: "Create a commit from the existing Git index and a message.",
    params: [
      { name: "repoRoot", type: "string", required: true, description: "Authorized Git repository or worktree directory.", maxLength: 4096, nonEmpty: true, typed: true },
      { name: "message", type: "string", required: true, description: "Commit message.", maxLength: 4096, nonEmpty: true },
    ],
  },
  "git.push": {
    description: "Push committed changes with the repository's existing upstream rules and no force.",
    params: [
      { name: "repoRoot", type: "string", required: true, description: "Authorized Git repository or worktree directory.", maxLength: 4096, nonEmpty: true, typed: true },
    ],
  },
} as const;
