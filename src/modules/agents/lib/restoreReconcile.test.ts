import { describe, expect, it } from "vitest";
import qaAgents from "@/modules/session/__fixtures__/qa-terax-agent-restore.json";
import {
  buildRestoreSnapshot,
  matchRestoreTargets,
  type RestoreCandidateTab,
  readRestoreSnapshotValue,
  reconcileSessions,
  runPool,
  type SavedAgentSession,
  sessionKey,
} from "./restore";

function session(patch: Partial<SavedAgentSession> = {}): SavedAgentSession {
  return {
    agent: "claude",
    cwd: "/w/a",
    spaceId: "s1",
    sessionId: "9f1c4d2e-0000-4000-8000-000000000000",
    tabIndex: 0,
    leafIndex: 0,
    tabTitle: "a",
    startedAt: 1,
    ...patch,
  };
}

describe("the agent store the current qa build writes", () => {
  it("reads every session, including one saved before panes were recorded", () => {
    const read = readRestoreSnapshotValue(qaAgents.snapshot);
    if (!read.ok) throw new Error(read.reason);
    expect(read.invalid).toBe(0);
    expect(read.snapshot?.sessions.map((s) => s.agent)).toEqual([
      "claude",
      "codex",
      "pi",
      "claude",
    ]);
    expect(read.snapshot?.sessions[3].leafIndex).toBeUndefined();
  });
});

describe("readRestoreSnapshotValue", () => {
  it("tells an unreadable snapshot from an empty one", () => {
    expect(readRestoreSnapshotValue(undefined)).toEqual({
      ok: true,
      snapshot: null,
      invalid: 0,
    });
    expect(
      readRestoreSnapshotValue({ version: 2, sessions: [] }),
    ).toMatchObject({ ok: false });
    expect(readRestoreSnapshotValue({ version: 1 })).toMatchObject({
      ok: false,
    });
    expect(readRestoreSnapshotValue("x")).toMatchObject({ ok: false });
  });

  it("counts the entries it had to drop", () => {
    const read = readRestoreSnapshotValue({
      version: 1,
      savedAt: 1,
      sessions: [
        session(),
        { agent: "claude", cwd: "/x" },
        session({ sessionId: undefined }),
      ],
    });
    expect(read).toMatchObject({ ok: true, invalid: 2 });
  });
});

describe("reconcileSessions", () => {
  it("moves a session whose space is gone into the current space", () => {
    const out = reconcileSessions(
      [session(), session({ spaceId: "gone", cwd: "/w/b" })],
      ["s1", "s2"],
      "s2",
    );
    expect(out.sessions.map((s) => s.spaceId)).toEqual(["s1", "s2"]);
    expect(out.reassigned).toEqual([
      { session: out.sessions[1], from: "gone" },
    ]);
    expect(out.orphaned).toEqual([]);
  });

  it("keeps a session it cannot place as orphaned, never drops it", () => {
    const out = reconcileSessions([session({ spaceId: "gone" })], [], null);
    expect(out.orphaned).toHaveLength(1);
  });
});

describe("matchRestoreTargets with mismatched snapshots", () => {
  const tabs: RestoreCandidateTab[] = [
    {
      id: 10,
      kind: "terminal",
      spaceId: "s1",
      leaves: [
        { id: 100, cwd: "/w/a" },
        { id: 101, cwd: "/w/b" },
      ],
    },
    { id: 11, kind: "editor", spaceId: "s1", leaves: [] },
    {
      id: 12,
      kind: "terminal",
      spaceId: "s1",
      leaves: [{ id: 120, cwd: "/w/c" }],
    },
  ];

  it("says how each pane was found", () => {
    const targets = matchRestoreTargets(
      [
        session(),
        // Saved at index 1, but a tab before it was closed since.
        session({
          cwd: "/w/c",
          tabIndex: 3,
          sessionId: "aaaaaaaa-0000-4000-8000-000000000000",
        }),
        session({
          cwd: "/w/z",
          sessionId: "bbbbbbbb-0000-4000-8000-000000000000",
        }),
      ],
      tabs,
    );
    expect(targets.map((t) => [t.match, t.leafId])).toEqual([
      ["position", 100],
      ["directory", 120],
      ["new-tab", null],
    ]);
  });

  it("opens a reassigned session in a tab of its own", () => {
    const moved = session({ cwd: "/w/b", leafIndex: 1 });
    const [target] = matchRestoreTargets(
      [moved],
      tabs,
      new Set([sessionKey(moved)]),
    );
    expect(target).toMatchObject({ tabId: null, match: "new-tab" });
  });

  it("matches 120 sessions across 60 tabs without collapsing two onto one pane", () => {
    const many: RestoreCandidateTab[] = Array.from({ length: 60 }, (_, t) => ({
      id: 1000 + t,
      kind: "terminal",
      spaceId: `s${t % 4}`,
      leaves: [
        { id: 10_000 + t * 2, cwd: `/w/${t}` },
        { id: 10_001 + t * 2, cwd: `/w/${t}` },
      ],
    }));
    const sessions: SavedAgentSession[] = [];
    for (let t = 0; t < 60; t++) {
      for (let leaf = 0; leaf < 2; leaf++) {
        sessions.push(
          session({
            cwd: `/w/${t}`,
            spaceId: `s${t % 4}`,
            tabIndex: Math.floor(t / 4),
            leafIndex: leaf,
            sessionId: `${String(t).padStart(4, "0")}${leaf}aaaa-0000-4000-8000-000000000000`,
          }),
        );
      }
    }
    const snapshot = buildRestoreSnapshot(sessions, 1);
    expect(snapshot.sessions).toHaveLength(120);
    const targets = matchRestoreTargets(snapshot.sessions, many);
    expect(targets.every((t) => t.match === "position")).toBe(true);
    expect(new Set(targets.map((t) => t.leafId)).size).toBe(120);
  });
});

describe("runPool", () => {
  it("never runs more than the limit at once and settles every item", async () => {
    let running = 0;
    let peak = 0;
    const done: number[] = [];
    await runPool(
      Array.from({ length: 63 }, (_, i) => i),
      4,
      async (item) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, item % 3));
        running--;
        if (item === 7) throw new Error("one failure");
        done.push(item);
      },
    );
    expect(peak).toBe(4);
    expect(done).toHaveLength(62);
  });
});
