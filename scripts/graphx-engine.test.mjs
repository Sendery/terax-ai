import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  checkBundle,
  compareVersions,
  ENGINE_PATH,
  escapeTrailingBlanks,
  newerTag,
  parseRemoteTags,
  parseVersion,
  readRecord,
  sha256,
} from "./graphx-engine.mjs";

describe("the GraphX engine update", () => {
  it("orders versions as semver does, prereleases before their release", () => {
    const sorted = ["1.9.0", "1.7.0", "1.9.0-rc.3", "1.10.0-rc.1", "1.9.0-rc.10", "1.9.0-rc.2"].sort(compareVersions);
    expect(sorted).toEqual(["1.7.0", "1.9.0-rc.2", "1.9.0-rc.3", "1.9.0-rc.10", "1.9.0", "1.10.0-rc.1"]);
    expect(parseVersion("v1.10.0-rc.1.p2")?.pre).toEqual(["rc", "1", "p2"]);
    expect(parseVersion("latest")).toBeNull();
  });

  it("reads tags peeled to their commit and ignores the rest", () => {
    const tags = parseRemoteTags(
      [
        "aaa\trefs/tags/v1.9.0-rc.3",
        "bbb\trefs/tags/v1.7.0",
        "ccc\trefs/tags/v1.7.0^{}",
        "ddd\trefs/tags/backup-before-anon",
        "eee\trefs/heads/main",
      ].join("\n"),
    );
    expect(tags).toEqual([
      { tag: "v1.9.0-rc.3", commit: "aaa", version: "1.9.0-rc.3" },
      { tag: "v1.7.0", commit: "ccc", version: "1.7.0" },
    ]);
    expect(newerTag(tags, "1.7.0")?.tag).toBe("v1.9.0-rc.3");
    expect(newerTag(tags, "1.9.0")).toBeNull();
  });

  it("writes line-trailing blanks as escapes with the same value", () => {
    const code = "a=`x \t\ny`;b=`z  \nw`";
    const escaped = escapeTrailingBlanks(code);
    expect(escaped).toBe("a=`x\\x20\\t\ny`;b=`z\\x20\\x20\nw`");
    expect(new Function(`${escaped};return [a,b]`)()).toEqual(new Function(`${code};return [a,b]`)());
  });

  it("vendors an engine that matches its record and passes the check", () => {
    const code = readFileSync(ENGINE_PATH, "utf8");
    const record = readRecord();
    expect(sha256(code)).toBe(record.bundledSha256);
    expect(code).not.toMatch(/[ \t]$/m);
    const { converters, version } = checkBundle(code);
    expect(converters).toEqual(record.converters);
    expect(version).toBe(record.version);
  });

  it("refuses a bundle without the API the frame calls", () => {
    expect(() => checkBundle(`window.GraphX={mount(){}};${" ".repeat(300_000)}`)).toThrow(/injectCSS|fromMermaid/);
  });
});
