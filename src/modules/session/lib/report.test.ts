import { describe, expect, it } from "vitest";
import {
  type AgentsRestore,
  agentsNotice,
  type SpacesRestore,
  spacesNotice,
} from "./report";

const spaces = (patch: Partial<SpacesRestore> = {}): SpacesRestore => ({
  source: "primary",
  file: "session/spaces.json",
  savedAt: Date.now(),
  rejected: [],
  quarantined: null,
  legacyBackup: null,
  spaces: 3,
  tabs: 42,
  skippedTabs: [],
  orphanStates: [],
  loadError: null,
  ...patch,
});

const agents = (patch: Partial<AgentsRestore> = {}): AgentsRestore => ({
  source: "primary",
  file: "session/agents.json",
  savedAt: Date.now(),
  rejected: [],
  quarantined: null,
  offered: 60,
  queued: 0,
  inFlight: 0,
  restored: 60,
  failed: [],
  reassigned: [],
  dismissed: 0,
  done: true,
  ...patch,
});

describe("spacesNotice", () => {
  it("stays quiet when the newest snapshot came back whole", () => {
    expect(spacesNotice(spaces())).toBeNull();
  });

  it("says a backup was used, from when, and what was wrong", () => {
    const notice = spacesNotice(
      spaces({
        source: "generation",
        rejected: [
          {
            file: "session/spaces.json",
            reason: "the file is truncated or corrupt",
          },
        ],
        quarantined: "session/generations/spaces-1-0-unreadable.json",
      }),
    );
    expect(notice?.tone).toBe("warning");
    expect(notice?.title).toMatch(
      /^Restored 42 tabs in 3 spaces from the backup of /,
    );
    expect(notice?.lines.join("\n")).toContain("truncated or corrupt");
    expect(notice?.lines.join("\n")).toContain("unreadable.json");
  });

  it("names every tab that could not come back, capped with a pointer to the rest", () => {
    const skippedTabs = Array.from({ length: 9 }, (_, index) => ({
      spaceId: "a",
      spaceName: "Work",
      index,
      kind: "pr-review",
      reason: "its saved fields are not valid",
    }));
    const notice = spacesNotice(spaces({ skippedTabs }));
    expect(notice?.lines).toHaveLength(6);
    expect(notice?.lines[5]).toContain("session.status");
  });

  it("tells the user nothing will be overwritten when nothing could be read", () => {
    const notice = spacesNotice(spaces({ loadError: "ipc closed" }));
    expect(notice?.lines.join(" ")).toContain("will not overwrite");
  });

  it("marks an import from an earlier version as information", () => {
    expect(spacesNotice(spaces({ source: "legacy" }))?.tone).toBe("info");
  });
});

describe("agentsNotice", () => {
  it("stays quiet when every session reopened from the newest snapshot", () => {
    expect(agentsNotice(agents())).toBeNull();
  });

  it("lists sessions that failed or moved", () => {
    const notice = agentsNotice(
      agents({
        restored: 58,
        failed: [
          {
            agent: "Claude Code",
            cwd: "/a",
            tabTitle: "a",
            reason: "its shell did not reach a prompt in time",
          },
        ],
        reassigned: [
          {
            agent: "Pi",
            cwd: "/b",
            tabTitle: "b",
            reason: "its space was not restored",
          },
        ],
      }),
    );
    expect(notice?.tone).toBe("warning");
    expect(notice?.title).toBe("Reopened 58 of 60 agent sessions");
    expect(notice?.lines).toHaveLength(2);
  });
});
