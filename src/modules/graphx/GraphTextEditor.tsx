import { buildSharedExtensions } from "@/modules/editor/lib/extensions";
import { useEditorThemeExt } from "@/modules/editor/lib/useEditorThemeExt";
import { EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useMemo } from "react";
import type { GraphOriginFormat } from "./lib/converted";

const LABEL: Record<GraphOriginFormat, string> = {
  mermaid: "Mermaid source",
  plantuml: "PlantUML source",
};

/** A plain text editor for the Mermaid or PlantUML a GraphX document is converted from. */
export function GraphTextEditor({
  format,
  text,
  onChange,
}: {
  format: GraphOriginFormat;
  text: string;
  onChange: (text: string) => void;
}) {
  const theme = useEditorThemeExt();
  const extensions = useMemo(
    () => [
      ...buildSharedExtensions(),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        "aria-label": LABEL[format],
        spellcheck: "false",
      }),
    ],
    [format],
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded border border-border zoom-exempt">
      <CodeMirror
        value={text}
        onChange={onChange}
        theme={theme}
        extensions={extensions}
        height="100%"
        className="terax-code-editor min-h-0 flex-1 overflow-hidden"
      />
    </div>
  );
}
