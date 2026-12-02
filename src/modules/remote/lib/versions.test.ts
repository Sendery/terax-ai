import { describe, expect, it } from "vitest";
import {
  checkVersions,
  isVersion,
  releaseTagUrl,
  updateRoute,
} from "./versions";

describe("checkVersions", () => {
  it("offers an update to the older side when the protocol matches", () => {
    expect(
      checkVersions(
        { version: "0.9.0-dev.32", protocol: 1 },
        { version: "0.9.0-dev.33", protocol: 1 },
      ),
    ).toEqual({ kind: "local-older", required: false });
    expect(
      checkVersions(
        { version: "0.9.0-dev.33", protocol: 1 },
        { version: "0.9.0-dev.9", protocol: 1 },
      ),
    ).toEqual({ kind: "remote-older", required: false });
  });

  it("orders a stable release after its pre-releases", () => {
    expect(
      checkVersions({ version: "0.9.0-dev.40" }, { version: "0.9.0" }),
    ).toEqual({ kind: "local-older", required: false });
    expect(checkVersions({ version: "v1.0.0" }, { version: "0.9.0" })).toEqual({
      kind: "remote-older",
      required: false,
    });
  });

  it("requires an update from the side with the older protocol", () => {
    expect(
      checkVersions(
        { version: "0.9.0-dev.33", protocol: 1 },
        { version: "0.9.0-dev.40", protocol: 2 },
      ),
    ).toEqual({ kind: "local-older", required: true });
    expect(
      checkVersions(
        { version: "0.9.0-dev.33", protocol: 2 },
        { version: null, protocol: 1 },
      ),
    ).toEqual({ kind: "remote-older", required: true });
  });

  it("says nothing when the versions match or one is missing", () => {
    expect(
      checkVersions(
        { version: "0.9.0-dev.33", protocol: 1 },
        { version: "0.9.0-dev.33", protocol: 1 },
      ),
    ).toEqual({ kind: "same" });
    expect(
      checkVersions(
        { version: "0.9.0-dev.33", protocol: 1 },
        { version: null },
      ),
    ).toEqual({ kind: "unknown" });
    expect(
      checkVersions({ version: "0.9.0" }, { version: "<b>1.0</b>" }),
    ).toEqual({ kind: "unknown" });
  });
});

describe("isVersion", () => {
  it("accepts version strings only", () => {
    expect(isVersion("0.9.0-dev.33")).toBe(true);
    expect(isVersion("v1.2.3")).toBe(true);
    expect(isVersion("dev")).toBe(false);
    expect(isVersion("1.0 beta")).toBe(false);
    expect(isVersion(42)).toBe(false);
  });
});

describe("updateRoute", () => {
  const repository = "Sendery/terax-ai";

  it("sends a dev build to the release page of that version", () => {
    expect(
      updateRoute({ channel: "development", repository }, "0.9.0-dev.40"),
    ).toEqual({
      kind: "release-page",
      url: "https://github.com/Sendery/terax-ai/releases/tag/v0.9.0-dev.40",
    });
  });

  it("uses the updater for a stable version on an official build", () => {
    expect(updateRoute({ channel: "official", repository }, "1.0.0")).toEqual({
      kind: "updater",
    });
    expect(
      updateRoute({ channel: "official", repository }, "1.0.1-dev.2").kind,
    ).toBe("release-page");
  });

  it("builds the tag URL without a doubled v", () => {
    expect(releaseTagUrl(repository, "v0.9.0")).toBe(
      "https://github.com/Sendery/terax-ai/releases/tag/v0.9.0",
    );
  });
});
