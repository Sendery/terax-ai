import { describe, expect, it } from "vitest";
import type { ProviderId } from "@/modules/ai/config";
import { needsRefresh, providersToRefresh } from "./catalogRefresh";
import { CATALOG_RETRY_MS, CATALOG_TTL_MS } from "./modelCatalog";

const NOW = 1_800_000_000_000;
const good = { status: "ready" as const, live: true, fetchedAt: NOW - 1000, fingerprint: "codex|1|1" };

describe("needsRefresh", () => {
  it("lists a catalogue nobody listed yet, and any catalogue when forced", () => {
    expect(needsRefresh(undefined, NOW)).toBe(true);
    expect(needsRefresh(good, NOW, { force: true })).toBe(true);
  });

  it("never starts a second listing while one runs", () => {
    expect(needsRefresh({ ...good, status: "loading" }, NOW, { force: true })).toBe(false);
  });

  it("trusts a good list until the TTL passes", () => {
    expect(needsRefresh(good, NOW)).toBe(false);
    expect(needsRefresh({ ...good, fetchedAt: NOW - CATALOG_TTL_MS }, NOW)).toBe(true);
  });

  it("lists again when the CLI behind the list was upgraded", () => {
    expect(needsRefresh(good, NOW, { fingerprint: "codex|1|1" })).toBe(false);
    expect(needsRefresh(good, NOW, { fingerprint: "codex|2|9" })).toBe(true);
    // An unreadable fingerprint is no evidence of an upgrade.
    expect(needsRefresh(good, NOW, { fingerprint: null })).toBe(false);
  });

  it("retries a failed listing only after the retry delay", () => {
    const failed = { ...good, status: "error" as const, attemptedAt: NOW - 1000 };
    expect(needsRefresh(failed, NOW)).toBe(false);
    expect(needsRefresh({ ...failed, attemptedAt: NOW - CATALOG_RETRY_MS }, NOW)).toBe(true);
    expect(needsRefresh(failed, NOW, { force: true })).toBe(true);
  });

  it("keeps trying while only the fallback list is shown", () => {
    expect(needsRefresh({ status: "ready", live: false, fetchedAt: 0 }, NOW)).toBe(true);
  });
});

describe("providersToRefresh", () => {
  const all = () => true;

  it("refreshes what the user browsed, selected or saved", () => {
    expect(
      providersToRefresh({
        stored: ["cli-agy"],
        selected: "cli-codex::gpt-6.2-sol",
        saved: ["gemini-4-neon", "cli-opencode::anthropic/claude-sonnet-5"],
        connected: [],
        usable: all,
      }).sort(),
    ).toEqual(["cli-agy", "cli-codex", "cli-opencode", "google"]);
  });

  it("lists every connected API or subscription provider but spawns no CLI just for being installed", () => {
    expect(
      providersToRefresh({
        stored: [],
        selected: null,
        saved: [],
        connected: ["chatgpt-codex", "openai", "cli-codex", "cli-agy"],
        usable: all,
      }).sort(),
    ).toEqual(["chatgpt-codex", "openai"]);
  });

  it("refreshes the Anthropic list alongside Claude Code's", () => {
    expect(
      providersToRefresh({ stored: ["cli-claude"], selected: null, saved: [], connected: [], usable: all }),
    ).toEqual(["cli-claude", "anthropic"]);
  });

  it("skips providers that cannot be used now or have no catalogue", () => {
    const usable = (p: ProviderId) => p !== "openai";
    expect(
      providersToRefresh({
        stored: ["openai"],
        selected: "lmstudio-local",
        saved: ["not-a-model"],
        connected: ["openai"],
        usable,
      }),
    ).toEqual([]);
  });

  it("refreshes the provider of a retired selection that still resolves", () => {
    expect(
      providersToRefresh({ stored: [], selected: "gpt-5.3-codex", saved: [], connected: [], usable: all }),
    ).toEqual(["openai"]);
  });
});
