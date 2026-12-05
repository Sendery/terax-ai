import type { Plugin } from "vite";

export declare const EXCALIDRAW_FONT_FAMILIES: readonly string[];
export declare function listExcalidrawFonts(root: string): string[];
export declare function resolveExcalidrawFont(root: string, url: string | undefined): string | null;
export declare function excalidrawFonts(): Plugin;
export declare function isDroppedExcalidrawLocale(source: string, importer: string | undefined): boolean;
export declare function excalidrawEnglishOnly(): Plugin;
