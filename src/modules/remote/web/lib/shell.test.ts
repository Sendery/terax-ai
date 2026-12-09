import { resolveAppearance } from "@/modules/remote/web/lib/appearance";
import { createBackStack } from "@/modules/remote/web/lib/back";
import { colorValue } from "@/modules/remote/web/lib/colors";
import {
  parseAppearance,
  parseDesktop,
} from "@/modules/remote/web/lib/companion";
import { fitWithin } from "@/modules/remote/web/lib/images";
import {
  ctrlKeyFor,
  draftInput,
  draftLines,
  insertsLineBreak,
  submitsField,
  typedChar,
} from "@/modules/remote/web/lib/keys";
import { desktopFromHash } from "@/modules/remote/web/lib/view";
import { describe, expect, it, vi } from "vitest";

describe("companion bridge parsing", () => {
  it("reads the shell's appearance and fills in defaults", () => {
    expect(
      parseAppearance(
        JSON.stringify({
          mode: "system",
          followDesktop: true,
          theme: "nord",
          accent: "#ff0000",
          uiFont: "Inter",
          monoFont: "Fira Code",
          textScale: 1.2,
        }),
      ),
    ).toEqual({
      mode: "system",
      followDesktop: true,
      theme: "nord",
      accent: "#ff0000",
      uiFont: "Inter",
      monoFont: "Fira Code",
      textScale: 1.2,
    });
    expect(parseAppearance("{}")).toMatchObject({ mode: "dark", textScale: 1 });
    expect(parseAppearance({ textScale: 9 })?.textScale).toBe(2);
    expect(parseAppearance("not json")).toBeNull();
    expect(parseAppearance(null)).toBeNull();
  });

  it("reads the desktop as the user customised it", () => {
    expect(
      parseDesktop(
        '{"id":"d1","name":"Mac Studio","color":"blue","icon":"monitor"}',
      ),
    ).toEqual({
      id: "d1",
      name: "Mac Studio",
      color: "blue",
      icon: "monitor",
    });
    expect(parseDesktop('{"name":"Only a name"}')).toMatchObject({
      id: "Only a name",
    });
    expect(parseDesktop("{}")).toBeNull();
  });
});

describe("resolveAppearance", () => {
  const known = (id: string) =>
    ["terax-default", "nord", "claude"].includes(id);

  it("keeps the default dark theme without the shell", () => {
    expect(resolveAppearance(null, true, known, "terax-default")).toMatchObject(
      {
        themeId: "terax-default",
        mode: "dark",
      },
    );
  });

  it("follows the system for mode system", () => {
    const appearance = parseAppearance({ mode: "system", theme: "nord" });
    expect(
      resolveAppearance(appearance, false, known, "terax-default").mode,
    ).toBe("light");
    expect(
      resolveAppearance(appearance, true, known, "terax-default").mode,
    ).toBe("dark");
  });

  it("maps a -light theme id to the light variant of the theme", () => {
    const appearance = parseAppearance({ mode: "dark", theme: "claude-light" });
    expect(
      resolveAppearance(appearance, true, known, "terax-default"),
    ).toMatchObject({
      themeId: "claude",
      mode: "light",
    });
  });

  it("falls back to the default for an unknown theme and resolves the accent", () => {
    const appearance = parseAppearance({ theme: "nope", accent: "violet" });
    expect(
      resolveAppearance(appearance, true, known, "terax-default"),
    ).toMatchObject({
      themeId: "terax-default",
      accent: "#a855f7",
    });
  });
});

describe("colorValue", () => {
  it("accepts tab colour names and hex, nothing else", () => {
    expect(colorValue("blue")).toBe("#3b82f6");
    expect(colorValue("#abc")).toBe("#abc");
    expect(colorValue("url(x)")).toBeNull();
    expect(colorValue(null)).toBeNull();
  });
});

describe("back stack", () => {
  it("asks the newest handler first and falls through", () => {
    const stack = createBackStack();
    const base = vi.fn(() => false);
    const modal = vi.fn(() => true);
    stack.push(base);
    const remove = stack.push(modal);

    expect(stack.press()).toBe(true);
    expect(base).not.toHaveBeenCalled();
    remove();
    expect(stack.press()).toBe(false);
    expect(base).toHaveBeenCalledOnce();
  });

  it("survives a handler that throws", () => {
    const stack = createBackStack();
    stack.push(() => true);
    stack.push(() => {
      throw new Error("broken");
    });
    expect(stack.press()).toBe(true);
  });
});

describe("keys", () => {
  it("turns a letter into the control key the bridge knows", () => {
    expect(ctrlKeyFor("c")).toBe("ctrl-c");
    expect(ctrlKeyFor("R")).toBe("ctrl-r");
    expect(ctrlKeyFor("b")).toBeNull();
    expect(ctrlKeyFor("1")).toBeNull();
  });

  it("finds the one character typed into a field", () => {
    expect(typedChar("ab", "abc")).toBe("c");
    expect(typedChar("ac", "abc")).toBe("b");
    expect(typedChar("ab", "a")).toBeNull();
    expect(typedChar("a", "abc")).toBeNull();
  });
});

describe("images", () => {
  it("scales the longer side down to the limit", () => {
    expect(fitWithin(4000, 3000)).toEqual({
      width: 2000,
      height: 1500,
      scaled: true,
    });
    expect(fitWithin(1000, 3000)).toEqual({
      width: 667,
      height: 2000,
      scaled: true,
    });
    expect(fitWithin(800, 600)).toEqual({
      width: 800,
      height: 600,
      scaled: false,
    });
  });
});

describe("desktopFromHash", () => {
  it("reads the desktop id next to the token", () => {
    expect(desktopFromHash("#t=abc&d=desk_1")).toBe("desk_1");
    expect(desktopFromHash("#d=../x")).toBeNull();
    expect(desktopFromHash("#t=abc")).toBeNull();
  });
});

describe("the terminal field", () => {
  it("sends its text with Enter, and a bare Enter when empty", () => {
    expect(draftInput("git status")).toEqual({
      text: "git status",
      submit: true,
    });
    expect(draftInput("")).toEqual({ key: "enter" });
    // Spaces are typed: a picker may want one.
    expect(draftInput(" ")).toEqual({ text: " ", submit: true });
    expect(draftInput("\n")).toEqual({ key: "enter" });
  });

  it("keeps a pasted block's lines and drops its trailing break", () => {
    expect(draftInput("cd /tmp\r\nls\r\n")).toEqual({
      text: "cd /tmp\nls",
      submit: true,
    });
    expect(draftLines("cd /tmp\r\nls\r\n")).toBe(2);
    expect(draftLines("ls")).toBe(1);
    expect(draftLines("")).toBe(0);
  });

  it("submits on every Enter except inside a composition", () => {
    expect(submitsField({ key: "Enter" })).toBe(true);
    expect(submitsField({ key: "Enter", keyCode: 13 })).toBe(true);
    expect(submitsField({ key: "Enter", isComposing: true })).toBe(false);
    expect(submitsField({ key: "Enter", keyCode: 229 })).toBe(false);
    expect(submitsField({ key: "a" })).toBe(false);
    expect(insertsLineBreak("insertParagraph")).toBe(true);
    expect(insertsLineBreak("insertLineBreak")).toBe(true);
    expect(insertsLineBreak("insertFromPaste")).toBe(false);
  });
});
