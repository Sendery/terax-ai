import { describe, expect, it } from "vitest";
import { versionNotice } from "./versionNotice";

const base = { name: "Studio", protocol: 1 };

describe("versionNotice", () => {
  it("offers an update when the host is newer", () => {
    expect(
      versionNotice(
        { ...base, hostVersion: "0.9.0-dev.40", hostProtocol: 1 },
        "0.9.0-dev.33",
      ),
    ).toEqual({
      tone: "info",
      message: "Studio runs a newer Pi-Terax (0.9.0-dev.40). Update this one.",
      blocked: false,
      updateTo: "0.9.0-dev.40",
    });
  });

  it("warns without an action when the host is older", () => {
    const notice = versionNotice(
      { ...base, hostVersion: "0.9.0-dev.30", hostProtocol: 1 },
      "0.9.0-dev.33",
    );
    expect(notice?.tone).toBe("warn");
    expect(notice?.message).toBe(
      "Studio runs an older Pi-Terax (0.9.0-dev.30); some features may be missing.",
    );
    expect(notice?.updateTo).toBeNull();
    expect(notice?.blocked).toBe(false);
  });

  it("blocks the space when the protocols differ", () => {
    const newer = versionNotice(
      { ...base, hostVersion: "1.0.0", hostProtocol: 2 },
      "0.9.0-dev.33",
    );
    expect(newer).toMatchObject({
      tone: "error",
      blocked: true,
      updateTo: "1.0.0",
    });
    const older = versionNotice(
      { ...base, protocol: 2, hostVersion: "0.9.0-dev.33", hostProtocol: 1 },
      "1.0.0",
    );
    expect(older).toMatchObject({
      tone: "error",
      blocked: true,
      updateTo: null,
    });
    expect(older?.message).toContain("Update Pi-Terax on Studio");
  });

  it("stays quiet when the versions match or the host has not said", () => {
    expect(
      versionNotice(
        { ...base, hostVersion: "0.9.0-dev.33", hostProtocol: 1 },
        "0.9.0-dev.33",
      ),
    ).toBeNull();
    expect(
      versionNotice(
        { ...base, hostVersion: null, hostProtocol: null },
        "0.9.0",
      ),
    ).toBeNull();
    expect(
      versionNotice({ ...base, hostVersion: "0.9.0", hostProtocol: 1 }, null),
    ).toBeNull();
  });
});
