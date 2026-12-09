import { describe, expect, it } from "vitest";
import { coerceOpenViewLayout, DEFAULT_PREFERENCES } from "./store";

describe("open view layout preference", () => {
  it("opens media and diagrams beside the current tab by default", () => {
    expect(DEFAULT_PREFERENCES.openViewLayout).toBe("beside");
  });

  it("keeps a stored choice and falls back to the default for anything else", () => {
    expect(coerceOpenViewLayout("tab")).toBe("tab");
    expect(coerceOpenViewLayout("ask")).toBe("ask");
    expect(coerceOpenViewLayout("left")).toBe("beside");
    expect(coerceOpenViewLayout(undefined)).toBe("beside");
    expect(coerceOpenViewLayout(1)).toBe("beside");
  });
});
