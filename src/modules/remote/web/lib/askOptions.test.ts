import { parsePicker } from "@/modules/remote/web/lib/askOptions";
import { describe, expect, it } from "vitest";

describe("parsePicker", () => {
  it("reads a boxed Claude Code permission prompt", () => {
    const screen = [
      "● Reading src-tauri/src/modules/remote/host.rs",
      "",
      "╭────────────────────────────────────────────╮",
      "│ Bash command                               │",
      "│                                            │",
      "│   cargo test -p terax remote               │",
      "│                                            │",
      "│ Do you want to proceed?                    │",
      "│ ❯ 1. Yes                                   │",
      "│   2. Yes, and don't ask again for cargo    │",
      "│   3. No, and tell Claude what to do (esc)  │",
      "╰────────────────────────────────────────────╯",
    ].join("\n");

    expect(parsePicker(screen)).toEqual({
      question: "Do you want to proceed?",
      options: [
        { number: 1, label: "Yes", selected: true },
        {
          number: 2,
          label: "Yes, and don't ask again for cargo",
          selected: false,
        },
        {
          number: 3,
          label: "No, and tell Claude what to do (esc)",
          selected: false,
        },
      ],
    });
  });

  it("reads an unboxed picker with a footer under it", () => {
    const screen = [
      " Which test runner should I use?",
      "",
      "   1. Vitest",
      " ❯ 2. Jest",
      "   3. Type something.",
      "",
      " Enter to select · ↑/↓ to navigate · Esc to cancel",
    ].join("\n");

    const picker = parsePicker(screen);
    expect(picker?.question).toBe("Which test runner should I use?");
    expect(picker?.options.map((o) => o.label)).toEqual([
      "Vitest",
      "Jest",
      "Type something.",
    ]);
    expect(picker?.options.find((o) => o.selected)?.number).toBe(2);
  });

  it("reads Codex style pointers and parenthesised numbers", () => {
    const screen = [
      "Allow command?",
      "› 1) Yes, proceed (y)",
      "  2) Yes, and don't ask again for this command (a)",
      "  3) No, and tell Codex what to do differently (esc)",
    ].join("\n");

    const picker = parsePicker(screen);
    expect(picker?.question).toBe("Allow command?");
    expect(picker?.options).toHaveLength(3);
    expect(picker?.options[0]).toEqual({
      number: 1,
      label: "Yes, proceed (y)",
      selected: true,
    });
  });

  it("skips description lines between options", () => {
    const screen = [
      "Pick a plan",
      "❯ 1. Small",
      "     Only the parser",
      "  2. Large",
      "     Parser and tests",
    ].join("\n");

    expect(parsePicker(screen)?.options.map((o) => o.number)).toEqual([1, 2]);
  });

  it("ignores numbered lists that are not at the bottom", () => {
    const screen = [
      "Steps:",
      "1. Build",
      "2. Test",
      ...Array.from({ length: 20 }, (_, i) => `output line ${i}`),
    ].join("\n");

    expect(parsePicker(screen)).toBeNull();
  });

  it("needs a run that counts from one without holes", () => {
    expect(parsePicker("Q?\n  2. Yes\n  3. No")).toBeNull();
    expect(parsePicker("Q?\n  1. Yes\n  3. No")).toBeNull();
    expect(parsePicker("Q?\n  1. Only one")).toBeNull();
  });

  it("returns no question when none sits above the options", () => {
    expect(parsePicker("❯ 1. Yes\n  2. No")?.question).toBeNull();
  });

  it("is empty for an ordinary shell screen", () => {
    expect(
      parsePicker("arb@studio ~ $ ls\nsrc  docs\narb@studio ~ $"),
    ).toBeNull();
    expect(parsePicker("")).toBeNull();
  });
});
