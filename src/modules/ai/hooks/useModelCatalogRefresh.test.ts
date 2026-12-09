import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  cleanup: null as (() => void) | null,
  keys: null as (() => void) | null,
  manual: null as (() => void) | null,
  refreshed: [] as { providers: string[]; force: boolean }[],
  stored: [] as string[],
  oauth: [] as { provider: string; connected: boolean }[],
  apiKeys: {} as Record<string, string>,
  paths: {} as Record<string, string | null>,
  selected: "gpt-6.2-sol",
}));

vi.mock("react", () => ({
  useEffect(effect: () => undefined | (() => void)) {
    h.cleanup = effect() ?? null;
  },
}));
vi.mock("@/modules/settings/store", () => ({
  onKeysChanged: (cb: () => void) => {
    h.keys = cb;
    return Promise.resolve(() => {});
  },
  onModelCatalogsRefresh: (cb: () => void) => {
    h.manual = cb;
    return Promise.resolve(() => {});
  },
}));
vi.mock("@/modules/settings/preferences", () => ({
  usePreferencesStore: { getState: () => ({ favoriteModelIds: [], recentModelIds: [] }) },
}));
vi.mock("@/modules/ai/store/agentsStore", () => ({
  useAgentsStore: { getState: () => ({ modelDefaults: {} }) },
}));
vi.mock("@/modules/ai/store/chatStore", () => ({
  useChatStore: { getState: () => ({ apiKeys: h.apiKeys, selectedModelId: h.selected }) },
}));
vi.mock("@/modules/ai/lib/oauth", () => ({
  listOAuthAccounts: async () => h.oauth,
}));
vi.mock("@/modules/ai/cli/availability", () => ({
  refreshCliAvailability: async () => {},
  useCliAvailabilityStore: { getState: () => ({ paths: h.paths }) },
  providerAvailableInPicker: (p: string, keys: Record<string, string>, paths: Record<string, string | null>) =>
    p.startsWith("cli-") ? !!paths[p.slice(4)] : p === "chatgpt-codex" || !!keys[p],
}));
vi.mock("@/modules/ai/store/modelCatalogStore", () => ({
  storedCatalogProviders: async () => h.stored,
  refreshCatalogs: async (providers: string[], force = false) => {
    h.refreshed.push({ providers: [...providers].sort(), force });
  },
}));

import { useModelCatalogRefresh } from "./useModelCatalogRefresh";

async function settle() {
  for (let i = 0; i < 10; i++) await Promise.resolve();
  await vi.runOnlyPendingTimersAsync();
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  h.refreshed = [];
  h.stored = ["cli-codex"];
  h.oauth = [{ provider: "openai-codex", connected: true }];
  h.apiKeys = { openai: "sk-test" };
  h.paths = { codex: "/opt/homebrew/bin/codex" };
  h.selected = "gpt-6.2-sol";
});

afterEach(() => {
  h.cleanup?.();
  vi.useRealTimers();
});

describe("useModelCatalogRefresh", () => {
  it("does nothing until the AI subsystem is ready", async () => {
    useModelCatalogRefresh(false);
    await settle();
    expect(h.refreshed).toEqual([]);
  });

  it("refreshes the catalogues in use in the background after startup, without forcing", async () => {
    useModelCatalogRefresh(true);
    expect(h.refreshed).toEqual([]);
    await settle();
    expect(h.refreshed).toEqual([{ providers: ["chatgpt-codex", "cli-codex", "openai"], force: false }]);
  });

  it("lists API and subscription catalogues anew after a sign-in or key change", async () => {
    useModelCatalogRefresh(true);
    await settle();
    h.refreshed = [];
    h.keys?.();
    await settle();
    expect(h.refreshed).toEqual([
      { providers: ["chatgpt-codex", "openai"], force: true },
      { providers: ["chatgpt-codex", "cli-codex", "openai"], force: false },
    ]);
  });

  it("lists everything in use anew on the Settings refresh", async () => {
    useModelCatalogRefresh(true);
    await settle();
    h.refreshed = [];
    h.manual?.();
    await settle();
    expect(h.refreshed).toEqual([{ providers: ["chatgpt-codex", "cli-codex", "openai"], force: true }]);
  });

  it("lets the Settings refresh stand in for the key change it also announces", async () => {
    useModelCatalogRefresh(true);
    await settle();
    h.refreshed = [];
    h.keys?.();
    h.manual?.();
    await settle();
    expect(h.refreshed).toEqual([{ providers: ["chatgpt-codex", "cli-codex", "openai"], force: true }]);
  });

  it("stops listening when unmounted", async () => {
    useModelCatalogRefresh(true);
    h.cleanup?.();
    h.cleanup = null;
    await settle();
    expect(h.refreshed).toEqual([]);
  });
});
