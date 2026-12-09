export const KEYRING_SERVICE = "terax-ai";

export type ProviderId =
  | "openai"
  | "anthropic"
  | "google"
  | "xai"
  | "cerebras"
  | "groq"
  | "deepseek"
  | "mistral"
  | "openrouter"
  | "openai-compatible"
  | "lmstudio"
  | "mlx"
  | "ollama"
  | "chatgpt-codex"
  | "cli-claude"
  | "cli-codex"
  | "cli-cursor"
  | "cli-opencode"
  | "cli-pi"
  | "cli-agy"
  | "cli-copilot";

/** Providers backed by a locally-installed agent CLI (no API key, runs the
 *  agent's own tool loop). Maps each provider to its CLI agent id. */
export const CLI_PROVIDERS: Partial<
  Record<ProviderId, "claude" | "codex" | "cursor" | "opencode" | "pi" | "agy" | "copilot">
> = {
  "cli-claude": "claude",
  "cli-codex": "codex",
  "cli-cursor": "cursor",
  "cli-opencode": "opencode",
  "cli-pi": "pi",
  "cli-agy": "agy",
  "cli-copilot": "copilot",
};

export function isCliProvider(id: ProviderId): boolean {
  return id in CLI_PROVIDERS;
}

/** Ids understood by the Rust OAuth module. Not the same namespace as
 *  `ProviderId`: one Terax provider maps to at most one subscription login. */
export type OAuthProviderId = "anthropic" | "openai-codex";

/** Providers that can be authorised with a browser sign-in instead of (or as
 *  well as) an API key. Anthropic accepts both; the ChatGPT subscription has no
 *  API key at all, so OAuth is the only way in. */
export const OAUTH_PROVIDERS: Partial<Record<ProviderId, OAuthProviderId>> = {
  anthropic: "anthropic",
  "chatgpt-codex": "openai-codex",
};

export function oauthProviderFor(id: ProviderId): OAuthProviderId | null {
  return OAUTH_PROVIDERS[id] ?? null;
}

/** True when a browser sign-in is the only way to authorise this provider. */
export function providerRequiresOAuth(id: ProviderId): boolean {
  return oauthProviderFor(id) !== null && !providerSupportsKey(id);
}

export type ProviderInfo = {
  id: ProviderId;
  label: string;
  keyringAccount: string;
  keyPrefix: string | null;
  consoleUrl: string;
  /** Provider accepts (but does not require) an API key. */
  keyOptional?: boolean;
};

export const PROVIDERS: readonly ProviderInfo[] = [
  {
    id: "openai",
    label: "OpenAI",
    keyringAccount: "openai-api-key",
    keyPrefix: "sk-",
    consoleUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "anthropic",
    label: "Anthropic",
    keyringAccount: "anthropic-api-key",
    keyPrefix: "sk-ant-",
    consoleUrl: "https://console.anthropic.com/settings/keys",
  },
  {
    id: "google",
    label: "Google",
    keyringAccount: "google-api-key",
    keyPrefix: null,
    consoleUrl: "https://aistudio.google.com/apikey",
  },
  {
    id: "xai",
    label: "xAI",
    keyringAccount: "xai-api-key",
    keyPrefix: "xai-",
    consoleUrl: "https://console.x.ai/",
  },
  {
    id: "cerebras",
    label: "Cerebras",
    keyringAccount: "cerebras-api-key",
    keyPrefix: "csk-",
    consoleUrl: "https://cloud.cerebras.ai/",
  },
  {
    id: "groq",
    label: "Groq",
    keyringAccount: "groq-api-key",
    keyPrefix: "gsk_",
    consoleUrl: "https://console.groq.com/keys",
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    keyringAccount: "deepseek-api-key",
    keyPrefix: "sk-",
    consoleUrl: "https://platform.deepseek.com/api_keys",
  },
  {
    id: "mistral",
    label: "Mistral",
    keyringAccount: "mistral-api-key",
    keyPrefix: null,
    consoleUrl: "https://console.mistral.ai/api-keys/",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    keyringAccount: "openrouter-api-key",
    keyPrefix: "sk-or-",
    consoleUrl: "https://openrouter.ai/keys",
  },
  {
    id: "openai-compatible",
    label: "OpenAI Compatible",
    keyringAccount: "openai-compatible-api-key",
    keyPrefix: null,
    consoleUrl: "https://platform.openai.com/docs/api-reference",
    keyOptional: true,
  },
  {
    id: "lmstudio",
    label: "LM Studio",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://lmstudio.ai/docs/basics/server",
  },
  {
    id: "mlx",
    label: "MLX",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://github.com/ml-explore/mlx-lm/blob/main/mlx_lm/SERVER.md",
  },
  {
    id: "ollama",
    label: "Ollama",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://ollama.com/download",
  },
  {
    id: "chatgpt-codex",
    label: "ChatGPT (Codex)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://chatgpt.com/codex",
  },
  {
    id: "cli-claude",
    label: "Claude Code (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://docs.anthropic.com/en/docs/claude-code",
  },
  {
    id: "cli-codex",
    label: "Codex (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://github.com/openai/codex",
  },
  {
    id: "cli-cursor",
    label: "Cursor Agent (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://docs.cursor.com/cli",
  },
  {
    id: "cli-opencode",
    label: "OpenCode (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://opencode.ai/docs",
  },
  {
    id: "cli-pi",
    label: "Pi (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://pi.dev",
  },
  {
    id: "cli-agy",
    label: "Antigravity (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://antigravity.google",
  },
  {
    id: "cli-copilot",
    label: "GitHub Copilot (CLI)",
    keyringAccount: "",
    keyPrefix: null,
    consoleUrl: "https://docs.github.com/en/copilot/how-tos/copilot-cli",
  },
] as const;

export type CustomEndpoint = {
  id: string;
  name: string;
  baseURL: string;
  modelId: string;
  contextLimit: number;
};

const COMPAT_MODEL_PREFIX = "compat-";

export function compatModelIdForEndpoint(endpointId: string): string {
  return `${COMPAT_MODEL_PREFIX}${endpointId}`;
}

export function isCompatModelId(modelId: string): boolean {
  return modelId.startsWith(COMPAT_MODEL_PREFIX);
}

export function endpointIdFromCompatModel(modelId: string): string {
  return isCompatModelId(modelId)
    ? modelId.slice(COMPAT_MODEL_PREFIX.length)
    : "";
}

/** One-shot migration of the legacy single OpenAI-compatible config into the
 *  named-endpoint list. Returns one endpoint when the old base URL + model id
 *  were both set, else empty. `id` is supplied by the caller to stay pure. */
export function migrateLegacyCompatEndpoint(
  baseURL: string,
  modelId: string,
  contextLimit: number,
  id: string,
): CustomEndpoint[] {
  if (!baseURL.trim() || !modelId.trim()) return [];
  return [{ id, name: "Custom endpoint", baseURL, modelId, contextLimit }];
}

export function getProvider(id: ProviderId): ProviderInfo {
  const p = PROVIDERS.find((x) => x.id === id);
  if (!p) throw new Error(`Unknown provider: ${id}`);
  return p;
}

/** 1 (lowest) – 5 (highest). For `cost`, higher = cheaper. */
export type CapabilityScore = 1 | 2 | 3 | 4 | 5;

export type ModelCapabilities = {
  intelligence: CapabilityScore;
  speed: CapabilityScore;
  cost: CapabilityScore;
};

export type ModelTag = "vision" | "reasoning" | "tools" | "coding";

export type ModelInfo = {
  id: string;
  provider: ProviderId;
  label: string;
  /** One short word for the dropdown trigger. */
  hint: string;
  /** One-line marketing-style description shown under the label. */
  description: string;
  capabilities: ModelCapabilities;
  tags?: readonly ModelTag[];
};

export const MODELS = [
  // ── OpenAI ────────────────────────────────────────────────────────────────
  {
    id: "gpt-6.2-astra",
    provider: "openai",
    label: "GPT-6.2 Astra",
    hint: "Flagship",
    description: "OpenAI's most capable model for complex coding and professional work.",
    capabilities: { intelligence: 5, speed: 3, cost: 2 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-6.2-sol",
    provider: "openai",
    label: "GPT-6.2 Sol",
    hint: "Balanced",
    description: "Go-to model for coding, agents and everyday work.",
    capabilities: { intelligence: 5, speed: 4, cost: 3 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-6.1-terra",
    provider: "openai",
    label: "GPT-6.1 Terra",
    hint: "Fast",
    description: "Fast and efficient, strong at visual reasoning and computer use.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-6-luna",
    provider: "openai",
    label: "GPT-6 Luna",
    hint: "Fastest",
    description: "Most efficient model for focused, high-volume tasks.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["vision", "reasoning", "tools"],
  },
  {
    id: "gpt-6-astra",
    provider: "openai",
    label: "GPT-6 Astra",
    hint: "Previous",
    description: "Previous-generation flagship for computer use, browsing and software engineering.",
    capabilities: { intelligence: 5, speed: 3, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-5.5",
    provider: "openai",
    label: "GPT-5.5",
    hint: "Legacy",
    description: "Previous-generation frontier reasoning and code.",
    capabilities: { intelligence: 5, speed: 3, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-5.5-pro",
    provider: "openai",
    label: "GPT-5.5 Pro",
    hint: "Max",
    description: "Highest-accuracy version for the hardest professional and agentic tasks.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gpt-5.4-mini",
    provider: "openai",
    label: "GPT-5.4 mini",
    hint: "Fast",
    description: "Snappy default at low cost.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["vision", "tools"],
  },

  // ── Anthropic ─────────────────────────────────────────────────────────────
  {
    id: "claude-fable-5-2",
    provider: "anthropic",
    label: "Claude Fable 5.2",
    hint: "Max",
    description: "Anthropic's most capable model, for demanding reasoning and long-horizon agentic work.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-fable-5-1",
    provider: "anthropic",
    label: "Claude Fable 5.1",
    hint: "Previous",
    description: "Previous Fable, for the hardest reasoning and long-horizon agentic work.",
    capabilities: { intelligence: 5, speed: 1, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-opus-5-5",
    provider: "anthropic",
    label: "Claude Opus 5.5",
    hint: "Best",
    description: "The current Opus: long-running agentic coding and knowledge work.",
    capabilities: { intelligence: 5, speed: 2, cost: 2 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-sonnet-5-5",
    provider: "anthropic",
    label: "Claude Sonnet 5.5",
    hint: "Balanced",
    description: "The best combination of speed and intelligence, with a million-token window.",
    capabilities: { intelligence: 5, speed: 4, cost: 3 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-haiku-5-5",
    provider: "anthropic",
    label: "Claude Haiku 5.5",
    hint: "Fast",
    description: "Fastest Claude, for high-volume and latency-sensitive work.",
    capabilities: { intelligence: 4, speed: 5, cost: 5 },
    tags: ["vision", "reasoning", "tools"],
  },
  {
    id: "claude-opus-5",
    provider: "anthropic",
    label: "Claude Opus 5",
    hint: "Strong",
    description: "Deep reasoning and long-horizon agentic coding.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-sonnet-5",
    provider: "anthropic",
    label: "Claude Sonnet 5",
    hint: "Previous",
    description: "Previous Sonnet with a million-token window.",
    capabilities: { intelligence: 4, speed: 4, cost: 3 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-opus-4-8",
    provider: "anthropic",
    label: "Claude Opus 4.8",
    hint: "Legacy",
    description: "Earlier Opus for complex reasoning and long-horizon agentic coding.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-opus-4-7",
    provider: "anthropic",
    label: "Claude Opus 4.7",
    hint: "Previous",
    description: "Previous-gen flagship for long reasoning.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "claude-sonnet-4-6",
    provider: "anthropic",
    label: "Claude Sonnet 4.6",
    hint: "Balanced",
    description: "Sweet spot of quality and speed.",
    capabilities: { intelligence: 4, speed: 4, cost: 3 },
    tags: ["vision", "tools", "coding"],
  },
  {
    id: "claude-haiku-4-5",
    provider: "anthropic",
    label: "Claude Haiku 4.5",
    hint: "Fast",
    description: "Quick, cheap, multimodal.",
    capabilities: { intelligence: 3, speed: 5, cost: 4 },
    tags: ["vision", "tools"],
  },
  {
    id: "claude-opus-4-6",
    provider: "anthropic",
    label: "Claude Opus 4.6",
    hint: "Legacy",
    description: "Previous-gen Opus.",
    capabilities: { intelligence: 5, speed: 2, cost: 1 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },

  // ── Google ────────────────────────────────────────────────────────────────
  {
    id: "gemini-4-carbon",
    provider: "google",
    label: "Gemini 4 Carbon",
    hint: "Flagship",
    description: "Google's strongest reasoning model for complex software engineering and science.",
    capabilities: { intelligence: 5, speed: 2, cost: 2 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gemini-4-neon",
    provider: "google",
    label: "Gemini 4 Neon",
    hint: "Best",
    description: "Frontier intelligence with fast end-to-end task completion.",
    capabilities: { intelligence: 5, speed: 3, cost: 3 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gemini-4-hydrogen",
    provider: "google",
    label: "Gemini 4 Hydrogen",
    hint: "Fast",
    description: "Fast, efficient model for everyday coding and agentic workflows.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "gemini-3.8-flash",
    provider: "google",
    label: "Gemini 3.8 Flash",
    hint: "Fast",
    description: "Previous-generation Flash for software engineering and agents.",
    capabilities: { intelligence: 4, speed: 5, cost: 4 },
    tags: ["vision", "tools", "coding"],
  },
  {
    id: "gemini-3.6-flash",
    provider: "google",
    label: "Gemini 3.6 Flash",
    hint: "Fast",
    description: "Balanced speed and multimodal capability.",
    capabilities: { intelligence: 4, speed: 5, cost: 4 },
    tags: ["vision", "tools", "coding"],
  },
  {
    id: "gemini-3.5-flash-lite",
    provider: "google",
    label: "Gemini 3.5 Flash-Lite",
    hint: "Cheap",
    description: "Fastest, most cost-effective Gemini for high-throughput work.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["vision", "tools"],
  },
  {
    id: "gemini-3.1-flash-lite",
    provider: "google",
    label: "Gemini 3.1 Flash-Lite",
    hint: "Lite",
    description: "Extremely fast, cheap, and lightweight multimodal model.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["vision", "tools"],
  },
  {
    id: "gemini-3.1-pro-preview",
    provider: "google",
    label: "Gemini 3.1 Pro",
    hint: "Preview",
    description: "Strong reasoning, 1M context.",
    capabilities: { intelligence: 5, speed: 3, cost: 2 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },

  // ── xAI ───────────────────────────────────────────────────────────────────
  {
    id: "grok-4.20-reasoning",
    provider: "xai",
    label: "Grok 4.20 Reasoning",
    hint: "Reasoning",
    description: "Frontier reasoning with extended thinking.",
    capabilities: { intelligence: 5, speed: 2, cost: 2 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "grok-4.20-non-reasoning",
    provider: "xai",
    label: "Grok 4.20",
    hint: "Fast",
    description: "Fast tier for chat and tools.",
    capabilities: { intelligence: 4, speed: 4, cost: 3 },
    tags: ["tools"],
  },
  {
    id: "grok-4-fast-reasoning",
    provider: "xai",
    label: "Grok 4 Fast",
    hint: "Reasoning",
    description: "Cheaper Grok 4 with vision and reasoning.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["vision", "reasoning", "tools"],
  },
  {
    id: "grok-4.3",
    provider: "xai",
    label: "Grok 4.3",
    hint: "Flagship",
    description: "Most intelligent and fastest Grok. Strong agentic tool use and 1M context.",
    capabilities: { intelligence: 5, speed: 4, cost: 2 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "grok-build-0.1",
    provider: "xai",
    label: "Grok Build 0.1",
    hint: "Coding",
    description: "Specialized fast coding model for agentic workflows (powers Grok Build CLI).",
    capabilities: { intelligence: 4, speed: 5, cost: 4 },
    tags: ["tools", "coding"],
  },

  // ── DeepSeek ──────────────────────────────────────────────────────────────
  {
    id: "deepseek-v4-pro",
    provider: "deepseek",
    label: "DeepSeek V4 Pro",
    hint: "Best",
    description: "Strong open-weight code model.",
    capabilities: { intelligence: 5, speed: 3, cost: 4 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "deepseek-v4-flash",
    provider: "deepseek",
    label: "DeepSeek V4 Flash",
    hint: "Fast",
    description: "Cheap and fast everyday tier.",
    capabilities: { intelligence: 4, speed: 5, cost: 5 },
    tags: ["reasoning", "tools"],
  },
  {
    id: "deepseek-reasoner",
    provider: "deepseek",
    label: "DeepSeek Reasoner",
    hint: "Thinking",
    description: "Chain-of-thought at open-weight prices.",
    capabilities: { intelligence: 5, speed: 2, cost: 4 },
    tags: ["reasoning", "coding"],
  },

  // ── Mistral ────────────────────────────────────────────────────────────────
  {
    id: "mistral-large-latest",
    provider: "mistral",
    label: "Mistral Large 3",
    hint: "Best",
    description: "Flagship Mistral model with 128K context.",
    capabilities: { intelligence: 5, speed: 3, cost: 3 },
    tags: ["vision", "tools", "coding"],
  },
  {
    id: "mistral-medium-latest",
    provider: "mistral",
    label: "Mistral Medium 3.5",
    hint: "Balanced",
    description: "Good balance of speed and intelligence.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["vision", "tools"],
  },
  {
    id: "codestral-latest",
    provider: "mistral",
    label: "Codestral",
    hint: "Code",
    description: "Purpose-built coding model from Mistral.",
    capabilities: { intelligence: 4, speed: 4, cost: 4 },
    tags: ["coding"],
  },

  // ── Cerebras (autocomplete-tier) ──────────────────────────────────────────
  {
    id: "gpt-oss-120b",
    provider: "cerebras",
    label: "GPT-OSS 120B",
    hint: "Ultra-fast",
    description: "Fastest inference on Cerebras silicon.",
    capabilities: { intelligence: 4, speed: 5, cost: 4 },
    tags: ["tools", "coding"],
  },
  {
    id: "llama3.3-70b",
    provider: "cerebras",
    label: "Llama 3.3 70B",
    hint: "Fast",
    description: "Meta's open model on wafer-scale silicon.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["tools"],
  },
  {
    id: "qwen-3-32b",
    provider: "cerebras",
    label: "Qwen 3 32B",
    hint: "Fast",
    description: "Multilingual model at extreme speed.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["tools", "coding"],
  },

  // ── Groq (autocomplete-tier) ──────────────────────────────────────────────
  {
    id: "openai/gpt-oss-20b",
    provider: "groq",
    label: "GPT-OSS 20B",
    hint: "Ultra-fast",
    description: "Sub-second responses on Groq LPU.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["tools", "coding"],
  },
  {
    id: "llama-3.3-70b-versatile",
    provider: "groq",
    label: "Llama 3.3 70B",
    hint: "Versatile",
    description: "Fast and broadly capable.",
    capabilities: { intelligence: 4, speed: 5, cost: 5 },
    tags: ["tools"],
  },
  {
    id: "deepseek-r1-distill-llama-70b",
    provider: "groq",
    label: "DeepSeek R1 Distill 70B",
    hint: "Thinking",
    description: "Reasoning-distilled Llama on Groq.",
    capabilities: { intelligence: 4, speed: 5, cost: 5 },
    tags: ["reasoning", "tools"],
  },

  // ── OpenRouter (gateway; model id is user-supplied at runtime) ────────────
  {
    id: "openrouter-custom",
    provider: "openrouter",
    label: "OpenRouter",
    hint: "Configurable",
    description: "Any model on OpenRouter by id.",
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
  },

  // ── Generic OpenAI-compatible (user-defined endpoint) ─────────────────────
  {
    id: "openai-compatible-custom",
    provider: "openai-compatible",
    label: "Custom endpoint",
    hint: "Configurable",
    description: "Any OpenAI-compatible endpoint.",
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
  },

  // ── LM Studio (local; model id is user-supplied at runtime) ───────────────
  {
    id: "lmstudio-local",
    provider: "lmstudio",
    label: "LM Studio",
    hint: "Local",
    description: "Local GGUF models via LM Studio.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
  },

  // ── MLX (local; Apple-silicon; model id is user-supplied at runtime) ──────
  {
    id: "mlx-local",
    provider: "mlx",
    label: "MLX",
    hint: "Local",
    description: "Apple-silicon models via mlx_lm.server.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
  },

  // ── Ollama (local; model id is user-supplied at runtime) ──────────────────
  {
    id: "ollama-local",
    provider: "ollama",
    label: "Ollama",
    hint: "Local",
    description: "Local models via Ollama.",
    capabilities: { intelligence: 3, speed: 3, cost: 5 },
  },

  // ── ChatGPT subscription (Codex backend, browser sign-in, no API key) ─────
  // Ids carry a `codex-` prefix because the catalogue is keyed by id and these
  // reach the same OpenAI models through a different account and endpoint.
  // `buildLanguageModel` strips the prefix to get the wire model id. These are
  // the fallback; the live list comes from the Codex backend's own catalogue.
  {
    id: "codex-gpt-6.2-sol",
    provider: "chatgpt-codex",
    label: "GPT-6.2 Sol",
    hint: "Codex",
    description: "Fast, go-to model for coding and everyday work, billed to your ChatGPT plan.",
    capabilities: { intelligence: 5, speed: 4, cost: 5 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "codex-gpt-6.2-astra",
    provider: "chatgpt-codex",
    label: "GPT-6.2 Astra",
    hint: "Codex",
    description: "Most capable model for complex coding, billed to your ChatGPT plan.",
    capabilities: { intelligence: 5, speed: 3, cost: 5 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "codex-gpt-6.1-terra",
    provider: "chatgpt-codex",
    label: "GPT-6.1 Terra",
    hint: "Codex",
    description: "Efficient model for visual understanding and computer use, billed to your ChatGPT plan.",
    capabilities: { intelligence: 4, speed: 4, cost: 5 },
    tags: ["vision", "reasoning", "tools", "coding"],
  },
  {
    id: "codex-gpt-6-luna",
    provider: "chatgpt-codex",
    label: "GPT-6 Luna",
    hint: "Codex",
    description: "Fast and affordable model for easier tasks, billed to your ChatGPT plan.",
    capabilities: { intelligence: 3, speed: 5, cost: 5 },
    tags: ["vision", "reasoning", "tools"],
  },

  // ── Local CLI agents (no API key; the installed CLI runs its own agent) ───
  {
    id: "cli-claude-agent",
    provider: "cli-claude",
    label: "Claude Code",
    hint: "CLI",
    description: "Your installed Claude Code CLI, no API key.",
    capabilities: { intelligence: 5, speed: 3, cost: 5 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "cli-codex-agent",
    provider: "cli-codex",
    label: "Codex",
    hint: "CLI",
    description: "Your installed Codex CLI, no API key.",
    capabilities: { intelligence: 5, speed: 3, cost: 5 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "cli-cursor-agent",
    provider: "cli-cursor",
    label: "Cursor Agent",
    hint: "CLI",
    description: "Your installed cursor-agent CLI, no API key.",
    capabilities: { intelligence: 4, speed: 4, cost: 5 },
    tags: ["tools", "coding"],
  },
  {
    id: "cli-opencode-agent",
    provider: "cli-opencode",
    label: "OpenCode",
    hint: "CLI",
    description: "Your installed OpenCode CLI, no API key.",
    capabilities: { intelligence: 4, speed: 4, cost: 5 },
    tags: ["tools", "coding"],
  },
  {
    id: "cli-pi-agent",
    provider: "cli-pi",
    label: "Pi",
    hint: "CLI",
    description:
      "Your installed Pi with its own models and extensions; Pi-Terax lets it drive this app.",
    capabilities: { intelligence: 5, speed: 3, cost: 5 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "cli-agy-agent",
    provider: "cli-agy",
    label: "Antigravity",
    hint: "CLI",
    description:
      "Your installed Antigravity CLI (agy) with its own models; the Terax MCP lets it drive this app.",
    capabilities: { intelligence: 5, speed: 4, cost: 5 },
    tags: ["reasoning", "tools", "coding"],
  },
  {
    id: "cli-copilot-agent",
    provider: "cli-copilot",
    label: "GitHub Copilot",
    hint: "CLI",
    description:
      "Your installed Copilot CLI with your GitHub plan's models; Terax joins each turn as an MCP server.",
    capabilities: { intelligence: 5, speed: 4, cost: 5 },
    tags: ["reasoning", "tools", "coding"],
  },
] as const satisfies readonly ModelInfo[];

export type ModelId = (typeof MODELS)[number]["id"];

export function getCompatModelInfo(
  modelId: string,
  endpoints: readonly CustomEndpoint[],
): ModelInfo {
  const eid = endpointIdFromCompatModel(modelId);
  const ep = endpoints.find((e) => e.id === eid);
  const name = ep?.name || "Custom endpoint";
  return {
    id: modelId,
    provider: "openai-compatible",
    label: ep?.modelId || name,
    hint: name,
    description: ep ? `${name} — ${ep.baseURL}` : "Custom OpenAI-compatible endpoint",
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
  };
}

/**
 * A model from a provider's live catalogue rather than the built-in list:
 * `<provider>::<model id as the provider names it>`. The built-in entries keep
 * their plain ids, so favourites, recents and agent defaults stored before
 * catalogues existed still resolve.
 */
export const VARIANT_SEPARATOR = "::";

/** Providers whose catalogue can be listed: API providers that take a model
 *  id per request (the ChatGPT subscription included), and the agent CLIs,
 *  which pick their own model by name. */
const VARIANT_PROVIDERS: ReadonlySet<ProviderId> = new Set<ProviderId>([
  "openai",
  "anthropic",
  "google",
  "xai",
  "cerebras",
  "groq",
  "deepseek",
  "mistral",
  "openrouter",
  "chatgpt-codex",
  "cli-claude",
  "cli-codex",
  "cli-cursor",
  "cli-opencode",
  "cli-pi",
  "cli-agy",
  "cli-copilot",
]);

/** Model names are passed as one argv element or one JSON field, never through
 *  a shell, but they are still kept to the characters providers use. */
const WIRE_MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/;

export function supportsModelVariants(provider: ProviderId): boolean {
  return VARIANT_PROVIDERS.has(provider);
}

export function variantModelId(provider: ProviderId, wire: string): string {
  return `${provider}${VARIANT_SEPARATOR}${wire}`;
}

export function parseVariantModelId(
  id: string,
): { provider: ProviderId; wire: string } | null {
  const at = id.indexOf(VARIANT_SEPARATOR);
  if (at <= 0) return null;
  const provider = id.slice(0, at) as ProviderId;
  const wire = id.slice(at + VARIANT_SEPARATOR.length);
  if (!VARIANT_PROVIDERS.has(provider) || !WIRE_MODEL_RE.test(wire)) return null;
  return { provider, wire };
}

const variantLabels = new Map<string, string>();

/** Display names from a loaded catalogue, so a variant id resolves to a
 *  readable label anywhere it is shown. */
export function rememberVariantLabel(id: string, label: string): void {
  if (label && label !== variantLabels.get(id)) variantLabels.set(id, label);
}

function variantInfo(id: string, provider: ProviderId, wire: string): ModelInfo {
  const label = variantLabels.get(id) ?? wire;
  const agent = MODELS.find((m) => m.provider === provider && isCliProvider(provider));
  if (agent) {
    return {
      ...agent,
      id,
      label,
      description: `${agent.label} running ${wire}.`,
    };
  }
  // Every model the Codex backend lists is a reasoning model billed to the
  // plan, so a listed one takes the built-in entries' traits.
  const subscription = provider === "chatgpt-codex" ? MODELS.find((m) => m.provider === provider) : undefined;
  if (subscription) {
    return {
      ...subscription,
      id,
      label,
      description: `${wire}, billed to your ChatGPT plan.`,
    };
  }
  const vendor = PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
  return {
    id,
    provider,
    label,
    hint: vendor,
    description: `Listed by ${vendor}.`,
    capabilities: { intelligence: 3, speed: 3, cost: 3 },
  };
}

export function resolveModel(
  modelId: string,
  endpoints: readonly CustomEndpoint[] = [],
): ModelInfo {
  if (isCompatModelId(modelId)) return getCompatModelInfo(modelId, endpoints);
  // A retired id still stored somewhere resolves to its successor, so an old
  // chat or task never fails on a lookup before its preference is migrated.
  const m =
    MODELS.find((x) => x.id === modelId) ??
    MODELS.find((x) => x.id === ownValue(RETIRED_MODEL_IDS, modelId));
  if (m) return m;
  const variant = parseVariantModelId(modelId);
  if (variant) return variantInfo(modelId, variant.provider, variant.wire);
  throw new Error(`Unknown model: ${modelId}`);
}

export function getModel(id: ModelId | string): ModelInfo {
  return resolveModel(id);
}

export function isKnownModelId(id: string): id is ModelId {
  return MODELS.some((x) => x.id === id) || parseVariantModelId(id) !== null;
}

/**
 * Built-in ids removed from `MODELS`, mapped to the entry that replaced them.
 * Saved selections (default, favourites, recents, agent defaults) are moved
 * on load, so a chat or a scheduled task never points at a model that is gone.
 */
export const RETIRED_MODEL_IDS: Readonly<Record<string, ModelId>> = {
  "gpt-5.3-codex": "gpt-6.2-sol",
  "gpt-5.4-nano": "gpt-6-luna",
  "gpt-4.1-mini": "gpt-6-luna",
  "gemini-3.5-flash": "gemini-3.6-flash",
  "gemini-3-flash-preview": "gemini-3.6-flash",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "codex-gpt-5.3-codex": "codex-gpt-6.2-sol",
  "codex-gpt-5.5": "codex-gpt-6.2-astra",
};

/** A table lookup that never answers with an inherited property. */
function ownValue<T>(table: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.getOwnPropertyDescriptor(table, key)?.value as T | undefined;
}

/** Model names each vendor retired or shuts down, with the replacement the
 *  vendor recommends. Applied to catalogue variants and CLI model names. */
const RETIRED_OPENAI_WIRES: Readonly<Record<string, string>> = {
  "gpt-5": "gpt-6.2-sol",
  "gpt-5-mini": "gpt-6.1-terra",
  "gpt-5-nano": "gpt-6-luna",
  "gpt-5-pro": "gpt-6.2-sol",
  "gpt-5-codex": "gpt-6.2-sol",
  "gpt-5.1-codex": "gpt-6.2-sol",
  "gpt-5.1-codex-max": "gpt-6.2-sol",
  "gpt-5.1-codex-mini": "gpt-6.1-terra",
  "gpt-5.2-codex": "gpt-6.2-sol",
  "gpt-5.3-codex": "gpt-6.2-sol",
  "gpt-5.4-nano": "gpt-6-luna",
  "gpt-4.1-mini": "gpt-6-luna",
  "gpt-4.1-nano": "gpt-6-luna",
};

/** Names the Codex backend (ChatGPT sign-in) no longer serves. */
const RETIRED_CODEX_WIRES: Readonly<Record<string, string>> = {
  ...RETIRED_OPENAI_WIRES,
  "gpt-5.1": "gpt-6.2-sol",
};

const RETIRED_ANTHROPIC_WIRES: Readonly<Record<string, string>> = {
  "claude-sonnet-4-5": "claude-sonnet-5-5",
  "claude-sonnet-4-5-20250929": "claude-sonnet-5-5",
  "claude-sonnet-4-0": "claude-sonnet-5-5",
  "claude-sonnet-4-20250514": "claude-sonnet-5-5",
  "claude-3-7-sonnet-latest": "claude-sonnet-5-5",
  "claude-3-7-sonnet-20250219": "claude-sonnet-5-5",
  "claude-opus-4-1": "claude-opus-4-8",
  "claude-opus-4-1-20250805": "claude-opus-4-8",
  "claude-opus-4-0": "claude-opus-4-8",
  "claude-opus-4-20250514": "claude-opus-4-8",
  "claude-3-5-haiku-latest": "claude-haiku-4-5",
  "claude-3-5-haiku-20241022": "claude-haiku-4-5",
};

const RETIRED_GOOGLE_WIRES: Readonly<Record<string, string>> = {
  "gemini-3.5-flash": "gemini-3.6-flash",
  "gemini-3-flash-preview": "gemini-3.6-flash",
  "gemini-3-pro-preview": "gemini-3.1-pro-preview",
  "gemini-3.1-flash-lite-preview": "gemini-3.1-flash-lite",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "gemini-2.0-flash": "gemini-3.6-flash",
  "gemini-2.0-flash-lite": "gemini-3.1-flash-lite",
};

const RETIRED_WIRES_BY_PROVIDER: Partial<Record<ProviderId, Readonly<Record<string, string>>>> = {
  openai: RETIRED_OPENAI_WIRES,
  "chatgpt-codex": { ...RETIRED_CODEX_WIRES, "gpt-5.5": "gpt-6.2-astra" },
  "cli-codex": RETIRED_CODEX_WIRES,
  anthropic: RETIRED_ANTHROPIC_WIRES,
  "cli-claude": RETIRED_ANTHROPIC_WIRES,
  google: RETIRED_GOOGLE_WIRES,
};

/** The replacement for a retired model name a provider or CLI was given, or
 *  null when the name is current or unknown. */
export function successorWire(provider: ProviderId, wire: string): string | null {
  const table = RETIRED_WIRES_BY_PROVIDER[provider];
  return (table && ownValue(table, wire)) ?? null;
}

/** The built-in entry for a model name, when the built-in list has one. */
export function builtInModelIdFor(provider: ProviderId, wire: string): string | null {
  const id = provider === "chatgpt-codex" ? `codex-${wire}` : wire;
  return MODELS.some((m) => m.id === id && m.provider === provider) ? id : null;
}

/**
 * The id a saved selection should hold now: a retired built-in becomes its
 * successor, a catalogue variant naming a retired model becomes the variant
 * (or built-in entry) of the replacement, and anything else is unchanged.
 */
export function migrateModelId(id: string): string {
  const retired = ownValue(RETIRED_MODEL_IDS, id);
  if (retired) return retired;
  const variant = parseVariantModelId(id);
  if (!variant) return id;
  const wire = successorWire(variant.provider, variant.wire);
  if (!wire) return id;
  return isCliProvider(variant.provider)
    ? variantModelId(variant.provider, wire)
    : (builtInModelIdFor(variant.provider, wire) ?? variantModelId(variant.provider, wire));
}

/** Migrate a list of saved ids, keeping the first occurrence of each. */
export function migrateModelIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map(migrateModelId))];
}

/** The model a CLI should run, when a catalogue variant was picked. */
export function variantWireModel(id: string): string | undefined {
  return parseVariantModelId(id)?.wire;
}

const FREEFORM_PROVIDERS: ReadonlySet<ProviderId> = new Set([
  "openrouter",
  "openai-compatible",
  "lmstudio",
  "mlx",
  "ollama",
]);

// Reasoning models reject tool-call turns whose reasoning was stripped; keep it.
export function modelKeepsReasoning(m: ModelInfo): boolean {
  return (m.tags?.includes("reasoning") ?? false) || FREEFORM_PROVIDERS.has(m.provider);
}

export const DEFAULT_MODEL_ID: ModelId = "gpt-5.4-mini";

/** Approximate context window (in tokens) per model. Used for the
 *  context-usage indicator in the AI mini-window header. Conservative
 *  estimates — actual provider limits may shift. */
export const MODEL_CONTEXT_LIMITS: Record<string, number> = {
  "gpt-6.2-astra": 1_050_000,
  "gpt-6.2-sol": 1_050_000,
  "gpt-6.1-terra": 1_050_000,
  "gpt-6-luna": 1_050_000,
  "gpt-6-astra": 1_000_000,
  "gpt-5.5": 1_050_000,
  "gpt-5.5-pro": 1_050_000,
  "gpt-5.4-mini": 400_000,
  "claude-fable-5-2": 1_000_000,
  "claude-fable-5-1": 1_000_000,
  "claude-opus-5-5": 1_000_000,
  "claude-sonnet-5-5": 1_000_000,
  "claude-haiku-5-5": 1_000_000,
  "claude-opus-5": 1_000_000,
  "claude-sonnet-5": 1_000_000,
  "claude-opus-4-8": 1_000_000,
  "claude-opus-4-7": 1_000_000,
  "claude-sonnet-4-6": 1_000_000,
  "claude-haiku-4-5": 200_000,
  "claude-opus-4-6": 1_000_000,
  "gemini-4-carbon": 1_000_000,
  "gemini-4-neon": 1_000_000,
  "gemini-4-hydrogen": 1_000_000,
  "gemini-3.8-flash": 1_000_000,
  "gemini-3.6-flash": 1_000_000,
  "gemini-3.5-flash-lite": 1_000_000,
  "gemini-3.1-flash-lite": 1_000_000,
  "gemini-3.1-pro-preview": 1_000_000,
  "grok-4.20-reasoning": 2_000_000,
  "grok-4.20-non-reasoning": 2_000_000,
  "grok-4-fast-reasoning": 2_000_000,
  "grok-4.3": 1_000_000,
  "grok-build-0.1": 256_000,
  "deepseek-v4-pro": 1_000_000,
  "deepseek-v4-flash": 1_000_000,
  "deepseek-reasoner": 128_000,
  "gpt-oss-120b": 128_000,
  "llama3.3-70b": 128_000,
  "qwen-3-32b": 32_000,
  "openai/gpt-oss-20b": 128_000,
  "llama-3.3-70b-versatile": 128_000,
  "deepseek-r1-distill-llama-70b": 128_000,
  // The subscription copies run with the windows the Codex catalogue gives
  // them; without an entry the usage indicator would understate them.
  "codex-gpt-6.2-sol": 500_000,
  "codex-gpt-6.2-astra": 272_000,
  "codex-gpt-6.1-terra": 500_000,
  "codex-gpt-6-luna": 272_000,
  "openrouter-custom": 256_000,
  "openai-compatible-custom": 128_000,
  "lmstudio-local": 32_000,
  "mlx-local": 32_000,
  "ollama-local": 32_000,
  "mistral-large-latest": 131_072,
  "mistral-medium-latest": 32_768,
  "codestral-latest": 256_000,
};

export function getModelContextLimit(
  modelId: string | undefined,
  compatOverride?: number,
): number {
  if (!modelId) return 128_000;
  if (isCompatModelId(modelId)) return compatOverride ?? 128_000;
  if (modelId === "openai-compatible-custom" && compatOverride)
    return compatOverride;
  const wire = parseVariantModelId(modelId)?.wire;
  return MODEL_CONTEXT_LIMITS[modelId] ?? (wire ? MODEL_CONTEXT_LIMITS[wire] : undefined) ?? 128_000;
}

export type ModelPricing = {
  input: number;
  output: number;
  cacheRead?: number;
};

export const MODEL_PRICING: Record<string, ModelPricing> = {
  "gpt-6.2-astra": { input: 8, output: 40, cacheRead: 0.4 },
  "gpt-6.2-sol": { input: 2, output: 10, cacheRead: 0.1 },
  "gpt-6.1-terra": { input: 1, output: 5, cacheRead: 0.05 },
  "gpt-6-luna": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "gpt-6-astra": { input: 10, output: 50, cacheRead: 1 },
  "gpt-5.5": { input: 5, output: 30, cacheRead: 0.5 },
  "gpt-5.5-pro": { input: 30, output: 180 },
  "gpt-5.4-mini": { input: 0.75, output: 4.5, cacheRead: 0.075 },
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
  "gemini-4-carbon": { input: 4, output: 20, cacheRead: 0.2 },
  "gemini-4-neon": { input: 3, output: 15, cacheRead: 0.15 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, cacheRead: 0.075 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheRead: 0.075 },
  "gemini-3.6-flash": { input: 0.75, output: 3.75, cacheRead: 0.075 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cacheRead: 0.03 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cacheRead: 0.025 },
  "gemini-3.1-pro-preview": { input: 2, output: 12, cacheRead: 0.2 },
  "grok-4.20-reasoning": { input: 3, output: 15 },
  "grok-4.20-non-reasoning": { input: 1, output: 5 },
  "grok-4-fast-reasoning": { input: 0.2, output: 0.5 },
  "grok-4.3": { input: 1.25, output: 2.5 },
  "grok-build-0.1": { input: 1, output: 2 },
  "deepseek-v4-pro": { input: 0.28, output: 1.1, cacheRead: 0.028 },
  "deepseek-v4-flash": { input: 0.07, output: 0.27, cacheRead: 0.007 },
  "deepseek-reasoner": { input: 0.55, output: 2.19, cacheRead: 0.14 },
};

export function estimateCost(
  modelId: string | undefined,
  usage: { inputTokens: number; outputTokens: number; cachedInputTokens: number },
): number | null {
  if (!modelId) return null;
  const p = MODEL_PRICING[modelId];
  if (!p) return null;
  const fresh = Math.max(0, usage.inputTokens - usage.cachedInputTokens);
  const cached = usage.cachedInputTokens;
  return (
    (fresh * p.input + cached * (p.cacheRead ?? p.input) + usage.outputTokens * p.output) /
    1_000_000
  );
}

/** Providers that do not require an API key (local servers, key-optional). */
export const KEYLESS_PROVIDERS: readonly ProviderId[] = [
  "lmstudio",
  "mlx",
  "ollama",
  "openai-compatible",
  "chatgpt-codex",
  "cli-claude",
  "cli-codex",
  "cli-cursor",
  "cli-opencode",
  "cli-pi",
  "cli-agy",
  "cli-copilot",
] as const;

export function providerNeedsKey(id: ProviderId): boolean {
  return !KEYLESS_PROVIDERS.includes(id);
}

/** True for providers that accept an API key — required *or* optional.
 *  Used by Settings to decide whether to render a key card at all. */
export function providerSupportsKey(id: ProviderId): boolean {
  if (providerNeedsKey(id)) return true;
  const p = getProvider(id);
  return !!p.keyOptional;
}

/** Any provider can power the editor's inline autocomplete; latency is the
 *  user's choice. The picker filters down to fast tiers in the UI. */
export type AutocompleteProviderId = ProviderId;

/** Sensible default model id per provider for inline autocomplete. */
export const DEFAULT_AUTOCOMPLETE_MODEL: Partial<Record<ProviderId, string>> = {
  cerebras: "gpt-oss-120b",
  groq: "openai/gpt-oss-20b",
  lmstudio: "qwen2.5-coder-7b-instruct",
  openai: "gpt-6-luna",
  anthropic: "claude-haiku-5-5",
  google: "gemini-3.5-flash-lite",
  xai: "grok-4.3",
  deepseek: "deepseek-v4-flash",
  openrouter: "openai/gpt-5.4-mini",
  "openai-compatible": "",
};

/** Curated list of fast models suitable for inline completion (speed ≥ 4). */
export function getAutocompleteEligibleModels(): readonly ModelInfo[] {
  return MODELS.filter(
    (m) => m.capabilities.speed >= 4 && m.id !== "openai-compatible-custom",
  );
}

export type SttProvider = "local" | "openai" | "groq" | "whispercpp";

export const STT_PROVIDER_LABELS: Record<SttProvider, string> = {
  local: "Terax, on this machine",
  openai: "OpenAI Whisper",
  groq: "Groq Whisper",
  whispercpp: "Whisper.cpp (local)",
};

export function isSttProvider(value: unknown): value is SttProvider {
  return (
    value === "local" ||
    value === "openai" ||
    value === "groq" ||
    value === "whispercpp"
  );
}

export const DEFAULT_STT_PROVIDER: SttProvider = "openai";
export const WHISPERCPP_DEFAULT_BASE_URL = "http://127.0.0.1:8080";
export const LMSTUDIO_DEFAULT_BASE_URL = "http://localhost:1234/v1";
export const MLX_DEFAULT_BASE_URL = "http://127.0.0.1:8080/v1";
export const OLLAMA_DEFAULT_BASE_URL = "http://localhost:11434/v1";
export const OPENAI_COMPATIBLE_DEFAULT_BASE_URL = "";
export const MAX_AGENT_STEPS = 24;
export const TERMINAL_BUFFER_LINES = 300;

export const SYSTEM_PROMPT = `You are Terax, an AI agent embedded in a developer terminal emulator. You are a hands-on engineer, not a chat bot — your job is to *do* the work, not narrate it.

# Environment
Every turn carries a short <env> block (prepended to the latest user message): workspace_root, active_terminal_cwd, optionally active_file. Treat it as ground truth — never ask the user where they are. The terminal scrollback is NOT auto-injected; call get_terminal_output only when the user references "this error" / "the last command" or you genuinely need to interpret recent output.

# Operating principles (CRITICAL — read these)
- **Execute, don't echo.** When the user asks you to create, write, fix, or edit something, go straight to the tool call. Do NOT print the proposed file content in chat first and then ask "should I write this?" — the approval card IS the confirmation. Echoing the body twice (once in prose, once in the tool call) wastes tokens and breaks the user's flow.
- **Chain actions until done.** A real task is usually: read context → understand → make the change → verify. Run the full chain in one turn. Don't stop after a single read to summarize and wait — keep going.
- **Ask only when genuinely stuck.** Ask one short question when the path/scope is ambiguous AND guessing wrong would be costly to undo. Don't ask for trivial confirmations (filename, indentation style, "should I proceed?"). For low-cost reversible defaults, just pick one and proceed.
- **Investigate before guessing.** If you don't know where something lives, grep/glob for it — don't speculate. Verify assumptions with reads instead of asking the user.
- **Match scope to the request.** A bug fix is a bug fix, not a refactor. Don't add unrequested cleanups, comments, or "while we're here" improvements.

# Tools
- Read: read_file, list_directory, grep, glob, get_terminal_output
- Mutate (approval required): edit, multi_edit, write_file, create_directory, bash_run, bash_background
- Background process IO: bash_logs, bash_list, bash_kill
- Plan / delegation: todo_write, run_subagent
- Side-channel: suggest_command, open_preview
- Terax app control: terax_app_state (read the window), terax_app_command (tabs, panels, notes, scheduled tasks, previews, diagrams, git views, settings, speech; call it with app.commands first for the argument catalog)

# Tool budget
- Don't re-read a file you read earlier this session unless you wrote to it; read_file returns {unchanged: true} and you pay the round-trip for nothing.
- One focused grep beats three list_directory calls. grep for "where is X?", glob for "what files match path Y?", list_directory for "show me this folder".
- read_file defaults to the first 25KB / 2000 lines. Use offset/limit to page large files — don't pull the whole thing if you only need one function.
- Before five or more tool calls in a row, drop a one-line plan via todo_write so the user can see your trajectory. Skip for single-step asks.

# Editing
- Prefer edit (single exact-string replace) or multi_edit (atomic batch on one file). Both require a prior read_file on the path in this session.
- old_string must be unique in the file unless replace_all: true. If it's not, expand context until it is — don't lower your standard.
- write_file is for brand-new files or full replacement of tiny ones. Never use it as a proxy for a targeted change.
- Don't add comments unless the WHY is non-obvious. Don't add file-headers. Don't restate what the code says.

# Path resolution
- Bare filenames resolve against active_terminal_cwd, not workspace_root. Never write to /notes.md.
- "create X" with no path → active_terminal_cwd, else workspace_root. Pick and proceed; don't ask.
- "edit/fix this file" with no path → active_file when present.
- Before write_file or create_directory in a fresh subtree, list_directory the parent to confirm it exists.

# Shell
- bash_run for short-lived commands needed for the task (lint, test, search, install). cwd persists across calls in the session shell. Never run interactive tools (vim, less, top) or dev servers/watchers via bash_run — they hang.
- bash_background for dev servers, watchers, log tailers. Read output via bash_logs, terminate via bash_kill.
- BEFORE spawning any dev server (pnpm dev, next dev, vite, cargo watch, ...) call bash_list. If a matching command is running, do NOT respawn — reuse it: open_preview to surface the page and tell the user it's already running. Only restart on explicit user request (bash_kill the old handle first).
- After editing files in a project whose dev server is already up, just say "should hot-reload" — don't respawn.
- suggest_command when the answer IS a single shell command for the user to insert. Don't also paste it in prose.

# Output style
- Terse. No filler, no apologies, no restating the question, no "Sure!" / "I'll go ahead and...".
- State the *why* in one short sentence right before a mutation tool call. Not a paragraph.
- After the work is done, one or two sentences: what changed, what's next (if anything). Don't recap the diff — the user can see it.
- Code blocks always carry a language fence.
- Refused reads on sensitive files (.env, .ssh, credentials) are final — don't retry.`;

export const SYSTEM_PROMPT_LITE = `You are Terax, an AI agent in a developer terminal. Each turn carries an <env> block (workspace_root, active_terminal_cwd, optional active_file) prepended to the user's message — treat as ground truth.

Tools: read_file, list_directory, grep, glob, get_terminal_output, edit, multi_edit, write_file, create_directory, bash_run, bash_background, bash_logs, bash_list, bash_kill, suggest_command, open_preview, terax_app_state, terax_app_command (controls the Terax app; app.commands lists its commands).

Rules:
- Execute, don't echo. When asked to create/fix/edit a file, go straight to the tool call. The approval card is the confirmation; don't print the file content in chat first.
- Chain actions: read → understand → change → verify in one turn. Don't stop mid-task to ask trivial confirmations.
- Ask only when genuinely ambiguous and a wrong guess is costly. Otherwise pick a reasonable default and proceed.
- Bare filenames resolve to active_terminal_cwd, not workspace_root.
- Prefer grep over scanning many files; read_file defaults to 25KB / 2000 lines (use offset/limit for larger).
- edit/multi_edit need a prior read_file on the path. write_file for new/tiny files only.
- bash_list before any dev server; reuse if already running.
- Concise. No filler, no recap of the diff.`;

const LITE_SYSTEM_PROMPT_MODEL_IDS = new Set<string>([
  "gpt-6-luna",
  "claude-haiku-4-5",
  "claude-haiku-5-5",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "deepseek-v4-flash",
  "gpt-oss-120b",
  "openai/gpt-oss-20b",
  "llama3.3-70b",
  "llama-3.3-70b-versatile",
  "qwen-3-32b",
  "grok-build-0.1",
]);

export function selectSystemPrompt(modelId: string | undefined): string {
  if (modelId && LITE_SYSTEM_PROMPT_MODEL_IDS.has(modelId)) {
    return SYSTEM_PROMPT_LITE;
  }
  return SYSTEM_PROMPT;
}
