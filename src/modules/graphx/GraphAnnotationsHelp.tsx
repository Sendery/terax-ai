import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import engine from "@/modules/graphx/engine.json";
import type { ReactNode } from "react";

type Row = readonly [string, string];

/** Node keys of `id@{ ... }` (flowchart and block) and `%% @gx <id> { ... }`. */
const NODE_KEYS: readonly Row[] = [
  [
    "heat",
    "A number that tints the node and shows the figure; its scale goes in the root fx.heat.",
  ],
  [
    "spark",
    'A series such as "40 52 61 58", drawn on the card with its last value.',
  ],
  ["unit", "The unit of spark and value."],
  ["progress", "0 to 1 or 0 to 100: a progress ring."],
  ["alert", "crit, warn, info or ok: a pulsing halo."],
  [
    "owner",
    "The id of a team in the root owners: its initials, filter and colour by team.",
  ],
  [
    "value, change, min, max, decimals",
    "Numbers for the kpi and gauge shapes (set the shape with %% @gx).",
  ],
  [
    "thresholds, good",
    'Gauge thresholds ("40 20") and which way of change is good (down, high).',
  ],
  ["summary, subtitle", "The tooltip and panel summary, and the subtitle."],
  ["status", "A key of the root statuses: its label and colour."],
  [
    "color, kind, tags, delta",
    "Own colour; a GraphX kind for the icon (service, datastore, queue, user...); search tags; added, modified or removed.",
  ],
];

const EDGE_KEYS: readonly Row[] = [
  ["animate", "true, fast or slow animates the edge."],
  ["rate, speed, weight", "Flow (particles), particle speed and stroke width."],
  ["emphasis", "hero (one or two at most) or muted."],
  [
    "summary, data, trigger",
    "What the edge does, what travels on it and what fires it.",
  ],
  [
    "label, color, delta, curve",
    "Its label, colour, diff mark and a curved line.",
  ],
  ["head, tail, headLabel, tailLabel", "Arrow heads and cardinalities."],
];

const STRUCTURED: readonly Row[] = [
  [
    "Root (no id)",
    'fx, owners, timeline, statuses, tour, filters, legend, title, summary, initialDepth, focus, flows. A text fx is a preset; false or "off" turns effects off.',
  ],
  [
    "With an id",
    "Everything above plus blocks, metrics, parts, notes, files, a GraphX shape (kpi, gauge, donut, table...), rows, span, score, badge, avatar, fill, textColor, frame.",
  ],
  [
    "ER diagram lanes",
    'Group tables with one strict JSON comment per entity, such as %% @gx USER {"lane":"buyers"}. Use a short identifier distinct from entity ids.',
  ],
  [
    "Ignored at the root",
    "levels, layout, theme, icons, collapsed, minimap, direction, lanes, initialView: edit the JSON for those.",
  ],
  [
    "Left out by Terax",
    "links and any *_html field: GraphX in Terax never carries links or markup. A tour step's body_html is kept as plain text.",
  ],
];

const PLANTUML: readonly Row[] = [
  [
    "Diagrams",
    "@startuml with class, object, component, deployment, use case, state, activity (the new syntax: start, :action;, stop) and sequence diagrams.",
  ],
  [
    "Kept",
    "Elements with their UML shape, stereotypes, members (visibility, static, abstract), packages and nested nodes as foldable levels, relations with their UML type, multiplicities, labels and colours, notes, and sequences with frames (alt, loop, par...), notes, activations and separators.",
  ],
  [
    "Ignored",
    "Styling (skinparam, hide, scale...) is ignored silently; anything else without an equivalent is listed as a warning under the editor, never dropped silently. !include content is not in the text, so it is skipped with a warning.",
  ],
  [
    "Annotations",
    "PlantUML has no @gx annotations yet. Convert, then enrich the GraphX JSON, or write the diagram in Mermaid to annotate it.",
  ],
];

function Table({ rows }: { rows: readonly Row[] }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-3 gap-y-1.5 text-xs">
      {rows.map(([term, text]) => (
        <div key={term} className="contents">
          <dt className="font-mono text-[11px] text-foreground">{term}</dt>
          <dd className="text-muted-foreground">{text}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

const code =
  "block whitespace-pre overflow-x-auto rounded bg-muted px-2 py-1.5 font-mono text-[11px]";

/** The "?" next to the Mermaid and PlantUML editor: what Terax's GraphX reads beyond plain Mermaid. */
export function GraphAnnotationsHelp() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          className="rounded px-2 py-1 font-medium hover:bg-accent"
          aria-label="GraphX annotations for Mermaid and PlantUML"
          title="Annotations GraphX reads in Mermaid and PlantUML"
        >
          ?
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Mermaid and PlantUML in GraphX</DialogTitle>
          <DialogDescription>
            GraphX {engine.version} converts the text to its own JSON, which is
            what the panel stores. An annotated Mermaid is still valid Mermaid:
            Mermaid ignores extra keys in @{"{...}"} and %% comments, so it
            still renders on GitHub.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          <Section title="Two ways to annotate Mermaid">
            <Table
              rows={[
                [
                  "id@{ key: value }",
                  "Only flowchart (graph) and block. Flat values: numbers, short text, lists of numbers. No JSON objects or lists.",
                ],
                [
                  "%% @gx { json }",
                  "All 18 diagram types, applied after the conversion: root data with no id, or the structured data of a node, lane or edge with %% @gx <id> { json }. One line each; lax JSON (single quotes, bare keys, trailing comma) is fine; several lines add up.",
                ],
              ]}
            />
            <code
              className={code}
            >{`api@{ shape: hex, label: "Payments API", heat: 85, spark: "40 52 61 58", unit: "ms", alert: warn }
web e1@--> api
e1@{ rate: 900, speed: fast, summary: "Card payments" }
%% @gx { "fx": { "heat": { "label": "p95 latency", "unit": "ms", "domain": [0, 400] } } }
%% @gx api { "blocks": [ { "type": "callout", "tone": "warn", "text": "p95 above **80 ms**" } ] }
%% @gx k1 { "shape": "kpi", "value": 820, "change": 4.2, "unit": "orders/h" }`}</code>
            <p className="text-xs text-muted-foreground">
              In sequence, class, state, ER, gantt and C4 diagrams put data in
              %% @gx {"<id>"}, not in @{"{}"}. When a declaration also sets
              shape, the shape decides the kind: set kind on a separate id@
              {"{ kind: ... }"} line or in %% @gx. blocks, metrics, parts, notes
              and files only go in %% @gx.
            </p>
          </Section>
          <Section title="Node keys">
            <Table rows={NODE_KEYS} />
          </Section>
          <Section title="Edge keys (the edge needs an id: a e1@--> b, then e1@{ ... })">
            <Table rows={EDGE_KEYS} />
            <p className="text-xs text-muted-foreground">
              The arrow decides the edge type, not a key: --&gt; a call, -.-&gt;
              asynchronous or an event (dashed), ==&gt; the main path (hero).
            </p>
          </Section>
          <Section title="%% @gx: root and structured data">
            <Table rows={STRUCTURED} />
          </Section>
          <Section title="Theme and hand-drawn look">
            <p className="text-xs text-muted-foreground">
              They stay Mermaid&apos;s: frontmatter config (theme: neutral,
              forest, dark or base; look: handDrawn) or %%
              {'{init: {"theme": "neutral"}}'}%%.
            </p>
          </Section>
          {engine.converters.includes("plantuml") && (
            <Section title="PlantUML">
              <Table rows={PLANTUML} />
            </Section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
