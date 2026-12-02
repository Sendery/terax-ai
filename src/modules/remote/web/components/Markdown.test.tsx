import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { codeLanguageLabel, Markdown } from "./Markdown";

const html = (text: string, streaming = false) =>
  renderToStaticMarkup(<Markdown text={text} streaming={streaming} />);

// What models write in chats, one kind per case.
describe("phone Markdown", () => {
  it("renders headings, emphasis, lists and task lists", () => {
    const out = html(
      [
        "## Plan",
        "",
        "Some **bold**, *italic*, ~~old~~ and `inline` text.",
        "",
        "1. First",
        "   - nested",
        "2. Second",
        "",
        "- [x] done",
        "- [ ] todo",
      ].join("\n"),
    );
    expect(out).toMatch(/<h2[^>]*>Plan<\/h2>/);
    expect(out).toMatch(/data-streamdown="strong">bold</);
    expect(out).toMatch(/<em[^>]*>italic<\/em>/);
    expect(out).toMatch(/<del[^>]*>old<\/del>/);
    expect(out).toContain('<code class="r-code-inline">inline</code>');
    expect(out).toMatch(/<ol[\s\S]*<ul[\s\S]*nested/);
    expect(out.match(/type="checkbox"/g)).toHaveLength(2);
  });

  it("puts fenced code in a block with its language and a copy button", () => {
    const out = html("```ts\nconst a = 1;\n```\n\n```\nplain\nblock\n```");
    expect(out).toContain('class="r-code-lang">typescript</span>');
    expect(out).toContain('class="r-code-lang">text</span>');
    expect(out).toContain("const a = 1;");
    expect(out.match(/r-code-copy/g)).toHaveLength(2);
    expect(out).not.toContain("<pre><div");
  });

  it("colours diffs by line", () => {
    const out = html("```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n```");
    expect(out).toContain('<span class="r-diff-del">-old');
    expect(out).toContain('<span class="r-diff-add">+new');
    expect(out).toContain('<span class="r-diff-hunk">@@');
  });

  it("wraps tables so they scroll", () => {
    const out = html("| Name | Value |\n| --- | ---: |\n| a | 1 |");
    expect(out).toContain('data-streamdown="table-wrapper"');
    expect(out).toMatch(/<th[^>]*>Name<\/th>/);
    expect(out).toMatch(/<td[^>]*>1<\/td>/);
  });

  it("opens web links outside and drops unsafe ones", () => {
    const out = html(
      "[docs](https://example.com/x) and [bad](javascript:alert(1)) and https://bare.example.org",
    );
    expect(out).toContain('href="https://example.com/x"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('href="https://bare.example.org/"');
    expect(out).not.toContain("javascript:");
    expect(out).toContain("bad");
  });

  it("keeps quotes, rules and footnotes", () => {
    const out = html("> quoted\n\n---\n\nText[^1]\n\n[^1]: The note.");
    expect(out).toMatch(/<blockquote[\s\S]*quoted/);
    expect(out).toMatch(/<hr/);
    expect(out).toContain("The note.");
  });

  it("never runs raw HTML a model writes", () => {
    const out = html('<script>alert(1)</script><img src=x onerror="alert(1)">');
    expect(out).not.toContain("<script");
    expect(out).not.toContain("onerror");
  });

  it("closes marks a reply still being written leaves open", () => {
    const out = html("Some **bold and more", true);
    expect(out).not.toContain("**");
    expect(out).toMatch(/data-streamdown="strong">bold and more</);
    const fence = html("```py\nprint(1)", true);
    expect(fence).toContain('class="r-code-lang">python</span>');
    expect(fence).toContain("print(1)");
  });

  it("names languages the way people know them", () => {
    expect(codeLanguageLabel("sh")).toBe("bash");
    expect(codeLanguageLabel("TS")).toBe("typescript");
    expect(codeLanguageLabel(null)).toBe("text");
  });
});
