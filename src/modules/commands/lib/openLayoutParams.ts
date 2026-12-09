import { OPEN_LAYOUTS } from "@/modules/tabs/lib/openBeside";

/**
 * The two arguments every command that opens a view takes: where it goes and
 * which terminal asked. One wording, so the MCP schema shows one argument.
 */
export const OPEN_LAYOUT_PARAM = {
  name: "open",
  type: "enum",
  required: false,
  description:
    "beside: side by side with the agent's own tab (the terminal that ran it) or else the tab on screen, reusing that tab's side view. tab: a tab of its own. ask: a tab, plus an offer to the user to show it beside. Omitted: videos, audio, diagrams and drawings follow the user's setting (beside by default), anything else opens a tab. The result says where it went and why when it could not go beside.",
  values: OPEN_LAYOUTS,
} as const;

export const CALLER_PTY_PARAM = {
  name: "callerPtyId",
  type: "integer",
  required: false,
  description:
    "The Terax terminal the call comes from (TERAX_PTY_ID), the anchor for beside. The MCP server and the Pi extension fill it in; omit it.",
  min: 0,
} as const;
