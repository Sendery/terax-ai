import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PopoverTrigger: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  PopoverContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
}));

const { FlowLegend } = await import("./FlowLegend");

describe("the Agent Flow legend", () => {
  it("explains states, marks, ring ticks, lines and terms", () => {
    const html = renderToStaticMarkup(<FlowLegend />);
    expect(html).toContain('aria-label="Legend: what the map shows"');
    for (const text of [
      "Node state",
      "Needs input",
      "Fixed dot",
      "Orbiting dot and arc",
      "% context",
      "Only Codex reports it",
      "Ring ticks: the last 12 events",
      "Terminal relay",
      "Shared file",
      "Coordinator",
    ])
      expect(html).toContain(text);
  });
});
