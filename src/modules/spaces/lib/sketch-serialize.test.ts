import {
  hydrateTabs,
  type SerializedTab,
  serializeTabs,
} from "@/modules/spaces/lib/serialize";
import { labelFor, type SketchTab } from "@/modules/tabs";
import { expect, it } from "vitest";

const sketch: SketchTab = {
  id: 1,
  kind: "sketch",
  spaceId: "space",
  title: "Drawing",
  customTitle: "Whiteboard",
  sketchId: "0f8fad5b-d9cb-469f-a165-70867728950e",
  color: "blue",
};

it("keeps a drawing tab across restarts by its id, not its scene", () => {
  const stored = serializeTabs([sketch]);
  expect(stored).toEqual([
    {
      kind: "sketch",
      title: "Drawing",
      customTitle: "Whiteboard",
      sketchId: sketch.sketchId,
      color: "blue",
    },
  ]);
  const [tab] = hydrateTabs(
    JSON.parse(JSON.stringify(stored)),
    "restored",
    () => 7,
  );
  expect(tab).toMatchObject({
    id: 7,
    kind: "sketch",
    spaceId: "restored",
    sketchId: sketch.sketchId,
    color: "blue",
  });
  expect(labelFor(tab)).toBe("Whiteboard");
});

it("drops a drawing whose id could name another file", () => {
  const raw = [
    { kind: "sketch", title: "x", sketchId: "../settings" },
  ] as unknown as SerializedTab[];
  expect(hydrateTabs(raw, "restored", () => 1)).toEqual([]);
});
