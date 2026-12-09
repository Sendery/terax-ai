/**
 * Commands over the saved session: what a relaunch will restore and how it is
 * stored, an immediate verified save, and a quit (or relaunch) that saves
 * first. Declared as data like the workspace commands.
 */

export const SESSION_COMMAND_IDS = [
  "session.status",
  "session.save",
  "app.quit",
] as const;

export type SessionCommandId = (typeof SESSION_COMMAND_IDS)[number];

export type SessionCommandPayloads = {
  "session.status": undefined;
  "session.save": undefined;
  "app.quit": { relaunch?: boolean };
};

export type SessionCommandHandlers = {
  [Id in SessionCommandId]: (payload: SessionCommandPayloads[Id]) => unknown;
};

export const SESSION_COMMAND_SPECS = {
  "session.status": {
    description:
      "Read how the session (spaces, tabs, panes and agent sessions to resume) is saved and what this launch restored: each document's path, size, last verified write and any write error, its generations (the backups a damaged file falls back to), where the last launch read it from and which files it rejected, the last save before a quit or an update, and the agent restore progress (offered, reopened, pending, failed, moved to another space).",
    params: [],
  },
  "session.save": {
    description:
      "Save the spaces, tabs and agent sessions now and verify each write by reading it back. Returns each document's result. Use it before an update or anything that could end the app.",
    params: [],
  },
  "app.quit": {
    description:
      "Quit Terax the way Cmd-Q does, saving and verifying the session first, or relaunch it the way an update does. The reply comes before the app exits. Every agent and terminal running in Terax stops with it.",
    params: [
      {
        name: "relaunch",
        type: "boolean",
        required: false,
        description: "Start Terax again after it quits, as an update does.",
      },
    ],
  },
} as const;
