import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { CSSProperties } from "react";

type Swatch = {
  color: string;
  label: string;
  detail: string;
  shape?: "dot" | "ring" | "dash" | "diamond";
};

/** The dot on each node: the session's state (`describeActor`, scene.ts). */
const STATES: readonly Swatch[] = [
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Working",
    detail:
      "The agent is running a turn. The tab colour, or blue when the tab has none.",
  },
  {
    color: "var(--flow-warn)",
    label: "Needs input",
    detail: "Waiting for you: a permission, a question or a prompt.",
  },
  {
    color: "var(--flow-good)",
    label: "Turn complete",
    detail: "The agent finished its turn or the subagent returned.",
  },
  {
    color: "var(--flow-bad)",
    label: "Error",
    detail: "The agent or the command failed.",
  },
  {
    color: "var(--flow-dim)",
    label: "Idle",
    detail:
      "Exited, from history, or a process that is listening or scheduled.",
  },
];

/** Ticks on the ring around a node: its last 12 events, clockwise from the top (`signalTone`). */
const SIGNALS: readonly Swatch[] = [
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Message",
    detail: "Your prompt or the agent's reply.",
  },
  {
    color: "var(--flow-tool)",
    label: "Tool",
    detail: "A tool call or a task's activity.",
  },
  {
    color: "var(--flow-branch)",
    label: "Branch",
    detail:
      "Delegated to a subagent, a monitor, a background job or a loop; a subagent reporting back; text Terax sent to the terminal.",
  },
  {
    color: "var(--flow-good)",
    label: "Return",
    detail: "A subagent returned, or a turn ended.",
  },
  {
    color: "var(--flow-warn)",
    label: "Attention",
    detail: "A permission, a question, a terminal alert or an error.",
  },
  {
    color: "var(--flow-dim)",
    label: "State",
    detail: "Started, exited and other changes.",
  },
];

const MARKS: readonly Swatch[] = [
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Fixed dot",
    detail: "Top right of the node: its state, with the colours above.",
    shape: "dot",
  },
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Orbiting dot and arc",
    detail:
      "Decoration that shows the map is live. The arc spins fast while the agent works and slowly when idle. Only with motion enabled.",
    shape: "ring",
  },
  {
    color: "var(--flow-dim)",
    label: "Outer arc and “NN% context”",
    detail:
      "Share of the model's context window used by the last request. Only Codex reports it.",
    shape: "ring",
  },
  {
    color: "var(--flow-warn)",
    label: "Corner mark",
    detail:
      "Bottom right: an unread terminal notification. A diamond for a question or an error.",
    shape: "diamond",
  },
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Expanding ring",
    detail:
      "New activity in the last few seconds, or a notification that just arrived.",
    shape: "ring",
  },
  {
    color: "var(--flow-dim)",
    label: "Dashed border",
    detail:
      "A subagent. Monitor, loop and background job nodes carry their own icon.",
    shape: "dash",
  },
];

const LINKS: readonly Swatch[] = [
  {
    color: "var(--flow-accent, var(--flow-default))",
    label: "Solid line, arrow to the child",
    detail: "A session delegated work to a subagent or task.",
    shape: "dash",
  },
  {
    color: "var(--flow-dim)",
    label: "Dashed line, arrow to the parent",
    detail: "The subagent or task returned.",
    shape: "dash",
  },
  {
    color: "var(--flow-tool)",
    label: "Terminal relay",
    detail:
      "Terax typed text from one terminal into another. Purple and thicker when it came from the Terax AI coordinator.",
    shape: "dash",
  },
  {
    color: "var(--flow-warn)",
    label: "Shared file (dashed)",
    detail: "Two sessions touched the same file and at least one wrote it.",
    shape: "dash",
  },
];

const TERMS: readonly [string, string][] = [
  [
    "Session",
    "One agent run in a terminal pane. Its box takes the tab's colour.",
  ],
  ["Shell N", "Which split pane of the tab the session runs in."],
  [
    "Subagent / task",
    "Work a session delegated: a subagent, a monitor, a background job or a loop.",
  ],
  ["Coordinator", "Terax AI, when it drives other terminals."],
  [
    "Tokens",
    "What the agent's transcript reports. Each agent counts differently (Claude includes cache reads and writes); cost shows only when the agent reports it (Pi).",
  ],
  [
    "History",
    "A past session from the agent's own transcripts, matched by the project folder.",
  ],
  [
    "Live / replay",
    "Live follows what happens now; moving the timeline replays the map as it was then.",
  ],
  [
    "Active / All sessions",
    "Active hides sessions that ended (and finished turns after 30 s); All shows history too.",
  ],
];

const EVENTS =
  "Tracked events: started, working, needs input, turn complete, subagent reported back, terminal alert, exited and errors (from the terminal and the agent's hooks); prompts, replies, tool calls with the files they read or wrote, delegations, monitors, background jobs, loops and returns (from the agent's transcript); text Terax sent to a terminal.";

function Marker({ color, shape = "dot" }: Pick<Swatch, "color" | "shape">) {
  return (
    <i
      className="flow-legend-mark"
      data-shape={shape}
      style={{ "--flow-legend": color } as CSSProperties}
      aria-hidden
    />
  );
}

function Section({
  title,
  items,
}: {
  title: string;
  items: readonly Swatch[];
}) {
  return (
    <section>
      <h3>{title}</h3>
      <dl>
        {items.map((item) => (
          <div key={item.label}>
            <dt>
              <Marker color={item.color} shape={item.shape} />
              {item.label}
            </dt>
            <dd>{item.detail}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** What every colour, mark and line of the Agent Flow map means. */
export function FlowLegend() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="flow-legend-trigger"
          aria-label="Legend: what the map shows"
          title="Legend"
        >
          ?
        </button>
      </PopoverTrigger>
      <PopoverContent
        className="flow-legend"
        aria-label="Agent Flow legend"
        align="end"
        side="top"
        sideOffset={8}
      >
        <h2>Agent Flow legend</h2>
        <Section title="Node state" items={STATES} />
        <Section title="Marks around a node" items={MARKS} />
        <Section title="Ring ticks: the last 12 events" items={SIGNALS} />
        <Section title="Lines" items={LINKS} />
        <section>
          <h3>Terms</h3>
          <dl>
            {TERMS.map(([term, text]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </section>
        <p>{EVENTS}</p>
        <p>
          The timeline at the bottom groups its ticks a little differently:
          finished turns, subagent reports and terminal alerts are grey there;
          only returns are green.
        </p>
      </PopoverContent>
    </Popover>
  );
}
