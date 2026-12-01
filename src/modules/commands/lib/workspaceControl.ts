import { invoke } from "@tauri-apps/api/core";
import { useFlowControl } from "@/modules/agent-flow/flowControl";
import type { AttachDraftFile } from "@/modules/ai/lib/composer";
import { native } from "@/modules/ai/lib/native";
import { playResponseAudio, responseText } from "@/modules/ai/lib/responseAudio";
import { checkReadable, checkReadableCanonical, checkWritableCanonical } from "@/modules/ai/lib/security";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { invalidateRepoDiffs } from "@/modules/editor/lib/diffCache";
import { useSpaces } from "@/modules/spaces";
import type { Tab } from "@/modules/tabs";
import { indexLinkedTabs } from "@/modules/tabs/lib/linkedTabs";
import { hasLeaf } from "@/modules/terminal";
import type { WorkspaceCommandHandlers } from "./workspaceCommands";

type Host = {
  tabs: () => readonly Tab[];
  linkTabs: (tabId: number, partnerId: number) => boolean;
  unlinkTabs: (tabId: number) => void;
  resizeTabs: (key: string, percent: number) => void;
  showFlow: () => void;
  closeFlowTab: (tabId: number) => void;
  createSpace: (name: string, root?: string) => string;
  deleteSpace: (id: string) => void;
  attachFile: AttachDraftFile;
  refreshGit: (repoRoot: string) => void;
};

function fail(message: string): never {
  throw { code: "command_failed", message };
}

async function safePath(path: string) {
  const result = await checkReadableCanonical(path, native.canonicalize);
  if (!result.ok) fail(result.reason);
  return result.canonical;
}

async function gitRepo(path: string) {
  const space = useSpaces.getState().activeId;
  const canonical = await safePath(path);
  if (space !== useSpaces.getState().activeId) fail("The active space changed");
  const repo = await native.gitResolveRepo(canonical);
  if (space !== useSpaces.getState().activeId) fail("The active space changed");
  if (!repo || !checkReadable(repo.repoRoot).ok) fail("No authorized Git worktree at that path");
  return repo.repoRoot;
}

async function validateGitPath(repo: string, path: string) {
  if (/^[A-Za-z]:/.test(path) || path.split(/[\\/]/).some((part) => !part || part === "." || part === "..")) {
    fail("Use a relative file path within the Git worktree");
  }
  const result = await checkWritableCanonical(joinGitPath(repo, path), native.canonicalize);
  if (!result.ok) fail(result.reason);
}

function joinGitPath(root: string, path: string) {
  return root.endsWith("/") ? root + path : `${root}/${path}`;
}

async function chatResponses() {
  const sessionId = useChatStore.getState().activeSessionId;
  if (!sessionId) return [];
  const { getOrCreateChat } = await import("@/modules/ai/store/chatRuntime");
  if (sessionId !== useChatStore.getState().activeSessionId) fail("The active chat changed");
  const chat = getOrCreateChat(sessionId);
  return chat.messages.flatMap((message, index) => {
    if (message.role !== "assistant") return [];
    if (chat.status === "streaming" && index === chat.messages.length - 1) return [];
    const text = responseText(message);
    return text ? [{ id: message.id, text }] : [];
  });
}

export function createWorkspaceCommands(host: Host): WorkspaceCommandHandlers {
  function linkedPair(tabId: number) {
    const pair = indexLinkedTabs(host.tabs()).get(tabId);
    if (!pair) fail("This tab does not belong to a linked pair");
    return pair;
  }
  function gitChanged(root: string) {
    invalidateRepoDiffs(root);
    host.refreshGit(root);
  }
  return {
    "tab.link": ({ tabId, partnerTabId }) => {
      const tab = host.tabs().find((candidate) => candidate.id === tabId);
      if (!tab || !host.linkTabs(tabId, partnerTabId)) fail("Select two available tabs in the same space");
      useSpaces.getState().setActive(tab.spaceId);
      return { leftId: tabId, rightId: partnerTabId, percent: 50 };
    },
    "tab.unlink": ({ tabId }) => {
      const { leftId, rightId } = linkedPair(tabId);
      host.unlinkTabs(tabId);
      return { leftId, rightId };
    },
    "tab.resizeLinked": ({ tabId, percent }) => {
      const { key, leftId, rightId } = linkedPair(tabId);
      host.resizeTabs(key, percent);
      return { leftId, rightId, percent };
    },
    "agent-flow.show": async ({ placement = "tab" }) => {
      if (placement === "window") {
        await invoke("open_agent_flow_window");
        const tab = host.tabs().find((item) => item.kind === "agent-flow");
        if (tab) host.closeFlowTab(tab.id);
      } else {
        await invoke("close_agent_flow_window");
        host.showFlow();
      }
      return { placement };
    },
    "agent-flow.filter": ({ scope, tabId, leafId }) => {
      if ((tabId !== undefined || leafId !== undefined) && !host.tabs().some((tab) =>
        tab.kind === "terminal" && !tab.private &&
        (tabId === undefined || tab.id === tabId) &&
        (leafId === undefined || hasLeaf(tab.paneTree, leafId)))) {
        fail("No public terminal matches the requested source");
      }
      useFlowControl.setState({ filter: { id: crypto.randomUUID(), scope, tabId, leafId }, replay: undefined });
      return { scope, tabId, leafId };
    },
    "agent-flow.replay": ({ op, at }) => {
      if ((op === "seek") !== (at !== undefined)) fail("Specify a timestamp only when seeking");
      useFlowControl.setState({ replay: { id: crypto.randomUUID(), op, at } });
      return { op, at };
    },
    "chat.attachFile": ({ path }) => host.attachFile(path),
    "chat.responses": async () => ({ responses: (await chatResponses()).slice(-100)
      .map(({ id, text }) => ({ id, characters: text.length })) }),
    "chat.readResponse": async ({ messageId, voiceId }) => {
      const responses = await chatResponses();
      const response = messageId ? responses.find(({ id }) => id === messageId) : responses[responses.length - 1];
      if (!response) fail("No matching completed response in the active Terax AI chat");
      const docId = await playResponseAudio(response.text, voiceId);
      return { docId, messageId: response.id };
    },
    "space.create": async ({ name, root }) => {
      const space = useSpaces.getState().activeId;
      const canonical = root ? await safePath(root) : undefined;
      if (space !== useSpaces.getState().activeId) fail("The active space changed");
      return { spaceId: host.createSpace(name.trim(), canonical) };
    },
    "space.rename": ({ spaceId, name }) => {
      const spaces = useSpaces.getState();
      if (!spaces.spaces.some((space) => space.id === spaceId)) fail("Space not found");
      spaces.rename(spaceId, name.trim());
      return { spaceId, name: name.trim() };
    },
    "space.remove": ({ spaceId }) => {
      const { spaces } = useSpaces.getState();
      if (!spaces.some((space) => space.id === spaceId)) fail("Space not found");
      if (spaces.length <= 1) fail("Keep at least one space");
      if (host.tabs().some((tab) => tab.spaceId === spaceId && tab.kind === "terminal" && tab.private)) {
        fail("This space contains a private terminal");
      }
      host.deleteSpace(spaceId);
      return { spaceId, removed: true };
    },
    "git.status": async ({ repoRoot, offset = 0 }) => {
      const root = await gitRepo(repoRoot);
      const { status } = await native.gitPanelSnapshot(root);
      if (!status) fail("Git status is unavailable");
      const visible = status.changedFiles.filter(({ path, originalPath }) =>
        checkReadable(joinGitPath(root, path)).ok &&
        (!originalPath || checkReadable(joinGitPath(root, originalPath)).ok));
      const page = visible.slice(offset, offset + 50);
      return {
        repoRoot: root, branch: status.branch, ahead: status.ahead, behind: status.behind,
        files: page, nextOffset: offset + page.length < visible.length ? offset + page.length : null,
      };
    },
    "git.stage": async ({ repoRoot, path }) => {
      const space = useSpaces.getState().activeId;
      const root = await gitRepo(repoRoot);
      await validateGitPath(root, path);
      if (space !== useSpaces.getState().activeId) fail("The active space changed");
      await native.gitStage(root, [path]);
      gitChanged(root);
      return { repoRoot: root, path, staged: true };
    },
    "git.unstage": async ({ repoRoot, path }) => {
      const space = useSpaces.getState().activeId;
      const root = await gitRepo(repoRoot);
      await validateGitPath(root, path);
      if (space !== useSpaces.getState().activeId) fail("The active space changed");
      await native.gitUnstage(root, [path]);
      gitChanged(root);
      return { repoRoot: root, path, staged: false };
    },
    "git.commit": async ({ repoRoot, message }) => {
      const root = await gitRepo(repoRoot);
      const result = await native.gitCommit(root, message.trim());
      gitChanged(root);
      return result;
    },
    "git.push": async ({ repoRoot }) => {
      const root = await gitRepo(repoRoot);
      const result = await native.gitPush(root);
      gitChanged(root);
      return result;
    },
  };
}
