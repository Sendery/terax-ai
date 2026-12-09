import {
  builtInModelIdFor,
  MODELS,
  type ProviderId,
  variantModelId,
} from "@/modules/ai/config";

/** One model as a provider or CLI names it. */
export type CatalogModel = { wire: string; label: string };

export type CatalogSource =
  | {
      kind: "api";
      url: string;
      auth: "bearer" | "anthropic" | "google" | "none";
      origin: string;
    }
  /** The ChatGPT subscription: the Codex backend's catalogue, read with the
   *  sign-in Terax already holds for it. */
  | { kind: "codex-backend"; origin: string }
  | {
      kind: "cli";
      /** Binary whose install fingerprint invalidates the cached list. */
      bin: string;
      argv: string[];
      parse: (stdout: readonly string[]) => CatalogModel[];
      /** Shown while the CLI cannot list (missing, signed out, too old). */
      fallback?: CatalogModel[];
      origin: string;
    }
  | { kind: "pi"; origin: string }
  /** Claude Code has no list command: its aliases plus the Anthropic
   *  catalogue (live when an API key or a Claude sign-in is configured). */
  | { kind: "claude-code"; origin: string }
  | { kind: "static"; models: CatalogModel[]; origin: string };

/** How long a fetched catalogue is trusted before it is fetched again. */
export const CATALOG_TTL_MS = 24 * 60 * 60 * 1000;
/** A failed listing is not retried on every picker open. */
export const CATALOG_RETRY_MS = 5 * 60 * 1000;
export const CATALOG_MAX_MODELS = 1000;
/** Larger than any catalogue seen (Codex prints about 840 KB). */
export const CATALOG_MAX_JSON_CHARS = 8 * 1024 * 1024;

/**
 * The Codex client version Terax presents to the Codex backend's `/models`.
 * The backend filters its catalogue by each model's `minimal_client_version`,
 * so this follows the Codex CLI release the list was last checked against.
 */
export const CODEX_CLIENT_VERSION = "0.175.0";
export const CODEX_MODELS_URL = `https://chatgpt.com/backend-api/codex/models?client_version=${CODEX_CLIENT_VERSION}`;

const WIRE_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;
const ANSI_RE = /\u001b\[[0-9;?]*[A-Za-z]/g;

function staticWires(vendor: ProviderId): CatalogModel[] {
  return MODELS.filter((m) => m.provider === vendor).map((m) => ({
    wire: m.id,
    label: m.label,
  }));
}

function wireOfBuiltIn(provider: ProviderId, id: string): string {
  return provider === "chatgpt-codex" && id.startsWith("codex-") ? id.slice(6) : id;
}

/** The built-in ChatGPT subscription models under the names Codex uses. */
export function codexFallbackModels(): CatalogModel[] {
  return MODELS.filter((m) => m.provider === "chatgpt-codex").map((m) => ({
    wire: wireOfBuiltIn("chatgpt-codex", m.id),
    label: m.label,
  }));
}

function dedupe(models: readonly CatalogModel[]): CatalogModel[] {
  const unique = new Map<string, CatalogModel>();
  for (const m of models) if (!unique.has(m.wire)) unique.set(m.wire, m);
  return [...unique.values()].slice(0, CATALOG_MAX_MODELS);
}

function cleanLine(line: string): string {
  return line.replace(ANSI_RE, "").trim();
}

function parseJson(text: string): unknown {
  if (!text || text.length > CATALOG_MAX_JSON_CHARS) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const AGY_NOISE = /^(fetching|loading|error|warning|please|note|available models)\b/i;
const AGY_HEADER = /^(id|model|name)\s*(\t|\s{2,})\s*(name|label|display|description)\b/i;

/**
 * `agy models`: `<id>\t<label>` rows (agy 1.5.12), tolerating a header, a
 * column layout padded with spaces, bare ids, colour codes and the progress
 * and sign-in lines agy prints. A JSON list of `{id, label}` is read too.
 */
export function parseAgyModels(lines: readonly string[]): CatalogModel[] {
  const text = lines.join("\n").trim();
  if (text.startsWith("[") || text.startsWith("{")) {
    const fromJson = parseAgyJson(parseJson(text));
    if (fromJson.length > 0) return fromJson;
  }
  const out: CatalogModel[] = [];
  for (const raw of lines) {
    const line = cleanLine(raw);
    if (!line || AGY_NOISE.test(line) || AGY_HEADER.test(line)) continue;
    let wire: string | undefined;
    let label: string | undefined;
    if (line.includes("\t")) {
      [wire, label] = line.split("\t").map((part) => part.trim());
    } else {
      const columns = /^(\S+)\s{2,}(.+)$/.exec(line);
      if (columns) [, wire, label] = columns;
      else if (!/\s/.test(line)) wire = line;
    }
    if (wire && WIRE_RE.test(wire)) out.push({ wire, label: label?.trim() || wire });
  }
  return dedupe(out);
}

function parseAgyJson(json: unknown): CatalogModel[] {
  const list = Array.isArray(json) ? json : (json as Record<string, unknown> | null)?.models;
  if (!Array.isArray(list)) return [];
  const out: CatalogModel[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const wire = row.id ?? row.name;
    const label = row.label ?? row.displayName ?? row.display_name;
    if (typeof wire !== "string" || !WIRE_RE.test(wire)) continue;
    out.push({ wire, label: typeof label === "string" && label.trim() ? label.trim() : wire });
  }
  return dedupe(out);
}

/** `opencode models`: one `provider/model` per line. */
export function parseOpencodeModels(lines: readonly string[]): CatalogModel[] {
  const out: CatalogModel[] = [];
  for (const line of lines) {
    const wire = cleanLine(line);
    if (wire.includes("/") && WIRE_RE.test(wire)) out.push({ wire, label: wire });
  }
  return dedupe(out);
}

/**
 * The Codex model catalogue: what `codex debug models` prints and what the
 * Codex backend's `/models` returns, `{ models: [{ slug, display_name,
 * visibility, priority, ... }] }`. Codex's own picker shows the models whose
 * visibility is `list`, ordered by priority, and so does this.
 */
export function parseCodexCatalog(json: unknown): CatalogModel[] {
  const list = (json as Record<string, unknown> | null)?.models;
  if (!Array.isArray(list)) return [];
  const listed: { wire: string; label: string; priority: number }[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const m = item as Record<string, unknown>;
    if (typeof m.slug !== "string" || !WIRE_RE.test(m.slug)) continue;
    if (m.visibility !== undefined && m.visibility !== "list") continue;
    const label =
      typeof m.display_name === "string" && m.display_name.trim() ? m.display_name.trim() : m.slug;
    const priority = typeof m.priority === "number" ? m.priority : Number.MAX_SAFE_INTEGER;
    listed.push({ wire: m.slug, label, priority });
  }
  listed.sort((a, b) => a.priority - b.priority);
  return dedupe(listed.map(({ wire, label }) => ({ wire, label })));
}

/** `codex debug models` prints the catalogue as one JSON line. */
export function parseCodexDebugModels(lines: readonly string[]): CatalogModel[] {
  return parseCodexCatalog(parseJson(lines.join("\n").trim()));
}

/** Claude Code's model aliases. They always resolve to the newest model of
 *  their family, so they never go stale. */
export const CLAUDE_CODE_ALIASES: readonly CatalogModel[] = [
  { wire: "opus", label: "Opus (latest)" },
  { wire: "sonnet", label: "Sonnet (latest)" },
  { wire: "haiku", label: "Haiku (latest)" },
  { wire: "fable", label: "Fable (latest)" },
  { wire: "opusplan", label: "Opus to plan, Sonnet to build" },
];

/** Claude Code's list: its aliases, then the Anthropic catalogue (the live one
 *  when there is one, else the built-in names). */
export function claudeCodeModels(anthropic: readonly CatalogModel[] | null): CatalogModel[] {
  const names = anthropic && anthropic.length > 0 ? anthropic : staticWires("anthropic");
  return dedupe([...CLAUDE_CODE_ALIASES, ...names.filter((m) => m.wire.startsWith("claude-"))]);
}

/**
 * Where each provider's catalogue comes from. API providers list theirs at
 * `/models`; the ChatGPT subscription asks the Codex backend; CLIs that can
 * list models are asked (Codex through `codex debug models`, which uses the
 * CLI's own sign-in, cache and backend); Claude Code combines its aliases
 * with the Anthropic list; Copilot only documents `auto`.
 */
export const CATALOG_SOURCES: Partial<Record<ProviderId, CatalogSource>> = {
  openai: { kind: "api", url: "https://api.openai.com/v1/models", auth: "bearer", origin: "OpenAI API" },
  anthropic: {
    kind: "api",
    url: "https://api.anthropic.com/v1/models?limit=1000",
    auth: "anthropic",
    origin: "Anthropic API",
  },
  google: {
    kind: "api",
    url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
    auth: "google",
    origin: "Gemini API",
  },
  xai: { kind: "api", url: "https://api.x.ai/v1/models", auth: "bearer", origin: "xAI API" },
  cerebras: { kind: "api", url: "https://api.cerebras.ai/v1/models", auth: "bearer", origin: "Cerebras API" },
  groq: { kind: "api", url: "https://api.groq.com/openai/v1/models", auth: "bearer", origin: "Groq API" },
  deepseek: { kind: "api", url: "https://api.deepseek.com/models", auth: "bearer", origin: "DeepSeek API" },
  mistral: { kind: "api", url: "https://api.mistral.ai/v1/models", auth: "bearer", origin: "Mistral API" },
  openrouter: { kind: "api", url: "https://openrouter.ai/api/v1/models", auth: "none", origin: "OpenRouter" },
  "chatgpt-codex": { kind: "codex-backend", origin: "Codex backend" },
  "cli-codex": {
    kind: "cli",
    bin: "codex",
    argv: ["codex", "debug", "models"],
    parse: parseCodexDebugModels,
    fallback: codexFallbackModels(),
    origin: "codex debug models",
  },
  "cli-agy": { kind: "cli", bin: "agy", argv: ["agy", "models"], parse: parseAgyModels, origin: "agy models" },
  "cli-opencode": {
    kind: "cli",
    bin: "opencode",
    argv: ["opencode", "models"],
    parse: parseOpencodeModels,
    origin: "opencode models",
  },
  "cli-pi": { kind: "pi", origin: "pi --list-models" },
  "cli-claude": { kind: "claude-code", origin: "Claude Code aliases" },
  "cli-copilot": {
    kind: "static",
    models: [{ wire: "auto", label: "Auto (Copilot picks)" }],
    origin: "Copilot",
  },
};

/** What a catalogue holds before anything was listed: the fallback a source
 *  declares, or nothing. */
export function catalogFallback(provider: ProviderId): CatalogModel[] {
  const source = CATALOG_SOURCES[provider];
  if (!source) return [];
  if (source.kind === "static") return source.models;
  if (source.kind === "claude-code") return claudeCodeModels(null);
  if (source.kind === "cli") return source.fallback ?? [];
  return [];
}

const NON_CHAT =
  /(embed|embedding|tts|whisper|transcribe|dall-e|image|imagen|audio|moderation|realtime|search|rerank|veo|aqa|davinci|babbage|guard|lyria|genie|robotics|banana|-live)/i;

function rows(json: unknown, key: string): Record<string, unknown>[] {
  const list = (json as Record<string, unknown> | null)?.[key];
  return Array.isArray(list)
    ? list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    : [];
}

/** Chat models out of a provider's `/models` reply. Unknown shapes yield an
 *  empty list, which callers treat as a failed listing. */
export function parseApiModels(provider: ProviderId, json: unknown): CatalogModel[] {
  const out: CatalogModel[] = [];
  const push = (wire: unknown, label: unknown) => {
    if (typeof wire !== "string" || !WIRE_RE.test(wire) || NON_CHAT.test(wire)) return;
    out.push({ wire, label: typeof label === "string" && label.trim() ? label.trim() : wire });
  };
  if (provider === "google") {
    for (const m of rows(json, "models")) {
      const methods = m.supportedGenerationMethods;
      if (Array.isArray(methods) && !methods.includes("generateContent")) continue;
      const name = typeof m.name === "string" ? m.name.replace(/^models\//, "") : null;
      push(name, m.displayName);
    }
  } else {
    for (const m of rows(json, "data")) push(m.id, m.display_name ?? m.name);
  }
  return dedupe(out);
}

export type CatalogView = {
  /** Picker ids for models the built-in list does not have. */
  extra: { id: string; wire: string; label: string }[];
  /** Built-in ids the provider no longer lists. Only for live catalogues. */
  unlisted: Set<string>;
};

/**
 * Reconcile a catalogue with the built-in list. For an API provider a model
 * already built in keeps its built-in entry (and its capability scores); the
 * rest become variants. For a CLI every listed model is a variant of the CLI.
 */
export function reconcileCatalog(
  provider: ProviderId,
  models: readonly CatalogModel[],
  live: boolean,
): CatalogView {
  const isCli = provider.startsWith("cli-");
  const extra = models
    .filter((m) => isCli || !builtInModelIdFor(provider, m.wire))
    .map((m) => ({ id: variantModelId(provider, m.wire), wire: m.wire, label: m.label }));
  const listed = new Set(models.map((m) => m.wire));
  const unlisted =
    live && !isCli && models.length > 0
      ? new Set(
          MODELS.filter(
            (m) =>
              m.provider === provider &&
              !m.id.endsWith("-custom") &&
              !listed.has(wireOfBuiltIn(provider, m.id)),
          ).map((m) => m.id as string),
        )
      : new Set<string>();
  return { extra, unlisted };
}

/** The line of CLI output worth showing as the reason a listing failed. */
export function listingError(
  stderr: readonly string[],
  stdout: readonly string[],
  code: number | null,
): string {
  for (const stream of [stderr, stdout]) {
    for (let i = stream.length - 1; i >= 0; i--) {
      const line = cleanLine(stream[i]).replace(/^error:\s*/i, "");
      if (line && !/^(fetching|loading)\b/i.test(line)) return line.slice(0, 300);
    }
  }
  return code === null || code === 0
    ? "the CLI listed no models"
    : `the CLI exited with code ${code} and listed no models`;
}
