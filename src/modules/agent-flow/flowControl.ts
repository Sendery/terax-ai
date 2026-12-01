import { create } from "zustand";
import type { WorkspaceCommandPayloads } from "@/modules/commands/lib/workspaceCommands";

export type FlowControl = {
  filter?: WorkspaceCommandPayloads["agent-flow.filter"] & { id: string };
  replay?: WorkspaceCommandPayloads["agent-flow.replay"] & { id: string };
};

export const useFlowControl = create<FlowControl>(() => ({}));
