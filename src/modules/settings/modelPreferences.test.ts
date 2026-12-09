import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_ID } from "@/modules/ai/config";
import { coerceDefaultModelId, coerceModelIdList } from "./store";

describe("saved model preferences", () => {
  it("moves a retired default model to its successor rather than the app default", () => {
    expect(coerceDefaultModelId("gpt-5.3-codex")).toBe("gpt-6.2-sol");
    expect(coerceDefaultModelId("codex-gpt-5.5")).toBe("codex-gpt-6.2-astra");
    expect(coerceDefaultModelId("cli-codex::gpt-5.1-codex")).toBe("cli-codex::gpt-6.2-sol");
  });

  it("keeps a current default and falls back for junk", () => {
    expect(coerceDefaultModelId("claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(coerceDefaultModelId("cli-agy::gemini-4-neon-high")).toBe("cli-agy::gemini-4-neon-high");
    expect(coerceDefaultModelId("no-such-model")).toBe(DEFAULT_MODEL_ID);
    expect(coerceDefaultModelId(42)).toBe(DEFAULT_MODEL_ID);
    expect(coerceDefaultModelId(undefined)).toBe(DEFAULT_MODEL_ID);
  });

  it("migrates favourites and recents, dropping duplicates and unknown ids", () => {
    expect(
      coerceModelIdList([
        "gemini-2.5-flash",
        "gemini-3.5-flash-lite",
        "gpt-5.4-nano",
        7,
        "nope",
        "openai::gpt-5-mini",
      ]),
    ).toEqual(["gemini-3.5-flash-lite", "gpt-6-luna", "gpt-6.1-terra"]);
    expect(coerceModelIdList("gpt-6.2-sol")).toEqual([]);
  });
});
