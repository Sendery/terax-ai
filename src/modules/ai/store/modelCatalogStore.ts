import { LazyStore } from "@tauri-apps/plugin-store";
import { create } from "zustand";
import { allocateSpawnId, killCliAgent, readCliFingerprint, runCliAgent } from "../cli/bridge";
import { loadPiModels, usePiModelsStore } from "../cli/piModels";
import {
  parseVariantModelId,
  type ProviderId,
  rememberVariantLabel,
  variantModelId,
} from "../config";
import { needsRefresh } from "../lib/catalogRefresh";
import {
  CATALOG_SOURCES,
  type CatalogModel,
  type CatalogView,
  catalogFallback,
  claudeCodeModels,
  CODEX_MODELS_URL,
  listingError,
  parseApiModels,
  parseCodexCatalog,
  reconcileCatalog,
} from "../lib/modelCatalog";
import { oauthAccessToken } from "../lib/oauth";
import { proxyFetch } from "../lib/proxyFetch";
import { useChatStore } from "./chatStore";

export type CatalogEntry = {
  status: "loading" | "ready" | "error";
  /** True when the list came from the provider, not the built-in fallback. */
  live: boolean;
  /** When the models were listed; 0 when nothing was listed yet. */
  fetchedAt: number;
  /** When the last listing was tried, successful or not. */
  attemptedAt?: number;
  /** Where the models came from, for the picker: a CLI command, an API. */
  origin: string;
  /** The CLI build the list was taken from (see `agent_cli_fingerprint`). */
  fingerprint?: string;
  models: CatalogModel[];
  view: CatalogView;
  error?: string;
};

type State = { catalogs: Partial<Record<ProviderId, CatalogEntry>> };

export const useModelCatalogStore = create<State>(() => ({ catalogs: {} }));

const STORE_PATH = "terax-model-catalog.json";
// Lists written before version 2 could hold a failed CLI listing saved as an
// empty success, or a built-in list frozen at the version that wrote it; they
// are dropped rather than trusted.
const KEY = "catalogsV2";
const LEGACY_KEY = "catalogs";
const CLI_LIST_TIMEOUT_MS = 30_000;
const FINGERPRINT_TTL_MS = 30_000;
export const BUILT_IN_ORIGIN = "built-in list";

type PersistedEntry = {
  fetchedAt: number;
  models: CatalogModel[];
  origin?: string;
  fingerprint?: string;
};
type Persisted = Partial<Record<ProviderId, PersistedEntry>>;

const store = new LazyStore(STORE_PATH, { defaults: {}, autoSave: 500 });
let hydrated: Promise<void> | null = null;
const inflight = new Map<ProviderId, Promise<void>>();
const fingerprints = new Map<string, { value: string | null; at: number }>();

function readyEntry(
  provider: ProviderId,
  models: CatalogModel[],
  live: boolean,
  fetchedAt: number,
  origin: string,
  fingerprint?: string,
): CatalogEntry {
  const view = reconcileCatalog(provider, models, live);
  for (const m of view.extra) rememberVariantLabel(m.id, m.label);
  return {
    status: "ready",
    live,
    fetchedAt,
    attemptedAt: fetchedAt || undefined,
    origin,
    ...(fingerprint ? { fingerprint } : {}),
    models,
    view,
  };
}

function validModels(provider: ProviderId, value: unknown): CatalogModel[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (m): m is CatalogModel =>
      !!m &&
      typeof m.wire === "string" &&
      typeof m.label === "string" &&
      parseVariantModelId(variantModelId(provider, m.wire)) !== null,
  );
}

/** Load the saved catalogues once per window, without listing anything. */
export function hydrateCatalogs(): Promise<void> {
  hydrated ??= (async () => {
    const saved = ((await store.get<Persisted>(KEY).catch(() => null)) ?? {}) as Persisted;
    const catalogs: State["catalogs"] = {};
    for (const [provider, value] of Object.entries(saved) as [ProviderId, PersistedEntry | undefined][]) {
      const source = CATALOG_SOURCES[provider];
      if (!value || !source) continue;
      // The file is ours but may be stale or edited: keep only rows that
      // still form a valid model id, so the picker never renders a bad one.
      const models = validModels(provider, value.models);
      if (models.length === 0) continue;
      catalogs[provider] = readyEntry(
        provider,
        models,
        true,
        Number(value.fetchedAt) || 0,
        typeof value.origin === "string" ? value.origin : source.origin,
        typeof value.fingerprint === "string" ? value.fingerprint : undefined,
      );
    }
    useModelCatalogStore.setState((s) => ({ catalogs: { ...catalogs, ...s.catalogs } }));
  })();
  return hydrated;
}

function persist(): void {
  const out: Persisted = {};
  for (const [provider, value] of Object.entries(useModelCatalogStore.getState().catalogs) as [
    ProviderId,
    CatalogEntry | undefined,
  ][]) {
    // Only what a provider listed is worth keeping; fallbacks come from code.
    if (value?.live && value.models.length > 0) {
      out[provider] = {
        fetchedAt: value.fetchedAt,
        models: value.models,
        origin: value.origin,
        ...(value.fingerprint ? { fingerprint: value.fingerprint } : {}),
      };
    }
  }
  void store.set(KEY, out);
  void store.delete(LEGACY_KEY).catch(() => {});
}

type Listing = { models: CatalogModel[]; live: boolean; origin: string; fingerprint?: string };

/** No credential to list with: nothing is fetched or cached, so connecting
 *  one later lists the catalogue on the next look. */
const NO_CREDENTIAL = Symbol("no-credential");

async function anthropicOAuthHeaders(): Promise<Record<string, string> | null> {
  try {
    const token = await oauthAccessToken("anthropic");
    return {
      "x-api-key": token.token,
      "anthropic-version": "2023-06-01",
      // The same headers the chat sends with a subscription token.
      "anthropic-beta": "oauth-2025-04-20,claude-code-20250219",
      "anthropic-dangerous-direct-browser-access": "true",
      "x-app": "cli",
    };
  } catch {
    return null;
  }
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const res = await proxyFetch(url, { headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`.trim());
  return res.json();
}

async function fetchApi(
  provider: ProviderId,
  url: string,
  auth: string,
): Promise<CatalogModel[] | typeof NO_CREDENTIAL> {
  const key = useChatStore.getState().apiKeys[provider];
  let headers: Record<string, string> | null = {};
  if (auth !== "none" && !key) {
    // A Claude sign-in lists the same catalogue an API key does.
    headers = provider === "anthropic" ? await anthropicOAuthHeaders() : null;
    if (!headers) return NO_CREDENTIAL;
  } else if (auth === "bearer") {
    headers.Authorization = `Bearer ${key}`;
  } else if (auth === "anthropic") {
    headers["x-api-key"] = key ?? "";
    headers["anthropic-version"] = "2023-06-01";
  } else if (auth === "google") {
    headers["x-goog-api-key"] = key ?? "";
  }
  const models = parseApiModels(provider, await fetchJson(url, headers));
  if (models.length === 0) throw new Error("the provider listed no chat models");
  return models;
}

async function fetchCodexBackend(): Promise<CatalogModel[] | typeof NO_CREDENTIAL> {
  let token: Awaited<ReturnType<typeof oauthAccessToken>>;
  try {
    token = await oauthAccessToken("openai-codex");
  } catch {
    return NO_CREDENTIAL;
  }
  const json = await fetchJson(CODEX_MODELS_URL, {
    Authorization: `Bearer ${token.token}`,
    ...(token.accountId ? { "chatgpt-account-id": token.accountId } : {}),
    originator: "terax",
  });
  const models = parseCodexCatalog(json);
  if (models.length === 0) throw new Error("the Codex backend listed no models");
  return models;
}

async function listCli(argv: string[], parse: (lines: readonly string[]) => CatalogModel[]): Promise<CatalogModel[]> {
  const id = allocateSpawnId();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const timer = setTimeout(() => void killCliAgent(id), CLI_LIST_TIMEOUT_MS);
  let code: number | null;
  try {
    ({ code } = await runCliAgent(
      { id, argv, cwd: null },
      { onStdout: (line) => stdout.push(line), onStderr: (line) => stderr.push(line) },
    ));
  } finally {
    clearTimeout(timer);
  }
  const models = parse(stdout);
  // A CLI that is signed out or too old prints a reason and lists nothing;
  // that is a failure to report, never an empty catalogue to cache.
  if (models.length === 0) throw new Error(listingError(stderr, stdout, code));
  return models;
}

/** The CLI build on disk, read at most every 30 s per binary. */
async function cliFingerprint(bin: string): Promise<string | null> {
  const cached = fingerprints.get(bin);
  if (cached && Date.now() - cached.at < FINGERPRINT_TTL_MS) return cached.value;
  const value = await readCliFingerprint(bin);
  fingerprints.set(bin, { value, at: Date.now() });
  return value;
}

async function fetchCatalog(provider: ProviderId): Promise<Listing | typeof NO_CREDENTIAL> {
  const source = CATALOG_SOURCES[provider];
  if (!source) return { models: [], live: false, origin: BUILT_IN_ORIGIN };
  switch (source.kind) {
    case "static":
      return { models: source.models, live: false, origin: source.origin };
    case "api": {
      const models = await fetchApi(provider, source.url, source.auth);
      return models === NO_CREDENTIAL ? models : { models, live: true, origin: source.origin };
    }
    case "codex-backend": {
      const models = await fetchCodexBackend();
      return models === NO_CREDENTIAL ? models : { models, live: true, origin: source.origin };
    }
    case "cli": {
      const fingerprint = (await cliFingerprint(source.bin)) ?? undefined;
      const models = await listCli(source.argv, source.parse);
      return { models, live: true, origin: source.origin, fingerprint };
    }
    case "pi": {
      await loadPiModels(true);
      const pi = usePiModelsStore.getState();
      if (pi.status === "error") throw new Error(pi.error ?? "pi could not list its models");
      const models = pi.models.map((m) => ({
        wire: `${m.provider}/${m.model}`,
        label: `${m.provider}/${m.model}`,
      }));
      if (models.length === 0) throw new Error("pi listed no models");
      return { models, live: true, origin: source.origin };
    }
    case "claude-code": {
      await ensureCatalog("anthropic");
      const anthropic = useModelCatalogStore.getState().catalogs.anthropic;
      const live = !!anthropic?.live && anthropic.models.length > 0;
      return {
        models: claudeCodeModels(live ? anthropic.models : null),
        live,
        origin: live ? `${source.origin} and ${anthropic.origin}` : `${source.origin} and the ${BUILT_IN_ORIGIN}`,
      };
    }
  }
}

function setEntry(provider: ProviderId, next: CatalogEntry): void {
  useModelCatalogStore.setState((s) => ({ catalogs: { ...s.catalogs, [provider]: next } }));
}

/**
 * Make a provider's catalogue available, listing it when missing, stale,
 * taken from an older CLI build, or forced. It runs when the picker shows the
 * provider and from the background refresh (`refreshCatalogs`), never on a
 * timer. A failure keeps the last good list, or the source's fallback when
 * nothing was ever listed, and records the error.
 */
export async function ensureCatalog(provider: ProviderId, force = false): Promise<void> {
  const source = CATALOG_SOURCES[provider];
  if (!source) return;
  await hydrateCatalogs();
  const running = inflight.get(provider);
  if (running) return running;
  const current = useModelCatalogStore.getState().catalogs[provider];
  const fingerprint = source.kind === "cli" && current?.live ? await cliFingerprint(source.bin) : null;
  if (!needsRefresh(current, Date.now(), { force, fingerprint })) return;
  // The fingerprint read yielded; another caller may have started meanwhile.
  const started = inflight.get(provider);
  if (started) return started;
  const fallback = () => readyEntry(provider, catalogFallback(provider), false, 0, BUILT_IN_ORIGIN);
  setEntry(provider, { ...(current ?? fallback()), status: "loading" });
  const job = fetchCatalog(provider)
    .then((listing) => {
      const now = Date.now();
      if (listing === NO_CREDENTIAL) {
        // Signed out since the last listing: keep what was listed, marked as
        // not current, rather than pretending the provider listed nothing.
        setEntry(provider, current?.live ? { ...current, status: "ready", attemptedAt: now } : fallback());
        return;
      }
      setEntry(
        provider,
        readyEntry(provider, listing.models, listing.live, listing.live ? now : 0, listing.origin, listing.fingerprint),
      );
      if (listing.live) persist();
    })
    .catch((e: unknown) => {
      const message = e instanceof Error ? e.message : String(e);
      const kept = current && current.models.length > 0 ? current : fallback();
      setEntry(provider, { ...kept, status: "error", error: message, attemptedAt: Date.now() });
    })
    .finally(() => inflight.delete(provider));
  inflight.set(provider, job);
  return job;
}

/**
 * Refresh several catalogues one after another (a CLI listing spawns the
 * CLI, so they never run all at once). Each still obeys `ensureCatalog`'s
 * freshness rules unless forced.
 */
export async function refreshCatalogs(providers: readonly ProviderId[], force = false): Promise<void> {
  for (const provider of providers) {
    await ensureCatalog(provider, force).catch(() => {});
  }
}

/** Providers with a saved catalogue, i.e. the ones the user has browsed. */
export async function storedCatalogProviders(): Promise<ProviderId[]> {
  await hydrateCatalogs();
  return Object.keys(useModelCatalogStore.getState().catalogs) as ProviderId[];
}
