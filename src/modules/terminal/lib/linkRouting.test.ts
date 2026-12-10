import { describe, expect, it } from "vitest";
import {
  clickIntent,
  isTerminalLinkLayout,
  linkHint,
  linkLabel,
  planTerminalLink,
  systemOpenLabel,
  teraxShows,
} from "@/modules/terminal/lib/linkRouting";

const file = (path: string, line?: number) => ({
  kind: "file" as const,
  path,
  ...(line ? { location: { line, column: 2 } } : {}),
});
const url = (value: string) => ({ kind: "url" as const, url: value });

describe("what Terax shows itself", () => {
  it("shows text, renderable sources, media, images and PDF, and unknown types", () => {
    for (const path of [
      "/r/a.ts",
      "/r/README.md",
      "/r/page.html",
      "/r/flow.mmd",
      "/r/g.graphx",
      "/r/clip.mp4",
      "/r/song.mp3",
      "/r/shot.png",
      "/r/spec.pdf",
      "/r/scene.excalidraw",
      "/r/Makefile",
      "/r/run.command",
    ])
      expect(teraxShows(file(path)), path).toBe(true);
  });

  it("leaves archives, installers, Office documents and undecodable media to the system", () => {
    for (const path of [
      "/r/a.zip",
      "/r/App.DMG",
      "/r/b.docx",
      "/r/c.xlsx",
      "/r/d.mkv",
      "/r/e.heic",
      "/r/f.pkg",
    ])
      expect(teraxShows(file(path)), path).toBe(false);
  });

  it("previews loopback pages only", () => {
    expect(teraxShows(url("http://localhost:5173/x"))).toBe(true);
    expect(teraxShows(url("http://127.0.0.1:8080"))).toBe(true);
    expect(teraxShows(url("https://github.com/x"))).toBe(false);
    expect(teraxShows(url("mailto:a@b.test"))).toBe(false);
  });
});

describe("planning a terminal link", () => {
  it("follows the setting on a plain click and keeps the line to jump to", () => {
    expect(
      planTerminalLink({ target: file("/r/a.ts", 12), intent: "click" }, "beside"),
    ).toEqual({
      kind: "file",
      path: "/r/a.ts",
      location: { line: 12, column: 2 },
      placement: "beside",
    });
    expect(
      planTerminalLink({ target: file("/r/a.ts"), intent: "click" }, "tab"),
    ).toEqual({ kind: "file", path: "/r/a.ts", placement: "tab" });
    expect(
      planTerminalLink({ target: file("/r/a.ts"), intent: "click" }, "system"),
    ).toEqual({ kind: "system-file", path: "/r/a.ts" });
  });

  it("lets Shift-click and the menu override the setting", () => {
    expect(
      planTerminalLink({ target: file("/r/a.ts"), intent: "tab" }, "beside"),
    ).toMatchObject({ kind: "file", placement: "tab" });
    expect(
      planTerminalLink({ target: file("/r/a.ts"), intent: "beside" }, "system"),
    ).toMatchObject({ kind: "file", placement: "beside" });
    expect(
      planTerminalLink({ target: file("/r/a.ts"), intent: "system" }, "beside"),
    ).toEqual({ kind: "system-file", path: "/r/a.ts" });
  });

  it("sends what Terax cannot show to the system whatever was asked", () => {
    for (const intent of ["click", "beside", "tab"] as const) {
      expect(
        planTerminalLink({ target: file("/r/a.zip"), intent }, "beside"),
      ).toEqual({ kind: "system-file", path: "/r/a.zip" });
      expect(
        planTerminalLink({ target: url("https://example.test"), intent }, "tab"),
      ).toEqual({ kind: "system-url", url: "https://example.test" });
    }
  });

  it("opens localhost pages in a web preview", () => {
    expect(
      planTerminalLink(
        { target: url("http://localhost:3000/"), intent: "click" },
        "beside",
      ),
    ).toEqual({ kind: "preview", url: "http://localhost:3000/", placement: "beside" });
    expect(
      planTerminalLink(
        { target: url("http://localhost:3000/"), intent: "click" },
        "system",
      ),
    ).toEqual({ kind: "system-url", url: "http://localhost:3000/" });
  });
});

describe("link wording", () => {
  it("maps Shift to a new tab", () => {
    expect(clickIntent({ shiftKey: true })).toBe("tab");
    expect(clickIntent({ shiftKey: false })).toBe("click");
    expect(clickIntent({})).toBe("click");
  });

  it("labels, hints and names the system action", () => {
    expect(linkLabel(file("/r/a.ts", 3))).toBe("/r/a.ts:3:2");
    expect(linkLabel(url("https://x.test"))).toBe("https://x.test");
    expect(linkHint(file("/r/a.ts"), "beside")).toBe(
      "Click to open beside, Shift-click in a new tab",
    );
    expect(linkHint(file("/r/a.ts"), "tab")).toBe("Click to open in a new tab");
    expect(linkHint(file("/r/a.zip"), "beside")).toBe(
      "Click to open with the default app",
    );
    expect(linkHint(url("https://x.test"), "beside")).toBe(
      "Click to open in the browser",
    );
    expect(systemOpenLabel(url("https://x.test"))).toBe("Open in browser");
    expect(systemOpenLabel(file("/r/a.ts"))).toBe("Open with system default");
  });

  it("accepts only the three stored layouts", () => {
    expect(isTerminalLinkLayout("beside")).toBe(true);
    expect(isTerminalLinkLayout("system")).toBe(true);
    expect(isTerminalLinkLayout("ask")).toBe(false);
    expect(isTerminalLinkLayout(undefined)).toBe(false);
  });
});
