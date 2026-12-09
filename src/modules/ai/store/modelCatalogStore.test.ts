import { beforeEach, describe, expect, it, vi } from "vitest";
import codexCatalog from "../lib/fixtures/codex-debug-models.json";

const fake = vi.hoisted(() => {
  const data = new Map<string, unknown>();
  return {
    data,
    run: {
      stdout: [] as string[],
      stderr: [] as string[],
      code: 0 as number | null,
      reject: null as Error | null,
      calls: [] as string[][],
    },
    fingerprint: "codex|1|1" as string | null,
    apiKeys: {} as Record<string, string>,
    oauth: null as { token: string; accountId: string | null } | null,
    fetchJson: null as unknown,
    fetchCalls: [] as { url: string; headers: Record<string, string> }[],
  };
});

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    async get(key: string) {
      return fake.data.get(key);
    }
    async set(key: string, value: unknown) {
      fake.data.set(key, structuredClone(value));
    }
    async delete(key: string) {
      return fake.data.delete(key);
    }
  },
}));

vi.mock("../cli/bridge", () => ({
  allocateSpawnId: () => 1,
  killCliAgent: async () => {},
  readCliFingerprint: async () => fake.fingerprint,
  runCliAgent: async (
    args: { argv: string[] },
    handlers: { onStdout: (l: string) => void; onStderr?: (l: string) => void },
  ) => {
    fake.run.calls.push(args.argv);
    if (fake.run.reject) throw fake.run.reject;
    for (const line of fake.run.stdout) handlers.onStdout(line);
    for (const line of fake.run.stderr) handlers.onStderr?.(line);
    return { code: fake.run.code };
  },
}));

vi.mock("../cli/piModels", () => ({
  loadPiModels: async () => {},
  usePiModelsStore: { getState: () => ({ status: "ready", models: [], error: null }) },
}));

vi.mock("../lib/oauth", () => ({
  oauthAccessToken: async () => {
    if (!fake.oauth) throw new Error("not connected");
    return { ...fake.oauth, expires: 0 };
  },
}));

vi.mock("../lib/proxyFetch", () => ({
  proxyFetch: async (url: string, init: { headers: Record<string, string> }) => {
    fake.fetchCalls.push({ url, headers: init.headers });
    return {
      ok: true,
      status: 200,
      statusText: "OK",
      json: async () => fake.fetchJson,
    };
  },
}));

vi.mock("./chatStore", () => ({
  useChatStore: { getState: () => ({ apiKeys: fake.apiKeys }) },
}));

const CODEX_LINE = JSON.stringify(codexCatalog);

async function load() {
  vi.resetModules();
  return await import("./modelCatalogStore");
}

beforeEach(() => {
  fake.data.clear();
  fake.run.stdout = [];
  fake.run.stderr = [];
  fake.run.code = 0;
  fake.run.reject = null;
  fake.run.calls = [];
  fake.fingerprint = "codex|1|1";
  fake.apiKeys = {};
  fake.oauth = null;
  fake.fetchJson = null;
  fake.fetchCalls = [];
});

describe("Codex CLI catalogue", () => {
  it("lists through codex debug models and saves the list with the CLI build", async () => {
    fake.run.stdout = [CODEX_LINE];
    const store = await load();
    await store.ensureCatalog("cli-codex");
    const entry = store.useModelCatalogStore.getState().catalogs["cli-codex"];
    expect(fake.run.calls).toEqual([["codex", "debug", "models"]]);
    expect(entry?.status).toBe("ready");
    expect(entry?.live).toBe(true);
    expect(entry?.origin).toBe("codex debug models");
    expect(entry?.view.extra[0]?.id).toBe("cli-codex::gpt-6.2-sol");
    const saved = fake.data.get("catalogsV2") as Record<string, { fingerprint: string; models: unknown[] }>;
    expect(saved["cli-codex"].fingerprint).toBe("codex|1|1");
    expect(saved["cli-codex"].models).toHaveLength(8);
  });

  it("lists again when the installed Codex changes, and not before", async () => {
    fake.run.stdout = [CODEX_LINE];
    let store = await load();
    await store.ensureCatalog("cli-codex");
    store = await load();
    await store.ensureCatalog("cli-codex");
    expect(fake.run.calls).toHaveLength(1);
    fake.fingerprint = "codex|2|2";
    store = await load();
    await store.ensureCatalog("cli-codex");
    expect(fake.run.calls).toHaveLength(2);
  });

  it("shows the built-in Codex models when the CLI cannot list, without caching the failure", async () => {
    fake.run.stderr = ["error: unrecognized subcommand 'debug'"];
    fake.run.code = 2;
    const store = await load();
    await store.ensureCatalog("cli-codex");
    const entry = store.useModelCatalogStore.getState().catalogs["cli-codex"];
    expect(entry?.status).toBe("error");
    expect(entry?.error).toBe("unrecognized subcommand 'debug'");
    expect(entry?.live).toBe(false);
    expect(entry?.models.map((m) => m.wire)).toContain("gpt-6.2-sol");
    expect(fake.data.get("catalogsV2")).toBeUndefined();
    // Not retried on the next picker open.
    await store.ensureCatalog("cli-codex");
    expect(fake.run.calls).toHaveLength(1);
  });
});

describe("failures keep the last good list", () => {
  it("keeps a listed Antigravity catalogue when agy is later signed out", async () => {
    fake.run.stdout = ["gemini-4-neon-high\tGemini 4 Neon (High)"];
    const store = await load();
    await store.ensureCatalog("cli-agy");
    fake.run.stdout = [];
    fake.run.stderr = [
      "Fetching available models...",
      "Error: Please sign in to view available models. Launch the CLI without arguments to sign in.",
    ];
    fake.run.code = 1;
    await store.ensureCatalog("cli-agy", true);
    const entry = store.useModelCatalogStore.getState().catalogs["cli-agy"];
    expect(entry?.status).toBe("error");
    expect(entry?.error).toMatch(/^Please sign in/);
    expect(entry?.models).toEqual([{ wire: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" }]);
    expect(entry?.live).toBe(true);
    const saved = fake.data.get("catalogsV2") as Record<string, { models: unknown[] }>;
    expect(saved["cli-agy"].models).toHaveLength(1);
  });

  it("never saves an empty listing as a catalogue", async () => {
    fake.run.stdout = ["Fetching available models..."];
    const store = await load();
    await store.ensureCatalog("cli-agy");
    expect(store.useModelCatalogStore.getState().catalogs["cli-agy"]?.status).toBe("error");
    expect(fake.data.get("catalogsV2")).toBeUndefined();
  });

  it("drops catalogues saved by builds that could cache a failure", async () => {
    fake.data.set("catalogs", { "cli-agy": { fetchedAt: Date.now(), live: true, models: [] } });
    fake.run.stdout = ["gemini-4-neon\tGemini 4 Neon"];
    const store = await load();
    await store.ensureCatalog("cli-agy");
    expect(fake.run.calls).toHaveLength(1);
    expect(fake.data.has("catalogs")).toBe(false);
  });
});

describe("subscription catalogues", () => {
  it("lists the ChatGPT subscription from the Codex backend with the sign-in", async () => {
    fake.oauth = { token: "tok", accountId: "acct" };
    fake.fetchJson = codexCatalog;
    const store = await load();
    await store.ensureCatalog("chatgpt-codex");
    expect(fake.fetchCalls[0].url).toMatch(/^https:\/\/chatgpt\.com\/backend-api\/codex\/models\?client_version=/);
    expect(fake.fetchCalls[0].headers).toMatchObject({
      Authorization: "Bearer tok",
      "chatgpt-account-id": "acct",
    });
    const entry = store.useModelCatalogStore.getState().catalogs["chatgpt-codex"];
    expect(entry?.live).toBe(true);
    expect(entry?.view.extra.map((m) => m.id)).toContain("chatgpt-codex::gpt-6.1-sol");
  });

  it("asks nothing and caches nothing while signed out, so signing in lists at once", async () => {
    const store = await load();
    await store.ensureCatalog("chatgpt-codex");
    expect(fake.fetchCalls).toHaveLength(0);
    expect(store.useModelCatalogStore.getState().catalogs["chatgpt-codex"]?.live).toBe(false);
    fake.oauth = { token: "tok", accountId: null };
    fake.fetchJson = codexCatalog;
    await store.ensureCatalog("chatgpt-codex");
    expect(fake.fetchCalls).toHaveLength(1);
    expect(store.useModelCatalogStore.getState().catalogs["chatgpt-codex"]?.live).toBe(true);
  });

  it("lists Anthropic with a Claude sign-in when there is no key, and Claude Code follows it", async () => {
    fake.oauth = { token: "tok", accountId: null };
    fake.fetchJson = { data: [{ id: "claude-sonnet-6", display_name: "Claude Sonnet 6" }] };
    const store = await load();
    await store.ensureCatalog("cli-claude");
    expect(fake.fetchCalls[0].headers["x-api-key"]).toBe("tok");
    const claude = store.useModelCatalogStore.getState().catalogs["cli-claude"];
    expect(claude?.live).toBe(true);
    expect(claude?.models.map((m) => m.wire)).toEqual(["opus", "sonnet", "haiku", "fable", "opusplan", "claude-sonnet-6"]);
  });

  it("gives Claude Code its aliases and the built-in names without any credential", async () => {
    const store = await load();
    await store.ensureCatalog("cli-claude");
    const claude = store.useModelCatalogStore.getState().catalogs["cli-claude"];
    expect(claude?.live).toBe(false);
    expect(claude?.models.map((m) => m.wire)).toContain("claude-opus-5-5");
  });
});

describe("refreshCatalogs", () => {
  it("lists providers one at a time and forces when asked", async () => {
    fake.run.stdout = [CODEX_LINE];
    const store = await load();
    await store.refreshCatalogs(["cli-codex", "cli-codex"]);
    expect(fake.run.calls).toHaveLength(1);
    await store.refreshCatalogs(["cli-codex"], true);
    expect(fake.run.calls).toHaveLength(2);
  });
});
