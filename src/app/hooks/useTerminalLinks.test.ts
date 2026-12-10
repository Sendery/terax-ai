import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tab } from "@/modules/tabs";

const { invoke, openUrl, toast } = vi.hoisted(() => {
  const toast = Object.assign(vi.fn(), { error: vi.fn() });
  return { invoke: vi.fn(), openUrl: vi.fn(async () => undefined), toast };
});
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/modules/settings/preferences", () => ({
  usePreferencesStore: { getState: () => ({ terminalLinkLayout: "beside" }) },
}));

import { openTerminalLink, type TerminalLinkDeps } from "./useTerminalLinks";

const terminal = {
  id: 1,
  kind: "terminal",
  spaceId: "s",
  title: "zsh",
  paneTree: {
    kind: "split",
    id: 9,
    dir: "row",
    children: [
      { kind: "leaf", id: 10 },
      { kind: "leaf", id: 11 },
    ],
  },
  activeLeafId: 10,
} as unknown as Tab;
const preview = {
  id: 5,
  kind: "preview",
  spaceId: "s",
  title: "localhost",
  url: "http://localhost:3000/",
} as unknown as Tab;

function deps(tabs: Tab[] = [terminal]) {
  const placed: unknown[][] = [];
  const d: TerminalLinkDeps = {
    tabsRef: { current: tabs },
    openFileAt: vi.fn(
      (_path: string, _location: unknown, place: (tabId: number) => void) =>
        place(7),
    ),
    openPreviewTab: vi.fn(() => 8),
    placeUserView: vi.fn((...args: unknown[]) => {
      placed.push(args);
      return { mode: "beside" as const };
    }),
  };
  return { d, placed };
}

beforeEach(() => {
  invoke.mockReset();
  openUrl.mockClear();
  toast.mockClear();
  toast.error.mockClear();
});

describe("opening a terminal link", () => {
  it("opens a file beside the tab owning the clicked pane, with its line", async () => {
    const { d, placed } = deps();
    const target = {
      kind: "file" as const,
      path: "/repo/src/a.ts",
      location: { line: 4 },
    };
    await expect(
      openTerminalLink(d, "beside", 11, { target, intent: "click" }),
    ).resolves.toBe(false);
    expect(d.openFileAt).toHaveBeenCalledWith(
      "/repo/src/a.ts",
      { line: 4 },
      expect.any(Function),
    );
    expect(placed).toEqual([[1, 7, "a.ts", "beside"]]);
  });

  it("opens Shift-click in a tab even when the setting says beside", async () => {
    const { d, placed } = deps();
    await openTerminalLink(d, "beside", 10, {
      target: { kind: "file", path: "/repo/a.png" },
      intent: "tab",
    });
    expect(placed).toEqual([[1, 7, "a.png", "tab"]]);
  });

  it("focuses an open preview of the same page instead of opening another", async () => {
    const { d, placed } = deps([terminal, preview]);
    await openTerminalLink(d, "beside", 10, {
      target: { kind: "url", url: "http://localhost:3000" },
      intent: "click",
    });
    expect(d.openPreviewTab).not.toHaveBeenCalled();
    expect(placed).toEqual([[1, 5, "http://localhost:3000", "beside"]]);
  });

  it("sends web pages to the browser and hands focus back to the pane", async () => {
    const { d } = deps();
    await expect(
      openTerminalLink(d, "beside", 10, {
        target: { kind: "url", url: "https://example.test/x" },
        intent: "click",
      }),
    ).resolves.toBe(true);
    expect(openUrl).toHaveBeenCalledExactlyOnceWith("https://example.test/x");
    expect(d.placeUserView).not.toHaveBeenCalled();
  });

  it("opens files Terax cannot show with the system app through Rust", async () => {
    const { d } = deps();
    invoke.mockResolvedValueOnce(undefined);
    await expect(
      openTerminalLink(d, "beside", 10, {
        target: { kind: "file", path: "/repo/dist/app.zip" },
        intent: "click",
      }),
    ).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("system_open_path", {
      path: "/repo/dist/app.zip",
      confirmed: false,
      workspace: expect.anything(),
    });
    expect(d.openFileAt).not.toHaveBeenCalled();
  });

  it("asks before handing the system a file that runs code, and opens it only on confirmation", async () => {
    const { d } = deps();
    invoke.mockRejectedValueOnce({
      code: "confirm",
      message: "run.command can run code when it is opened.",
    });
    await expect(
      openTerminalLink(d, "beside", 10, {
        target: { kind: "file", path: "/repo/run.command" },
        intent: "system",
      }),
    ).resolves.toBe(false);
    expect(invoke).toHaveBeenCalledOnce();
    const [, options] = toast.mock.calls[0] as [
      string,
      { action: { onClick: () => void } },
    ];
    invoke.mockResolvedValueOnce(undefined);
    options.action.onClick();
    expect(invoke).toHaveBeenLastCalledWith("system_open_path", {
      path: "/repo/run.command",
      confirmed: true,
      workspace: expect.anything(),
    });
  });

  it("reports a refusal it cannot confirm", async () => {
    const { d } = deps();
    invoke.mockRejectedValueOnce({ code: "invalid", message: "gone" });
    await openTerminalLink(d, "beside", 10, {
      target: { kind: "file", path: "/repo/x.zip" },
      intent: "click",
    });
    expect(toast.error).toHaveBeenCalledWith("Could not open x.zip", {
      description: "gone",
    });
  });

  it("still opens when the pane's tab is gone, with no anchor to sit beside", async () => {
    const { d, placed } = deps([]);
    await openTerminalLink(d, "beside", 10, {
      target: { kind: "file", path: "/repo/a.ts" },
      intent: "click",
    });
    expect(placed).toEqual([[null, 7, "a.ts", "beside"]]);
  });
});
