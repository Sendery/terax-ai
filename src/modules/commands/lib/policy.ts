import type { CommandId } from "./registry";

/**
 * What a command may do, decided once here for every caller.
 *
 * - `read`: returns state and changes nothing the user would notice.
 * - `act`: moves, opens or edits app surfaces; reversible from the UI.
 * - `approve`: runs shell input, starts agents, installs software or deletes
 *   data. The built-in agent asks the user first; MCP marks the tool
 *   destructive; Pi offers shell-capable ones only through `terax_run`.
 *
 * The record is exhaustive on purpose: a new command does not compile until
 * someone decides which of the three it is.
 */
export type CommandPolicy = "read" | "act" | "approve";

export const COMMAND_POLICY: Record<CommandId, CommandPolicy> = {
  "app.snapshot": "read",
  "app.commands": "read",
  "app.buildInfo": "read",
  "app.capture": "read",
  "sidebar.show": "act",
  "sidebar.hide": "act",
  "tab.openFile": "act",
  "preview.open": "act",
  "mermaid.open": "act",
  "mermaid.update": "act",
  "graphx.open": "act",
  "graphx.read": "read",
  "graphx.update": "act",
  "graphx.place": "act",
  "tab.focus": "act",
  "tab.close": "approve",
  "tab.rename": "act",
  "tab.resetTitle": "act",
  "tab.setColor": "act",
  "tab.move": "act",
  "tab.setPinned": "act",
  "git.diff.open": "act",
  "git.compare.open": "act",
  "git.history.open": "act",
  "git.commitFile.open": "act",
  "search.content": "read",
  "settings.open": "act",
  "agent-monitor.show": "act",
  "agent-monitor.hide": "act",
  "agent-monitor.toggle": "act",
  "notes.show": "act",
  "notes.hide": "act",
  "notes.toggle": "act",
  "notes.detach": "act",
  "notes.attach": "act",
  "notes.add": "act",
  "notes.remove": "approve",
  "notes.update": "act",
  "notes.list": "read",
  "tasks.show": "act",
  "tasks.hide": "act",
  "tasks.toggle": "act",
  "history.show": "act",
  "history.hide": "act",
  "history.toggle": "act",
  "tasks.openEditor": "act",
  "tasks.list": "read",
  "tasks.add": "approve",
  "tasks.update": "approve",
  "tasks.clone": "approve",
  "tasks.reseed": "approve",
  "tasks.remove": "approve",
  "tasks.run": "approve",
  "tasks.setEnabled": "approve",
  "tasks.pauseAll": "approve",
  "tasks.resumeAll": "approve",
  "tasks.wake": "approve",
  "tts.status": "read",
  "tts.start": "act",
  "tts.stop": "act",
  "tts.install": "approve",
  "tts.download": "approve",
  "tts.voices": "read",
  "tts.speak": "act",
  "tts.stopSpeaking": "act",
  "dictation.status": "read",
  "dictation.install": "approve",
  "dictation.start": "act",
  "dictation.stop": "act",
  "dictation.transcribe": "approve",
  "terminal.list": "read",
  "terminal.read": "read",
  "terminal.open": "approve",
  "terminal.split": "approve",
  "terminal.focus": "act",
  "terminal.close": "approve",
  // Relay attribution changes the record, never the approval decision.
  "terminal.send": "approve",
  "space.list": "read",
  "space.focus": "act",
  "tab.moveToSpace": "act",
  "watch.list": "read",
  "watch.read": "read",
  "watch.add": "approve",
  "watch.update": "approve",
  "watch.remove": "approve",
  "watch.setEnabled": "approve",
  "watch.run": "approve",
  "chat.layout": "act",
  "reader.open": "act",
  "reader.list": "read",
  "reader.state": "read",
  "reader.control": "act",
  "reader.mark": "act",
  "reader.export": "act",
  "reader.dock": "act",
  "reader.delete": "approve",
  "reader.generate": "act",
  "tab.link": "act",
  "tab.unlink": "act",
  "tab.resizeLinked": "act",
  "agent-flow.show": "act",
  "agent-flow.filter": "act",
  "agent-flow.replay": "act",
  "chat.attachFile": "act",
  "chat.responses": "read",
  "chat.readResponse": "act",
  "space.create": "approve",
  "space.rename": "act",
  "space.remove": "approve",
  "git.status": "read",
  "git.stage": "approve",
  "git.unstage": "approve",
  "git.commit": "approve",
  "git.push": "approve",
  "app.guide": "read",
  "palette.list": "read",
  // Runs only entries the palette access table marks run; the rest name
  // their dedicated command, so approval-gated entries keep their gate.
  "palette.run": "act",
  "sketch.list": "read",
  "sketch.read": "read",
  "sketch.open": "act",
  "sketch.import": "act",
  "sketch.convert": "act",
  "sketch.detach": "act",
  "sketch.inspect": "read",
  // Writes only to Terax's private cache, like app.capture.
  "sketch.export": "read",
  // Writes, and may replace, a file the user owns.
  "sketch.exportFile": "approve",
  // On screen it is one undo step, like the other document updates.
  "sketch.edit": "act",
  "sketch.library": "read",
  "sketch.copies": "read",
  // Puts back a kept copy; what it replaces is one undo step or another copy.
  "sketch.restore": "act",
  "sketch.recordings": "read",
  "sketch.recording": "read",
  "graphx.convert": "act",
  "graphx.applyText": "act",
  "graphx.patch": "act",
  "theme.list": "read",
  "theme.set": "act",
  "remote.status": "read",
  "remote.peers": "read",
  "remote.focusPeer": "act",
  "chat.state": "read",
  "chat.send": "approve",
  "chat.new": "act",
  "chat.switch": "act",
  "chat.stop": "act",
  "chat.configure": "act",
  // Writes frames only to Terax's private cache, like sketch.export.
  "media.inspect": "read",
  "session.status": "read",
  "session.save": "act",
  "app.quit": "approve",
};

/**
 * Commands that end up executing shell input. A host that denies its agent a
 * shell must deny these too, or the app becomes the way around it.
 */
export const SHELL_COMMAND_IDS = [
  "terminal.open",
  "terminal.split",
  "terminal.send",
  "watch.add",
  "watch.update",
  "watch.setEnabled",
  "watch.run",
  // Hands a prompt to the Terax AI agent, which has a shell of its own.
  "chat.send",
] as const satisfies readonly CommandId[];

/** Opening or splitting a terminal runs nothing unless it carries a command. */
const SHELL_ONLY_WITH_COMMAND: ReadonlySet<string> = new Set([
  "terminal.open",
  "terminal.split",
]);

function carriesCommand(payload: unknown): boolean {
  return (
    typeof payload === "object" &&
    payload !== null &&
    typeof (payload as { command?: unknown }).command === "string"
  );
}

export function commandRunsShell(command: string, payload?: unknown): boolean {
  if (!(SHELL_COMMAND_IDS as readonly string[]).includes(command)) return false;
  return !SHELL_ONLY_WITH_COMMAND.has(command) || carriesCommand(payload);
}

/** Whether the built-in agent must ask before running this call. */
export function commandNeedsApproval(command: string, payload?: unknown): boolean {
  if (COMMAND_POLICY[command as CommandId] !== "approve") return false;
  return !SHELL_ONLY_WITH_COMMAND.has(command) || carriesCommand(payload);
}
