import {
  aiImagePlan,
  attachmentName,
  confirmLabel,
  DEFAULT_CHOICE,
  toggleTarget,
} from "@/modules/sketch/recording/lib/sendPlan";
import { describe, expect, it } from "vitest";

describe("the Stop dialog's choices", () => {
  it("labels the confirm button by what it does", () => {
    expect(confirmLabel(DEFAULT_CHOICE)).toBe("Send to Terax AI");
    const both = toggleTarget(DEFAULT_CHOICE, "clipboard", true);
    expect(both.targets).toEqual(["ai", "clipboard"]);
    expect(confirmLabel(both)).toBe("Send and copy");
    const copyOnly = toggleTarget(both, "ai", false);
    expect(confirmLabel(copyOnly)).toBe("Copy");
    expect(confirmLabel(toggleTarget(copyOnly, "clipboard", false))).toBe(
      "Keep recording",
    );
    expect(
      toggleTarget(toggleTarget(copyOnly, "ai", true), "ai", true).targets,
    ).toEqual(["ai", "clipboard"]);
  });

  it("fits the images within the chat's limit", () => {
    const max = 10;
    expect(aiImagePlan(6, 3, max)).toEqual({ gif: true, png: true });
    expect(aiImagePlan(8, 3, max)).toEqual({ gif: true, png: false });
    expect(aiImagePlan(12, 3, max)).toEqual({ gif: false, png: true });
    expect(aiImagePlan(null, null, max)).toEqual({ gif: false, png: false });
  });

  it("names attachments after the drawing", () => {
    expect(attachmentName("Payments flow / v2", "gif")).toBe(
      "Payments-flow-v2-recording.gif",
    );
    expect(attachmentName("   ", "txt")).toBe("drawing-recording.txt");
  });
});
