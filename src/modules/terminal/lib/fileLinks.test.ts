import { describe, expect, it, vi } from "vitest";
import {
  candidatePaths,
  extractPathCandidates,
  resolveCandidatePath,
  resolveTerminalFileLinkAt,
  resolveTerminalFileLinks,
} from "./fileLinks";

describe("terminal file links", () => {
  it("extracts plain, quoted, escaped, and location-suffixed paths", () => {
    expect(
      extractPathCandidates(
        `README.md "src/app/App.tsx" My\\ File.txt src/main.tsx:12:3`,
      ).map((c) => c.text),
    ).toEqual([
      "README.md",
      "src/app/App.tsx",
      "My\\ File.txt",
      "src/main.tsx",
    ]);
  });

  it("resolves relative paths against the terminal cwd", () => {
    expect(resolveCandidatePath("src/app/App.tsx", "/repo", "/home/me")).toBe(
      "/repo/src/app/App.tsx",
    );
    expect(resolveCandidatePath("./src/main.tsx", "/repo", "/home/me")).toBe(
      "/repo/src/main.tsx",
    );
  });

  it("resolves home and Windows-style paths to the frontend canonical form", () => {
    expect(resolveCandidatePath("~/notes.txt", "/repo", "/home/me")).toBe(
      "/home/me/notes.txt",
    );
    expect(resolveCandidatePath("C:\\Users\\me\\a.txt", "/repo", null)).toBe(
      "C:/Users/me/a.txt",
    );
  });

  it("returns only stat-confirmed files", async () => {
    const stat = vi.fn(async (path: string) => {
      if (path.endsWith("README.md")) return { kind: "file" as const };
      if (path.endsWith("src")) return { kind: "dir" as const };
      return null;
    });

    const links = await resolveTerminalFileLinks({
      line: "README.md src missing.txt",
      cwd: "/repo",
      home: "/home/me",
      stat,
    });

    expect(links).toEqual([
      {
        text: "README.md",
        path: "/repo/README.md",
        start: 0,
        end: 9,
      },
    ]);
    expect(stat).toHaveBeenCalledWith("/repo/README.md");
    expect(stat).toHaveBeenCalledWith("/repo/src");
    expect(stat).toHaveBeenCalledWith("/repo/missing.txt");
  });
});

describe("file link locations", () => {
  it("preserves path, line and column while including the location in the link range", async () => {
    const line = "at src/main.ts:12:3";
    const links = await resolveTerminalFileLinks({
      line,
      cwd: "/repo",
      home: null,
      stat: async () => ({ kind: "file" }),
    });
    expect(links).toContainEqual({
      text: "src/main.ts",
      path: "/repo/src/main.ts",
      start: 3,
      end: line.length,
      location: { line: 12, column: 3 },
    });
  });
  it("recognizes a location outside a quoted path without adding it to the filesystem path", async () => {
    const line = '"My File.ts":20:4';
    const stat = vi.fn(async () => ({ kind: "file" as const }));
    const links = await resolveTerminalFileLinks({
      line,
      cwd: "/repo",
      home: null,
      stat,
    });
    expect(stat).toHaveBeenCalledWith("/repo/My File.ts");
    expect(links[0]).toMatchObject({
      path: "/repo/My File.ts",
      location: { line: 20, column: 4 },
      end: line.length,
    });
  });
});

describe("compiler and diff spellings", () => {
  it("reads tsc and MSVC (line,col) locations and keeps the range on the path", async () => {
    const line = "src/app.ts(12,5): error TS2322: nope";
    const stat = vi.fn(async () => ({ kind: "file" as const }));
    const link = await resolveTerminalFileLinkAt({
      line,
      offset: 2,
      cwd: "/repo",
      home: null,
      stat,
    });
    expect(link).toMatchObject({
      path: "/repo/src/app.ts",
      location: { line: 12, column: 5 },
      start: 0,
      end: "src/app.ts(12,5)".length,
    });
    expect(
      extractPathCandidates("C:\\x\\a.cpp(7): warning")[0],
    ).toMatchObject({ text: "C:\\x\\a.cpp", location: { line: 7 } });
  });

  it("tries a git diff a/ or b/ path without its prefix when the prefixed one is not a file", async () => {
    expect(candidatePaths("b/src/a.ts", "/repo", null)).toEqual([
      "/repo/b/src/a.ts",
      "/repo/src/a.ts",
    ]);
    expect(candidatePaths("ab/src/a.ts", "/repo", null)).toEqual([
      "/repo/ab/src/a.ts",
    ]);
    const stat = vi.fn(async (path: string) =>
      path === "/repo/src/a.ts" ? { kind: "file" as const } : null,
    );
    const line = "+++ b/src/a.ts";
    const link = await resolveTerminalFileLinkAt({
      line,
      offset: line.indexOf("src"),
      cwd: "/repo",
      home: null,
      stat,
    });
    expect(link).toMatchObject({ path: "/repo/src/a.ts", start: 4 });
    expect(stat.mock.calls.map(([path]) => path)).toEqual([
      "/repo/b/src/a.ts",
      "/repo/src/a.ts",
    ]);
  });
});
