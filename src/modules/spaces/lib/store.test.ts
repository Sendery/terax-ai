import { beforeEach, describe, expect, it, vi } from "vitest";
import qaStore from "@/modules/session/__fixtures__/qa-terax-spaces.json";

const vault = vi.hoisted(() => ({
  loads: [] as unknown[],
  writes: [] as Array<{ kind: string; payload: unknown; reason: string }>,
  failWrite: false,
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === "session_vault_load") {
      const next = vault.loads.shift();
      if (next instanceof Error) throw next;
      return next;
    }
    if (cmd === "session_vault_write") {
      if (vault.failWrite)
        throw "the new spaces snapshot did not read back intact";
      vault.writes.push(args as never);
      return {
        kind: "spaces",
        seq: vault.writes.length,
        savedAt: 1,
        reason: args.reason,
        bytes: 1,
        path: "session/spaces.json",
        verified: true,
        generation: null,
        durationMs: 1,
      };
    }
    throw new Error(`unexpected ${cmd}`);
  },
}));

const store = await import("./store");

function report(
  source: string,
  file: string | null,
  payload: unknown,
  format = "vault",
) {
  return {
    kind: "spaces",
    source,
    file,
    seq: 1,
    savedAt: 1,
    appVersion: "",
    format,
    rejected: [],
    quarantined: null,
    launchGeneration: null,
    legacyBackup: null,
    payload,
  };
}

beforeEach(() => {
  vault.loads = [];
  vault.writes = [];
  vault.failWrite = false;
  store.resetSpacesStore();
});

describe("spaces store", () => {
  it("imports the store an earlier build wrote", async () => {
    vault.loads.push(report("legacy", "terax-spaces.json", qaStore, "legacy"));
    const loaded = await store.loadAll();
    expect(loaded.spaces).toHaveLength(2);
    expect(loaded.states.get("default")?.tabs).toHaveLength(6);
    expect(loaded.report.source).toBe("legacy");
  });

  it("falls back past a document it cannot use", async () => {
    vault.loads.push(report("primary", "session/spaces.json", { schema: 7 }));
    vault.loads.push(
      report("generation", "session/generations/spaces-1-1-recent.json", {
        schema: 1,
        spaces: [{ id: "a", name: "A" }],
        activeId: "a",
        states: {},
      }),
    );
    const loaded = await store.loadAll();
    expect(loaded.spaces.map((s) => s.id)).toEqual(["a"]);
    expect(loaded.rejected[0]).toMatchObject({ file: "session/spaces.json" });
  });

  it("writes nothing until a load succeeded", async () => {
    vault.loads.push(new Error("ipc closed"));
    await expect(store.loadAll()).rejects.toThrow("ipc closed");
    await store.saveSpacesList([]);
    const outcome = await store.saveStates({});
    expect(outcome.ok).toBe(false);
    expect(vault.writes).toEqual([]);
  });

  it("writes the whole document and drops tab lists of removed spaces", async () => {
    vault.loads.push(report("none", null, null));
    await store.loadAll();
    await store.saveSpacesList([
      {
        id: "a",
        name: "A",
        root: null,
        env: { kind: "local" },
        createdAt: 0,
        updatedAt: 0,
      },
    ]);
    await store.saveStates({
      a: { tabs: [], activeTabIndex: 0 },
      gone: { tabs: [], activeTabIndex: 0 },
    });
    const last = vault.writes[vault.writes.length - 1];
    expect(last.kind).toBe("spaces");
    expect(Object.keys((last.payload as { states: object }).states)).toEqual([
      "a",
    ]);
  });

  it("reports a failed verified write and retries it on flush", async () => {
    vault.loads.push(report("none", null, null));
    await store.loadAll();
    vault.failWrite = true;
    const failed = await store.saveStates({});
    expect(failed).toMatchObject({ ok: false });
    vault.failWrite = false;
    expect(await store.flushSpaces("quit")).toMatchObject({ ok: true });
    expect(vault.writes[vault.writes.length - 1]?.reason).toBe("quit");
  });
});
