import { describe, expect, it } from "vitest";
import { pairingQrDataUrl, secondsLeft } from "./pairing";

describe("pairing helpers", () => {
  it("renders the payload as an inline SVG image", () => {
    const url = pairingQrDataUrl(
      "terax://pair?v=1&a=tcomFwWCCcjS5nKNqAod034nWoJZW0LZqDhhC8U_dKdnDRYQ8uNGFpGQEu&c=00112233445566778899aabbccddeeff&n=Mac",
    );
    expect(url.startsWith("data:image/svg+xml;utf8,")).toBe(true);
    expect(decodeURIComponent(url)).toContain("<svg");
  });

  it("counts down to zero and stays there", () => {
    expect(secondsLeft(10_000, 4_100)).toBe(6);
    expect(secondsLeft(10_000, 10_000)).toBe(0);
    expect(secondsLeft(10_000, 99_000)).toBe(0);
  });
});
