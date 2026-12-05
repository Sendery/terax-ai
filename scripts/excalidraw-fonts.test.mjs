import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  isDroppedExcalidrawLocale,
  listExcalidrawFonts,
  resolveExcalidrawFont,
} from "./excalidraw-fonts.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("the self-hosted Excalidraw fonts", () => {
  it("ships the Latin families and leaves the CJK set out", () => {
    const fonts = listExcalidrawFonts(ROOT);
    const families = new Set(fonts.map((font) => font.split("/")[0]));
    expect(families).toEqual(
      new Set(["Excalifont", "Nunito", "ComicShanns", "Lilita", "Virgil", "Liberation", "Cascadia"]),
    );
    expect(fonts.some((font) => font.startsWith("Xiaolai/"))).toBe(false);
  });

  it("serves only fonts that ship", () => {
    const [font] = listExcalidrawFonts(ROOT);
    expect(resolveExcalidrawFont(ROOT, `/excalidraw/fonts/${font}?v=1`)).toMatch(/\.woff2$/);
    expect(resolveExcalidrawFont(ROOT, "/excalidraw/fonts/Xiaolai/Xiaolai-Regular.woff2")).toBeNull();
    expect(resolveExcalidrawFont(ROOT, "/excalidraw/fonts/Nunito/../../index.js")).toBeNull();
    expect(resolveExcalidrawFont(ROOT, "/other/Nunito/a.woff2")).toBeNull();
  });
});

describe("the English-only Excalidraw", () => {
  const importer = "/repo/node_modules/@excalidraw/excalidraw/dist/prod/index.js";

  it("drops every translation but English and the coverage table", () => {
    expect(isDroppedExcalidrawLocale("./locales/de-DE-XR44H4JA.js", importer)).toBe(true);
    expect(isDroppedExcalidrawLocale("./locales/zh-CN-ABCDEFGH.js", importer)).toBe(true);
    expect(isDroppedExcalidrawLocale("./locales/en-B4ZKOASM.js", importer)).toBe(false);
    expect(isDroppedExcalidrawLocale("./locales/percentages-BXMCSKIN.js", importer)).toBe(false);
  });

  it("leaves other packages alone", () => {
    expect(isDroppedExcalidrawLocale("./locales/de-DE-XR44H4JA.js", "/repo/src/app.ts")).toBe(false);
    expect(isDroppedExcalidrawLocale("./chunk-K2UTITRG.js", importer)).toBe(false);
  });
});
