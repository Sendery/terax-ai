import { describe, expect, it } from "vitest";
import {
  coerceOpenViewLayout,
  coerceTerminalLinkLayout,
  DEFAULT_PREFERENCES,
} from "./store";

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

describe("terminal link layout preference", () => {
  it("opens what is clicked in a terminal beside it by default", () => {
    expect(DEFAULT_PREFERENCES.terminalLinkLayout).toBe("beside");
  });

  it("keeps a stored choice and falls back to the default for anything else", () => {
    expect(coerceTerminalLinkLayout("tab")).toBe("tab");
    expect(coerceTerminalLinkLayout("system")).toBe("system");
    expect(coerceTerminalLinkLayout("ask")).toBe("beside");
    expect(coerceTerminalLinkLayout(null)).toBe("beside");
  });
});
