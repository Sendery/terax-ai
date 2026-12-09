export const EXCALIDRAW_ASSET_PATH = "/excalidraw/";

// Fonts come from the app (scripts/excalidraw-fonts.mjs), never from a CDN.
// Set before Excalidraw renders or exports, which embeds them from here.
if (typeof window !== "undefined")
  (window as { EXCALIDRAW_ASSET_PATH?: string }).EXCALIDRAW_ASSET_PATH =
    EXCALIDRAW_ASSET_PATH;
