import { beforeEach, describe, expect, it, vi } from "vitest";

const files = new Map<string, Map<string, unknown>>();
const saves: string[] = [];

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    private data: Map<string, unknown>;
    constructor(private path: string) {
      this.data = files.get(path) ?? new Map();
      files.set(path, this.data);
    }
    async get(key: string) {
      return this.data.get(key);
    }
    async set(key: string, value: unknown) {
      this.data.set(key, value);
    }
    async clear() {
      this.data.clear();
    }
    async save() {
      saves.push(this.path);
    }
  },
}));

const { deleteScene, loadScene, parseStoredScene, saveScene, sceneToStore } =
  await import("./store");

const ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

beforeEach(() => {
  files.clear();
  saves.length = 0;
});

describe("the drawing store", () => {
  it("keeps live elements, the kept app state and only the files in use", () => {
    const scene = sceneToStore({
      elements: [
        { id: "a", fileId: "img1" },
        { id: "b", isDeleted: true, fileId: "img2" },
      ],
      appState: {
        viewBackgroundColor: "#fff",
        selectedElementIds: { a: true },
        zoom: { value: 2 },
      },
      files: { img1: { id: "img1" }, img2: { id: "img2" } },
    });
    expect(scene).toEqual({
      version: 1,
      elements: [{ id: "a", fileId: "img1" }],
      appState: { viewBackgroundColor: "#fff", zoom: { value: 2 } },
      files: { img1: { id: "img1" } },
    });
  });

  it("rejects stored data that is not a scene", () => {
    expect(parseStoredScene(null)).toBeNull();
    expect(parseStoredScene({ elements: "x" })).toBeNull();
    expect(
      parseStoredScene({ elements: [1, { id: "a" }], appState: { evil: 1 } }),
    ).toEqual({
      version: 1,
      elements: [{ id: "a" }],
      appState: {},
      files: {},
    });
  });

  it("saves each drawing to its own file and refuses other ids", async () => {
    const scene = sceneToStore({
      elements: [{ id: "a" }],
      appState: {},
      files: {},
    });
    await saveScene(ID, scene);
    expect(saves).toEqual([`sketches/${ID}.json`]);
    expect(await loadScene(ID)).toEqual(scene);
    await expect(saveScene("../settings", scene)).rejects.toThrow(
      /Invalid drawing id/,
    );
  });

  it("ignores a late save after the drawing was deleted", async () => {
    const scene = sceneToStore({
      elements: [{ id: "a" }],
      appState: {},
      files: {},
    });
    await saveScene(ID, scene);
    await deleteScene(ID);
    await saveScene(ID, scene);
    expect(await loadScene(ID)).toBeNull();
  });
});
