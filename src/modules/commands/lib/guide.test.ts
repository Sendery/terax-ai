import { describe, expect, it } from "vitest";
import { GUIDE_TOPICS } from "./appCommands";
import {
  AGENT_EXCLUSIONS,
  AREAS,
  buildGuide,
  GUIDE_SIZE_LIMIT,
  RECIPES,
  TAB_KINDS,
} from "./guide";
import { COMMAND_IDS } from "./registry";

describe("app.guide", () => {
  it("answers every topic within the size bound", () => {
    for (const topic of GUIDE_TOPICS) {
      const guide = buildGuide(topic);
      expect(guide.topic).toBe(topic);
      expect(guide.topics).toEqual(GUIDE_TOPICS);
      const size = new TextEncoder().encode(guide.content).length;
      expect(size, topic).toBeLessThanOrEqual(GUIDE_SIZE_LIMIT);
      expect(size, topic).toBeGreaterThan(500);
    }
  });

  it("defaults to the overview, which names every topic and tab kind", () => {
    const { content, topic } = buildGuide();
    expect(topic).toBe("overview");
    for (const t of GUIDE_TOPICS) expect(content).toContain(t);
    for (const kind of Object.keys(TAB_KINDS))
      expect(content).toContain(`- ${kind} (`);
  });

  // Generated from the MCP grouping: a new command shows up without anyone
  // editing the guide.
  it("lists every registry command with its policy", () => {
    const { content } = buildGuide("commands");
    for (const id of COMMAND_IDS)
      expect(content, id).toMatch(
        new RegExp(`-> ${id.replace(/\./g, "\\.")} \\[(read|act|approve)\\]`),
      );
  });

  it("covers every palette entry and every shortcut", () => {
    const palette = buildGuide("palette", {
      paletteItems: [
        {
          id: "tab.newSketch",
          title: "New drawing (Excalidraw)",
          group: "Tabs",
        },
      ],
    }).content;
    expect(palette).toContain(
      "tab.newSketch (New drawing (Excalidraw)): palette.run",
    );
    expect(palette).toContain("tab.close: use tab.close");
    expect(palette).toContain("spaces.switch.<id>");
    const shortcuts = buildGuide("shortcuts", { mac: true }).content;
    expect(shortcuts).toContain("view.zoomIn (");
    expect(shortcuts).toContain("Cmd+1..9");
    expect(shortcuts).toContain("terminal.clear (");
  });

  it("names only real commands in its curated parts", () => {
    const named = [
      ...Object.values(TAB_KINDS).flatMap((k) => k.commands),
      ...AREAS.flatMap((a) => a.commands),
      ...RECIPES.flatMap((r) => r.commands),
    ];
    for (const id of named) expect(COMMAND_IDS, id).toContain(id);
    for (const recipe of RECIPES)
      for (const id of recipe.commands)
        expect(recipe.steps, recipe.task).toContain(
          id === "palette.list" || id === "palette.run"
            ? "palette"
            : id.split(".")[0],
        );
  });

  it("states what stays out of agent reach and why", () => {
    const { content } = buildGuide("limits");
    for (const e of AGENT_EXCLUSIONS) {
      expect(content).toContain(e.capability);
      expect(e.reason.length).toBeGreaterThan(30);
    }
    expect(content).toContain("Private terminals");
  });
});
