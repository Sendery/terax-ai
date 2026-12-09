import { describe, expect, it, vi } from "vitest";
import { loadUsable, type VaultLoadReport } from "./vault";

function load(
  file: string | null,
  payload: unknown,
  extra: Partial<VaultLoadReport> = {},
): VaultLoadReport {
  return {
    kind: "spaces",
    source: file ? "primary" : "none",
    file,
    seq: 1,
    savedAt: 1,
    appVersion: "",
    format: "vault",
    rejected: [],
    quarantined: null,
    launchGeneration: null,
    legacyBackup: null,
    payload,
    ...extra,
  };
}

describe("loadUsable", () => {
  it("asks for the next older snapshot while the current one is refused", async () => {
    const loader = vi
      .fn()
      .mockResolvedValueOnce(
        load(
          "session/spaces.json",
          { schema: 9 },
          {
            rejected: [
              {
                file: "session/generations/x.json",
                reason: "the file is truncated or corrupt",
              },
            ],
          },
        ),
      )
      .mockResolvedValueOnce(
        load(
          "session/generations/spaces-1-1-recent.json",
          { schema: 1 },
          { source: "generation" },
        ),
      );
    const result = await loadUsable(
      "spaces",
      (report) =>
        (report.payload as { schema: number }).schema === 1
          ? { ok: true, value: report.payload }
          : { ok: false, reason: "newer schema" },
      loader,
    );
    expect(loader).toHaveBeenNthCalledWith(2, "spaces", [
      "session/spaces.json",
    ]);
    expect(result.value).toEqual({ schema: 1 });
    expect(result.report.source).toBe("generation");
    expect(result.rejected).toEqual([
      {
        file: "session/generations/x.json",
        reason: "the file is truncated or corrupt",
      },
      { file: "session/spaces.json", reason: "newer schema" },
    ]);
  });

  it("returns nothing when no snapshot is left", async () => {
    const loader = vi.fn().mockResolvedValue(load(null, null));
    const result = await loadUsable(
      "agents",
      () => ({ ok: true, value: 1 }),
      loader,
    );
    expect(result.value).toBeNull();
  });

  it("stops after a bounded number of refusals", async () => {
    let n = 0;
    const loader = vi.fn(async () => load(`f${n++}`, {}));
    const result = await loadUsable(
      "spaces",
      () => ({ ok: false, reason: "no" }),
      loader,
      3,
    );
    expect(loader).toHaveBeenCalledTimes(3);
    expect(result.value).toBeNull();
  });
});
