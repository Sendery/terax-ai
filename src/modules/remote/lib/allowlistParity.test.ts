import { readFileSync } from "node:fs";
import { COMMAND_IDS } from "@/modules/commands";
import { describe, expect, it } from "vitest";
import {
  REMOTE_ONLY_COMMANDS,
  REMOTE_REGISTRY_COMMANDS,
  REMOTE_WRITE_COMMANDS,
} from "./protocol";

const repoRoot = new URL("../../../../", import.meta.url);

function rustBlock(path: string, startMarker: string): string {
  const source = readFileSync(new URL(path, repoRoot), "utf8");
  const start = source.indexOf(startMarker);
  expect(start, `${startMarker} not found in ${path}`).toBeGreaterThan(-1);
  const body = source.slice(start);
  return body.slice(0, body.indexOf("\n}"));
}

function idsIn(block: string): string[] {
  return (block.match(/"[a-z][a-zA-Z-]*(?:\.[a-zA-Z]+)+"/g) ?? []).map((id) =>
    id.slice(1, -1),
  );
}

describe("remote command allowlist parity", () => {
  const block = rustBlock(
    "src-tauri/src/modules/remote/server.rs",
    "fn classify_command",
  );

  // The list of what a phone may ask for is written twice: Rust gates the
  // socket, this table tells the page what exists. A command in one and not
  // the other is either dead or, worse, open without anyone having decided so.
  it("matches the Rust bridge", () => {
    expect(idsIn(block).sort()).toEqual(
      [...REMOTE_REGISTRY_COMMANDS, ...REMOTE_ONLY_COMMANDS].sort(),
    );
  });

  it("marks the same commands as needing write permission", () => {
    const writeArms = block
      .split("\n")
      .filter((line) => line.includes("=>") && line.includes("true)"));
    expect(idsIn(writeArms.join("\n")).sort()).toEqual(
      [...REMOTE_WRITE_COMMANDS].sort(),
    );
  });

  it("only forwards registry commands that exist", () => {
    for (const id of REMOTE_REGISTRY_COMMANDS)
      expect(COMMAND_IDS as readonly string[]).toContain(id);
  });

  it("keeps remote-only commands out of the registry namespace", () => {
    for (const id of REMOTE_ONLY_COMMANDS) {
      expect(id.startsWith("remote.")).toBe(true);
      expect(COMMAND_IDS as readonly string[]).not.toContain(id);
    }
  });

  it("never offers the shell-running registry commands", () => {
    for (const id of ["terminal.send", "terminal.open", "terminal.split"])
      expect(REMOTE_REGISTRY_COMMANDS as readonly string[]).not.toContain(id);
  });
});
