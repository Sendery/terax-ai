import { AgentIcon } from "@/modules/agents/lib/agentIcon";
import type { AgentHarness } from "@/modules/agents/lib/types";
import type { RemoteTabPane } from "@/modules/remote/lib/protocol";
import { TerminalIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { CSSProperties } from "react";

const HARNESSES: ReadonlySet<string> = new Set<AgentHarness>([
  "pi",
  "claude",
  "codex",
  "copilot",
  "agy",
  "grok",
  "generic",
]);

const ICON_PX = { sm: 12, md: 18 } as const;

/**
 * A pane's identity as Agent Flow draws it: the agent's mark (or a terminal
 * for a shell) in a tilted tile of the tab's colour. Jumping from a Flow node
 * (an agent or one of its subagents) to its terminal lands on the same mark.
 */
export function PaneGlyph({
  agent,
  color,
  size = "md",
}: {
  agent: RemoteTabPane["agent"] | undefined;
  color: string | null | undefined;
  size?: keyof typeof ICON_PX;
}) {
  const px = ICON_PX[size];
  const harness =
    agent && HARNESSES.has(agent.harness)
      ? (agent.harness as AgentHarness)
      : undefined;
  return (
    <span
      className="r-glyph"
      data-size={size}
      aria-hidden="true"
      style={color ? ({ "--r-glyph": color } as CSSProperties) : undefined}
    >
      <span className="r-glyph-mark">
        {agent ? (
          <AgentIcon agent={agent.agent} harness={harness} size={px} />
        ) : (
          <HugeiconsIcon icon={TerminalIcon} size={px} />
        )}
      </span>
    </span>
  );
}
