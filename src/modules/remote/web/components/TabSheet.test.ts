import { describe, expect, it } from "vitest";
import { tabColorName } from "./TabSheet";

describe("tabColorName", () => {
  it("maps the desktop's hex colour back to its palette name", () => {
    expect(tabColorName("#3b82f6")).toBe("blue");
    expect(tabColorName("#EF4444")).toBe("red");
    expect(tabColorName("#123456")).toBeNull();
    expect(tabColorName(null)).toBeNull();
  });
});
