import { describe, expect, it } from "vitest";
import { errorText } from "./openErrors";

describe("the text a terminal pane shows for an error", () => {
  it("never shows [object Object] for a {code, message} refusal", () => {
    expect(
      errorText({
        code: "command_failed",
        message: "Terminal pane 4 has not started yet",
      }),
    ).toBe("Terminal pane 4 has not started yet");
  });

  it("reads errors and strings as they are, and falls back for the rest", () => {
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
    expect(errorText({ code: 1 })).toBe('{"code":1}');
    expect(errorText({})).toBe("The terminal could not be opened");
    expect(errorText(null)).toBe("null");
  });
});
