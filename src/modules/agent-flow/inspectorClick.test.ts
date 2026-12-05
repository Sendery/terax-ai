import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/platform", () => ({ MOD_KEY: "⌘", IS_MAC: true }));

const { jumpsTimeline } = await import("./FlowInspector");

describe("clicking an event in the Agent Flow side panel", () => {
  it("only moves the timeline with Cmd or Ctrl held", () => {
    expect(jumpsTimeline({ metaKey: false, ctrlKey: false })).toBe(false);
    expect(jumpsTimeline({ metaKey: true, ctrlKey: false })).toBe(true);
    expect(jumpsTimeline({ metaKey: false, ctrlKey: true })).toBe(true);
  });
});
