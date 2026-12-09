import type { RemoteTabsResult } from "@/modules/remote/lib/protocol";
import {
  clampZoom,
  findView,
  fitTransform,
  graphRenderMessage,
  imageSource,
  keepInView,
  MAX_ZOOM,
  MIN_ZOOM,
  viewKindLabel,
  zoomAt,
} from "@/modules/remote/web/lib/viewer";
import { describe, expect, it } from "vitest";

const tabs: RemoteTabsResult = {
  spaces: [],
  tabs: [],
  privateTerminals: 0,
  views: [
    {
      tabId: 3,
      spaceId: "a",
      kind: "graphx",
      title: "Seq",
      color: null,
      active: false,
      origin: "plantuml",
    },
  ],
};

describe("viewer", () => {
  it("finds a view tab and names its kind", () => {
    const view = findView(tabs, 3);
    expect(view?.title).toBe("Seq");
    expect(view && viewKindLabel(view)).toBe("GraphX from PlantUML");
    expect(viewKindLabel({ kind: "sketch", origin: null })).toBe("Drawing");
    expect(findView(tabs, 4)).toBeNull();
    expect(findView({ ...tabs, views: undefined }, 3)).toBeNull();
  });

  it("builds a data URL only for the two picture types and real base64", () => {
    expect(
      imageSource({ mime: "image/png", data: "iVBO+/==", width: 1, height: 1 }),
    ).toBe("data:image/png;base64,iVBO+/==");
    expect(
      imageSource({
        mime: "text/html" as "image/png",
        data: "PGh0bWw+",
        width: 1,
        height: 1,
      }),
    ).toBeNull();
    expect(
      imageSource({
        mime: "image/svg+xml",
        data: '"><script>',
        width: 1,
        height: 1,
      }),
    ).toBeNull();
  });

  it("fits the whole picture, centred, never enlarged", () => {
    expect(
      fitTransform({ width: 1000, height: 500 }, { width: 524, height: 800 }),
    ).toEqual({ scale: 0.5, x: 12, y: 275 });
    expect(
      fitTransform({ width: 100, height: 50 }, { width: 400, height: 400 }),
    ).toEqual({ scale: 1, x: 150, y: 175 });
  });

  it("zooms about a point and within limits", () => {
    const zoomed = zoomAt({ scale: 1, x: 0, y: 0 }, 2, { x: 100, y: 50 });
    expect(zoomed).toEqual({ scale: 2, x: -100, y: -50 });
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(zoomAt({ scale: MAX_ZOOM, x: 5, y: 5 }, 2, { x: 0, y: 0 })).toEqual({
      scale: MAX_ZOOM,
      x: 5,
      y: 5,
    });
  });

  it("keeps part of the picture on screen", () => {
    const viewport = { width: 300, height: 300 };
    const content = { width: 1000, height: 1000 };
    expect(
      keepInView({ scale: 1, x: 5000, y: -5000 }, content, viewport),
    ).toEqual({ scale: 1, x: 252, y: -952 });
  });

  it("asks the GraphX frame to draw a JSON document in the phone's shade", () => {
    expect(graphRenderMessage('{"nodes":[]}', "tok", "g:d:1", true)).toEqual({
      type: "terax:graphx:render",
      token: "tok",
      spec: { nodes: [] },
      documentId: expect.stringMatching(/^remote-[0-9a-z]+$/),
      revision: 1,
      theme: "dark",
    });
    expect(graphRenderMessage("[1]", "tok", "v", false)).toBeNull();
    expect(graphRenderMessage("{", "tok", "v", false)).toBeNull();
  });
});
