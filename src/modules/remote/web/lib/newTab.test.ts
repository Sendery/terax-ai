import { NEW_TAB_KINDS, openNewTab } from "@/modules/remote/web/lib/newTab";
import { describe, expect, it, vi } from "vitest";

function apiAnswering(value: unknown) {
  return { call: vi.fn(async () => value) } as unknown as Parameters<
    typeof openNewTab
  >[0] & { call: ReturnType<typeof vi.fn> };
}

describe("openNewTab", () => {
  it("opens a terminal with no command and follows its pane", async () => {
    const api = apiAnswering({ tabId: 7, leafId: 8 });
    expect(await openNewTab(api, "terminal")).toEqual({
      kind: "terminal",
      tabId: 7,
      leafId: 8,
    });
    expect(api.call).toHaveBeenCalledWith("terminal.open", {});
  });

  it("opens an empty drawing", async () => {
    const api = apiAnswering({ tabId: 9, sketchId: "s1" });
    expect(await openNewTab(api, "drawing")).toEqual({
      kind: "drawing",
      tabId: 9,
    });
    expect(api.call).toHaveBeenCalledWith("sketch.open", {});
  });

  it("starts a new chat", async () => {
    const api = apiAnswering({ sessionId: "c1" });
    expect(await openNewTab(api, "chat")).toEqual({
      kind: "chat",
      sessionId: "c1",
    });
    expect(api.call).toHaveBeenCalledWith("remote.chat.new", {});
  });

  it("refuses an answer that names no tab", async () => {
    await expect(
      openNewTab(apiAnswering({ tabId: 1 }), "terminal"),
    ).rejects.toThrow("terminal");
    await expect(openNewTab(apiAnswering(null), "drawing")).rejects.toThrow(
      "tab",
    );
  });

  it("offers only what the phone can show", () => {
    expect(NEW_TAB_KINDS.map((item) => item.kind)).toEqual([
      "terminal",
      "drawing",
      "chat",
    ]);
  });
});
