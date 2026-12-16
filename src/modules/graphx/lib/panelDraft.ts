import type { GraphTab } from "@/modules/tabs";
import { type GraphOriginFormat, STARTER_TEXT } from "./converted";

export type SourceFormat = "json" | GraphOriginFormat;
export type GraphEdits = Partial<
  Record<SourceFormat, { revision: number; value: string }>
>;

export function storedText(tab: GraphTab, format: SourceFormat) {
  if (format === "json") return tab.source;
  return tab.origin?.format === format ? tab.origin.text : STARTER_TEXT[format];
}

export function panelDraft(
  tab: GraphTab,
  selection: { revision: number; format: SourceFormat } | undefined,
  edits: GraphEdits,
) {
  const format = selection?.revision === tab.revision
    ? selection.format
    : tab.origin?.format ?? "json";
  const value = (key: SourceFormat) => {
    const edit = edits[key];
    return edit?.revision === tab.revision ? edit.value : storedText(tab, key);
  };
  const draft = value("json");
  const text = format === "json" ? "" : value(format);
  const dirty = format === "json"
    ? draft !== tab.source
    : format !== tab.origin?.format || text !== tab.origin?.text;
  const stale = (Object.keys(edits) as SourceFormat[]).filter(
    (key) => edits[key]?.revision !== tab.revision,
  );
  return { format, draft, text, dirty, stale };
}
