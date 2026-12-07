import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

vi.mock("@/modules/theme", () => ({
  useTheme: () => ({ resolvedMode: "dark" }),
}));

import { GraphFrame } from "./GraphFrame";

it("keeps the graph frame out of the app zoom so the graph fills the frame", () => {
  const html = renderToStaticMarkup(
    <GraphFrame
      mermaid
      tab={{
        documentId: "doc",
        revision: 1,
        source: "flowchart LR\n  a --> b",
        title: "Diagram",
      }}
    />,
  );
  const wrapper = html.slice(0, html.indexOf("<iframe"));
  expect(wrapper).toMatch(/class="[^"]*\bzoom-exempt\b/);
  expect(html).toContain('title="Diagram interactive graph"');
});
