import { afterEach, describe, expect, it, vi } from "vitest";
import { COMMAND_IDS } from "@/modules/commands";
import { setInAppCommandRegistry } from "@/modules/commands/lib/inApp";
import { appCommandNeedsApproval, buildAppTools } from "./app";

afterEach(() => setInAppCommandRegistry(null));

const opts = { toolCallId: "t", messages: [] } as never;

describe("appCommandNeedsApproval", () => {
  it("asks before scheduling agents, installing software or deleting data", () => {
    for (const id of ["tasks.add", "tasks.run", "tasks.wake", "tts.install", "notes.remove", "tab.close", "reader.delete"]) {
      expect(appCommandNeedsApproval(id), id).toBe(true);
    }
  });

  it("lets navigation and reads through", () => {
    for (const id of ["app.snapshot", "app.commands", "app.guide", "palette.list", "palette.run", "tab.focus", "notes.show", "preview.open", "search.content", "sketch.open", "theme.set"]) {
      expect(appCommandNeedsApproval(id), id).toBe(false);
    }
  });

  it("only names real registry commands", () => {
    const risky = COMMAND_IDS.filter((id) => appCommandNeedsApproval(id));
    expect(risky.length).toBe(33);
    expect(risky).toEqual(expect.arrayContaining([
      "git.stage", "git.unstage", "git.commit", "git.push", "space.create", "space.remove",
      "chat.send", "sketch.exportFile", "app.quit",
    ]));
  });

  it("asks before anything that runs shell input or ends a shell", () => {
    for (const id of ["terminal.send", "terminal.close", "watch.add", "watch.run"]) {
      expect(appCommandNeedsApproval(id, {}), id).toBe(true);
    }
    expect(appCommandNeedsApproval("terminal.open", { command: "pnpm dev" })).toBe(true);
    expect(appCommandNeedsApproval("terminal.split", { leafId: 1, command: "ls" })).toBe(true);
  });

  it("lets terminals be listed, read, focused and opened empty without asking", () => {
    for (const id of ["terminal.list", "terminal.read", "terminal.focus", "space.focus", "watch.list"]) {
      expect(appCommandNeedsApproval(id, {}), id).toBe(false);
    }
    expect(appCommandNeedsApproval("terminal.open", { cwd: "/repo" })).toBe(false);
    expect(appCommandNeedsApproval("terminal.split", { leafId: 1, direction: "right" })).toBe(false);
  });
});

describe("buildAppTools", () => {
  it("dispatches through the live registry and returns its result", async () => {
    const call = vi.fn(async () => ({ ok: true as const, value: { tabId: 3 } }));
    setInAppCommandRegistry({ call });
    const tools = buildAppTools();
    const out = await tools.terax_app_command.execute?.(
      { command: "tab.focus", payload: { tabId: 3 } },
      opts,
    );
    expect(call).toHaveBeenCalledWith({ id: "tab.focus", payload: { tabId: 3 } });
    expect(out).toEqual({ ok: true, value: { tabId: 3 } });
  });

  it("reports a registry error instead of throwing", async () => {
    setInAppCommandRegistry({
      call: async () => ({ ok: false as const, error: { code: "invalid_payload" as const, message: "tabId required" } }),
    });
    const out = await buildAppTools().terax_app_state.execute?.({}, opts);
    expect(out).toEqual({ ok: false, error: { code: "invalid_payload", message: "tabId required" } });
  });

  it("explains when the window has not published its registry yet", async () => {
    const out = await buildAppTools().terax_app_state.execute?.({}, opts);
    expect(out).toMatchObject({ ok: false, error: { code: "internal_error" } });
  });
});
