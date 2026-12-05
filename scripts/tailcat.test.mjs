import { describe, expect, it } from "vitest";
import {
  EXTERNAL_BIN,
  bundlesTailcat,
  buildTags,
  hostTriple,
  outputPath,
  stampFor,
  TAILCAT_VERSION,
  targetOf,
  withExternalBin,
} from "./tailcat.mjs";

describe("the bundled tailcat", () => {
  it("names this machine as Tauri names its sidecars", () => {
    expect(hostTriple("darwin", "arm64")).toBe("aarch64-apple-darwin");
    expect(hostTriple("darwin", "x64")).toBe("x86_64-apple-darwin");
    expect(hostTriple("linux", "x64")).toBe("x86_64-unknown-linux-gnu");
    expect(hostTriple("win32", "x64")).toBe("x86_64-pc-windows-msvc");
    expect(hostTriple("freebsd", "x64")).toBeNull();
  });

  it("is bundled only where remote access exists", () => {
    expect(bundlesTailcat("universal-apple-darwin")).toBe(true);
    expect(bundlesTailcat("aarch64-apple-darwin")).toBe(true);
    expect(bundlesTailcat("x86_64-unknown-linux-gnu")).toBe(true);
    expect(bundlesTailcat("aarch64-unknown-linux-gnu")).toBe(true);
    expect(bundlesTailcat("x86_64-pc-windows-msvc")).toBe(true);
    expect(bundlesTailcat("aarch64-pc-windows-msvc")).toBe(true);
    expect(bundlesTailcat("constructor")).toBe(false);
  });

  it("uses the executable suffix Tauri needs on Windows", () => {
    expect(outputPath("x86_64-pc-windows-msvc")).toMatch(/tailcat-x86_64-pc-windows-msvc\.exe$/);
    expect(outputPath("aarch64-pc-windows-msvc")).toMatch(/tailcat-aarch64-pc-windows-msvc\.exe$/);
    expect(outputPath("x86_64-unknown-linux-gnu")).toMatch(/tailcat-x86_64-unknown-linux-gnu$/);
  });

  it("reads the target of a tauri build", () => {
    expect(targetOf(["build", "--target", "universal-apple-darwin"])).toBe("universal-apple-darwin");
    expect(targetOf(["build", "--target=x86_64-apple-darwin"])).toBe("x86_64-apple-darwin");
    expect(targetOf(["build", "--debug"])).toBeNull();
  });

  it("leaves out the SSH server Terax never runs, once", () => {
    expect(buildTags("ts_omit_aws,ts_omit_bird\n")).toBe("ts_omit_aws,ts_omit_bird,ts_omit_ssh");
    expect(buildTags("ts_omit_ssh,ts_omit_aws")).toBe("ts_omit_ssh,ts_omit_aws");
  });

  it("rebuilds when the pin changes", () => {
    expect(stampFor("aarch64-apple-darwin")).toContain("ts_omit_ssh");
    expect(stampFor("aarch64-apple-darwin")).toContain(TAILCAT_VERSION);
    expect(stampFor("aarch64-apple-darwin")).not.toBe(stampFor("universal-apple-darwin"));
  });

  it("adds tailcat to the config a build already passes", () => {
    const written = [];
    const writeConfig = (json) => {
      written.push(JSON.parse(json));
      return "/tmp/merged.json";
    };
    const args = withExternalBin(
      ["build", "--config", "/r/dev-release.json", "--bundles", "app"],
      {
        readFile: () => JSON.stringify({ productName: "Pi-Terax", bundle: { createUpdaterArtifacts: false } }),
        writeConfig,
      },
    );
    expect(args).toEqual(["build", "--config", "/tmp/merged.json", "--bundles", "app"]);
    expect(written[0]).toEqual({
      productName: "Pi-Terax",
      bundle: { createUpdaterArtifacts: false, externalBin: [EXTERNAL_BIN] },
    });
  });

  it("takes inline JSON, keeps other sidecars, and adds a config when there is none", () => {
    const seen = [];
    const writeConfig = (json) => {
      seen.push(JSON.parse(json));
      return "/tmp/c.json";
    };
    withExternalBin(["build", "-c", '{"bundle":{"externalBin":["binaries/other"]}}'], { writeConfig });
    expect(seen[0].bundle.externalBin).toEqual(["binaries/other", EXTERNAL_BIN]);
    expect(withExternalBin(["build", "--debug"], { writeConfig })).toEqual([
      "build",
      "--debug",
      "--config",
      "/tmp/c.json",
    ]);
    expect(seen[1]).toEqual({ bundle: { externalBin: [EXTERNAL_BIN] } });
  });
});
