export const TERAX_COMMAND_IDS = [
  "app.snapshot",
  "app.commands",
  "app.buildInfo",
  "app.capture",
  "sidebar.show",
  "sidebar.hide",
  "tab.openFile",
  "preview.open",
  "mermaid.open",
  "mermaid.update",
  "graphx.open",
  "graphx.read",
  "graphx.update",
  "graphx.place",

  "tab.focus",
  "tab.close",
  "tab.rename",
  "tab.resetTitle",
  "tab.setColor",
  "tab.move",
  "tab.setPinned",
  "git.diff.open",
  "git.history.open",
  "git.commitFile.open",
  "search.content",
  "settings.open",
  "agent-monitor.show",
  "agent-monitor.hide",
  "agent-monitor.toggle",
  "notes.show",
  "notes.hide",
  "notes.toggle",
  "notes.detach",
  "notes.attach",
  "notes.add",
  "notes.remove",
  "notes.update",
  "notes.list",
  "tasks.show",
  "tasks.hide",
  "tasks.toggle",
  "history.show",
  "history.hide",
  "history.toggle",
  "tasks.openEditor",
  "tasks.list",
  "tasks.add",
  "tasks.update",
  "tasks.clone",
  "tasks.reseed",
  "tasks.remove",
  "tasks.run",
  "tasks.setEnabled",
  "tasks.pauseAll",
  "tasks.resumeAll",
  "tasks.wake",
  "tts.status",
  "tts.start",
  "tts.stop",
  "tts.install",
  "tts.download",
  "tts.voices",
  "tts.speak",
  "tts.stopSpeaking",
  "dictation.status",
  "dictation.install",
  "dictation.start",
  "dictation.stop",
  "dictation.transcribe",
  "terminal.list",
  "terminal.read",
  "terminal.open",
  "terminal.split",
  "terminal.focus",
  "terminal.close",
  "terminal.send",
  "space.list",
  "space.focus",
  "tab.moveToSpace",
  "watch.list",
  "watch.read",
  "watch.add",
  "watch.update",
  "watch.remove",
  "watch.setEnabled",
  "watch.run",
  "chat.layout",
  "git.compare.open",
  "reader.open",
  "reader.list",
  "reader.state",
  "reader.control",
  "reader.mark",
  "reader.export",
  "reader.dock",
  "reader.delete",
  "reader.generate",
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
  "app.guide",
  "palette.list",
  "palette.run",
  "sketch.list",
  "sketch.read",
  "sketch.open",
  "sketch.import",
  "sketch.convert",
  "sketch.detach",
  "sketch.inspect",
  "sketch.export",
  "sketch.exportFile",
  "sketch.edit",
  "sketch.library",
  "sketch.copies",
  "sketch.restore",
  "sketch.recordings",
  "sketch.recording",
  "graphx.convert",
  "graphx.applyText",
  "graphx.patch",
  "theme.list",
  "theme.set",
  "remote.status",
  "remote.peers",
  "remote.focusPeer",
  "chat.state",
  "chat.send",
  "chat.new",
  "chat.switch",
  "chat.stop",
  "chat.configure",
  "media.inspect",
  "session.status",
  "session.save",
  "app.quit",
] as const;

export type TeraxCommandId = (typeof TERAX_COMMAND_IDS)[number];

export function isTeraxCommandId(value: unknown): value is TeraxCommandId {
  return (
    typeof value === "string" &&
    TERAX_COMMAND_IDS.includes(value as TeraxCommandId)
  );
}

/**
 * Commands that end up executing shell input. They are offered through
 * `terax_run` only, so a host posture that withholds a shell withholds them
 * by leaving that one tool out.
 */
export const TERAX_SHELL_COMMAND_IDS = [
  "terminal.open",
  "terminal.split",
  "terminal.send", // Also handles Agent Flow relays with sourceLeafId.
  "watch.add",
  "watch.update",
  "watch.setEnabled",
  "watch.run",
  "chat.send", // Hands a prompt to the Terax AI agent, which has a shell.
] as const satisfies readonly TeraxCommandId[];

export type TeraxShellCommandId = (typeof TERAX_SHELL_COMMAND_IDS)[number];

/**
 * Commands that take `callerPtyId`, the Terax terminal a call comes from: the
 * views they open go beside the tab Pi runs in. The extension fills it in
 * from `TERAX_PTY_ID` unless the payload names one.
 */
export const TERAX_CALLER_PTY_COMMAND_IDS = [
  "tab.openFile",
  "preview.open",
  "mermaid.open",
  "graphx.open",
  "graphx.convert",
  "sketch.open",
  "reader.open",
] as const satisfies readonly TeraxCommandId[];

export function withCallerPty(
  command: string,
  payload: unknown,
  env: Readonly<Record<string, string | undefined>>,
): unknown {
  if (!(TERAX_CALLER_PTY_COMMAND_IDS as readonly string[]).includes(command))
    return payload;
  const raw = env.TERAX_PTY_ID?.trim();
  if (!raw || !/^\d{1,15}$/.test(raw)) return payload;
  const callerPtyId = Number(raw);
  if (payload === undefined || payload === null) return { callerPtyId };
  if (typeof payload !== "object" || Array.isArray(payload)) return payload;
  if ("callerPtyId" in payload) return payload;
  return { ...payload, callerPtyId };
}

const SHELL_ONLY_WITH_COMMAND: readonly string[] = [
  "terminal.open",
  "terminal.split",
];

export function isTeraxShellCommandId(
  value: unknown,
): value is TeraxShellCommandId {
  return (
    typeof value === "string" &&
    (TERAX_SHELL_COMMAND_IDS as readonly string[]).includes(value)
  );
}

/** Opening or splitting a terminal runs nothing unless it carries a command. */
export function teraxCommandRunsShell(
  command: string,
  payload: unknown,
): boolean {
  if (!isTeraxShellCommandId(command)) return false;
  if (!SHELL_ONLY_WITH_COMMAND.includes(command)) return true;
  return (
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { command?: unknown }).command === "string"
  );
}
