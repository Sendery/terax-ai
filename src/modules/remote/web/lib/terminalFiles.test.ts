import { describe, expect, it } from "vitest";
import { sentImageName } from "./terminalFiles";

describe("sentImageName", () => {
  it("keeps the name and gives it the extension of what is sent", () => {
    expect(sentImageName("IMG_2041.HEIC", "image/jpeg")).toBe("IMG_2041.jpg");
    expect(sentImageName("shot.png", "image/png")).toBe("shot.png");
    expect(sentImageName("", "image/jpeg")).toBe("image.jpg");
    expect(sentImageName(".png", "image/webp")).toBe("image.webp");
    expect(sentImageName("notes", "text/plain")).toBe("notes");
  });
});
