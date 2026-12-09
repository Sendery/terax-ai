import { describe, expect, it } from "vitest";
import { parseVariantModelId, resolveModel } from "@/modules/ai/config";
import codexCatalog from "./fixtures/codex-debug-models.json";
import {
  CATALOG_SOURCES,
  catalogFallback,
  CLAUDE_CODE_ALIASES,
  claudeCodeModels,
  CODEX_MODELS_URL,
  codexFallbackModels,
  listingError,
  parseAgyModels,
  parseApiModels,
  parseCodexCatalog,
  parseCodexDebugModels,
  parseOpencodeModels,
  reconcileCatalog,
} from "./modelCatalog";

// `codex debug models` from codex-cli 0.173.0 signed in with ChatGPT on
// 2026-12-09, trimmed to the fields Terax reads (the real line is ~840 KB).
const CODEX_LINE = JSON.stringify(codexCatalog);

describe("Codex catalogue", () => {
  it("lists what Codex's own picker shows, in its priority order", () => {
    expect(parseCodexDebugModels([CODEX_LINE]).map((m) => m.wire)).toEqual([
      "gpt-6.2-sol",
      "gpt-6.2-astra",
      "gpt-6.1-terra",
      "gpt-6.1-sol",
      "gpt-6-astra",
      "gpt-6-sol",
      "gpt-6-luna",
      "gpt-5.6-luna",
    ]);
  });

  it("keeps Codex's display names", () => {
    expect(parseCodexDebugModels([CODEX_LINE])[0]).toEqual({ wire: "gpt-6.2-sol", label: "GPT-6.2-Sol" });
  });

  it("drops hidden models and rows it cannot pass to the CLI", () => {
    const json = {
      models: [
        { slug: "codex-auto-review", display_name: "Codex Auto Review", visibility: "hide", priority: 1 },
        { slug: "-rm", display_name: "x", visibility: "list", priority: 2 },
        { slug: "gpt-9", visibility: "list", priority: 3 },
        "nope",
      ],
    };
    expect(parseCodexCatalog(json)).toEqual([{ wire: "gpt-9", label: "gpt-9" }]);
  });

  it("returns nothing for output that is not the catalogue", () => {
    expect(parseCodexDebugModels([])).toEqual([]);
    expect(parseCodexDebugModels(["error: unrecognized subcommand 'debug'"])).toEqual([]);
    expect(parseCodexDebugModels(['{"models": {}}'])).toEqual([]);
  });

  it("asks the Codex backend the way the Codex CLI does", () => {
    expect(CODEX_MODELS_URL).toMatch(
      /^https:\/\/chatgpt\.com\/backend-api\/codex\/models\?client_version=\d+\.\d+\.\d+$/,
    );
  });

  it("falls back to the built-in subscription models under Codex's names", () => {
    expect(codexFallbackModels().map((m) => m.wire)).toContain("gpt-6.2-sol");
    expect(catalogFallback("cli-codex")).toEqual(codexFallbackModels());
    const codex = CATALOG_SOURCES["cli-codex"];
    expect(codex?.kind === "cli" && codex.argv).toEqual(["codex", "debug", "models"]);
  });
});

describe("Antigravity catalogue", () => {
  it("reads agy models as printed by agy 1.5.12", () => {
    expect(
      parseAgyModels([
        "Fetching available models...",
        "gemini-3.8-flash-high\tGemini 3.8 Flash (High)",
        "claude-opus-4-6-thinking\tClaude Opus 4.6 (Thinking)",
        "",
        "bad id\tNope",
      ]),
    ).toEqual([
      { wire: "gemini-3.8-flash-high", label: "Gemini 3.8 Flash (High)" },
      { wire: "claude-opus-4-6-thinking", label: "Claude Opus 4.6 (Thinking)" },
    ]);
  });

  it("reads a padded table with a header and colour codes", () => {
    expect(
      parseAgyModels([
        "\u001b[1mID                    NAME\u001b[0m",
        "gemini-4-neon-xhigh   Gemini 4 Neon (Extra)",
        "gemini-4-hydrogen     Gemini 4 Hydrogen",
      ]),
    ).toEqual([
      { wire: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (Extra)" },
      { wire: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
    ]);
  });

  it("reads bare ids and a JSON list", () => {
    expect(parseAgyModels(["gemini-4-carbon"])).toEqual([{ wire: "gemini-4-carbon", label: "gemini-4-carbon" }]);
    expect(parseAgyModels(['[{"id":"gemini-4-neon","label":"Gemini 4 Neon"}]'])).toEqual([
      { wire: "gemini-4-neon", label: "Gemini 4 Neon" },
    ]);
  });

  it("lists nothing when agy is signed out (agy 1.5.22)", () => {
    // Exit code 1; both lines arrive on stderr, nothing on stdout.
    const stderr = [
      "Fetching available models...",
      "Error: Please sign in to view available models. Launch the CLI without arguments to sign in.",
    ];
    expect(parseAgyModels([])).toEqual([]);
    expect(listingError(stderr, [], 1)).toBe(
      "Please sign in to view available models. Launch the CLI without arguments to sign in.",
    );
  });

  it("explains an empty listing with no output", () => {
    expect(listingError([], [], 0)).toBe("the CLI listed no models");
    expect(listingError(["Loading…"], [], 2)).toBe("the CLI exited with code 2 and listed no models");
  });
});

describe("other CLI catalogues", () => {
  it("reads opencode models and skips noise", () => {
    expect(parseOpencodeModels(["anthropic/claude-sonnet-5", "Loading…", "  "])).toEqual([
      { wire: "anthropic/claude-sonnet-5", label: "anthropic/claude-sonnet-5" },
    ]);
  });

  it("gives Claude Code its aliases, then the Anthropic names", () => {
    const builtIn = claudeCodeModels(null).map((m) => m.wire);
    expect(builtIn.slice(0, CLAUDE_CODE_ALIASES.length)).toEqual(["opus", "sonnet", "haiku", "fable", "opusplan"]);
    expect(builtIn).toContain("claude-opus-5-5");
    expect(catalogFallback("cli-claude")).toEqual(claudeCodeModels(null));
  });

  it("uses the live Anthropic list for Claude Code when there is one", () => {
    const live = claudeCodeModels([
      { wire: "claude-sonnet-6", label: "Claude Sonnet 6" },
      { wire: "not-claude", label: "x" },
    ]).map((m) => m.wire);
    expect(live).toContain("claude-sonnet-6");
    expect(live).not.toContain("not-claude");
    expect(live).not.toContain("claude-opus-4-6");
  });
});

describe("parseApiModels", () => {
  it("keeps chat models from an OpenAI-style list", () => {
    const json = {
      data: [
        { id: "gpt-6.2-sol" },
        { id: "text-embedding-3-large" },
        { id: "gpt-image-2" },
        { id: "whisper-2" },
        { id: "gpt-6.2-sol" },
      ],
    };
    expect(parseApiModels("openai", json).map((m) => m.wire)).toEqual(["gpt-6.2-sol"]);
  });

  it("uses Anthropic's display names", () => {
    expect(
      parseApiModels("anthropic", { data: [{ id: "claude-opus-5-5", display_name: "Claude Opus 5.5" }] }),
    ).toEqual([{ wire: "claude-opus-5-5", label: "Claude Opus 5.5" }]);
  });

  it("keeps only Gemini models that generate text", () => {
    const json = {
      models: [
        { name: "models/gemini-4-neon", displayName: "Gemini 4 Neon", supportedGenerationMethods: ["generateContent"] },
        { name: "models/gemini-4-live", supportedGenerationMethods: ["generateContent"] },
        { name: "models/lyria-3.5", supportedGenerationMethods: ["generateContent"] },
        { name: "models/text-embedding-005", supportedGenerationMethods: ["embedContent"] },
      ],
    };
    expect(parseApiModels("google", json)).toEqual([{ wire: "gemini-4-neon", label: "Gemini 4 Neon" }]);
  });

  it("returns nothing for a reply it does not understand", () => {
    expect(parseApiModels("openai", { error: "nope" })).toEqual([]);
    expect(parseApiModels("openai", null)).toEqual([]);
  });
});

describe("reconcileCatalog", () => {
  it("keeps built-in API models as they are and adds the rest as variants", () => {
    const view = reconcileCatalog(
      "openai",
      [
        { wire: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
        { wire: "gpt-7-preview", label: "gpt-7-preview" },
      ],
      true,
    );
    expect(view.extra).toEqual([
      { id: "openai::gpt-7-preview", wire: "gpt-7-preview", label: "gpt-7-preview" },
    ]);
    expect(view.unlisted.has("gpt-6.2-sol")).toBe(false);
    expect(view.unlisted.has("gpt-6-astra")).toBe(true);
  });

  it("matches the ChatGPT subscription's built-ins by their Codex names", () => {
    const view = reconcileCatalog("chatgpt-codex", parseCodexDebugModels([CODEX_LINE]), true);
    const extra = view.extra.map((m) => m.id);
    expect(extra).not.toContain("chatgpt-codex::gpt-6.2-sol");
    expect(extra).toContain("chatgpt-codex::gpt-6.1-sol");
    expect(view.unlisted.size).toBe(0);
    expect(resolveModel("chatgpt-codex::gpt-6.1-sol").provider).toBe("chatgpt-codex");
    expect(resolveModel("chatgpt-codex::gpt-6.1-sol").tags).toContain("reasoning");
  });

  it("never marks models unlisted from a fallback or empty catalogue", () => {
    expect(reconcileCatalog("openai", [], true).unlisted.size).toBe(0);
    expect(reconcileCatalog("openai", [{ wire: "gpt-6.2-sol", label: "x" }], false).unlisted.size).toBe(0);
  });

  // Each CLI model is its own entry, so it can be starred and picked directly.
  it("turns every CLI model into a selectable variant of that CLI", () => {
    const view = reconcileCatalog("cli-agy", [{ wire: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" }], true);
    expect(view.extra[0].id).toBe("cli-agy::gemini-4-neon-high");
    const info = resolveModel(view.extra[0].id);
    expect(info.provider).toBe("cli-agy");
    expect(parseVariantModelId(view.extra[0].id)?.wire).toBe("gemini-4-neon-high");
  });
});
