import { useAgentStore } from "@/modules/agents";
import {
  CLI_PROVIDERS,
  MODELS,
  PROVIDERS,
  providerNeedsKey,
  resolveModel,
} from "@/modules/ai/config";
import { cliAcceptsImages } from "@/modules/ai/lib/attachments";
import { parseGraphSource } from "@/modules/graphx/lib/document";
import { loadMessages } from "@/modules/ai/lib/sessions";
import { useAgentsStore } from "@/modules/ai/store/agentsStore";
import { chats, stop, useChatStore } from "@/modules/ai/store/chatStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { useSpaces } from "@/modules/spaces";
import type { Tab } from "@/modules/tabs";
import { invoke } from "@tauri-apps/api/core";
import type { UIMessage } from "ai";
import {
  createChatCommands,
  offeredModels,
  type SdkChatStatus,
} from "./chatCommands";
import type { RemoteHandlers } from "./commandKit";
import type { RemoteReaderSummary } from "./protocol";
import {
  createReaderCommands,
  type ReaderView,
  summaryOf,
} from "./readerCommands";
import { projectRemoteTabs } from "./tabsCommands";
import { createViewCommands, type ViewScene } from "./viewCommands";
import { createVoiceCommands } from "./voiceCommands";

export type CompanionContext = {
  getTabs: () => readonly Tab[];
  activeTabId: () => number | null;
  isMounted: (leafId: number) => boolean;
};

const SWITCH_WAIT_MS = 5000;
const POLL_MS = 50;
const SETTLE_MS = 60;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const readUpload = (uploadId: string) =>
  invoke<ArrayBuffer>("remote_upload_read", { uploadId });

function modelOf(modelId: string) {
  try {
    return resolveModel(
      modelId,
      usePreferencesStore.getState().customEndpoints,
    );
  } catch {
    return null;
  }
}

function hasPendingApproval(
  messages: readonly UIMessage[],
  approvalId: string,
) {
  return messages.some((message) =>
    message.parts.some((part) => {
      const p = part as { state?: unknown; approval?: { id?: unknown } };
      return p.state === "approval-requested" && p.approval?.id === approvalId;
    }),
  );
}

/** The desktop chat as the companion drives it; also behind the chat.* registry commands. */
export function chatHandlers(): RemoteHandlers {
  return createChatCommands({
    snapshot: () => {
      const s = useChatStore.getState();
      return {
        sessions: s.sessions,
        activeSessionId: s.activeSessionId,
        selectedModelId: s.selectedModelId,
        status: s.agentMeta.status,
        error: s.agentMeta.error,
      };
    },
    liveMessages: (id) => chats.get(id)?.messages ?? null,
    liveStatus: (id) =>
      (chats.get(id)?.status as SdkChatStatus | undefined) ?? null,
    loadMessages,
    agents: () =>
      useAgentsStore
        .getState()
        .all()
        .map(({ id, name, description }) => ({ id, name, description })),
    activeAgentId: () => useAgentsStore.getState().activeId,
    models: () => {
      const { apiKeys, selectedModelId } = useChatStore.getState();
      const selected = modelOf(selectedModelId);
      const starred = usePreferencesStore
        .getState()
        .favoriteModelIds.flatMap((id) => modelOf(id) ?? []);
      return offeredModels(
        [...starred, ...MODELS],
        PROVIDERS,
        (provider) => !providerNeedsKey(provider) || !!apiKeys[provider],
        selected
          ? {
              id: selectedModelId,
              label: selected.label,
              provider: selected.provider,
            }
          : null,
      );
    },
    switchSession: async (id) => {
      useChatStore.getState().switchSession(id);
      const deadline = Date.now() + SWITCH_WAIT_MS;
      while (useChatStore.getState().activeSessionId !== id) {
        if (Date.now() > deadline)
          throw new Error("The desktop did not open that chat");
        await sleep(POLL_MS);
      }
    },
    newSession: () => useChatStore.getState().newSession(),
    renameSession: (id, title) =>
      useChatStore.getState().renameSession(id, title),
    deleteSession: (id) => useChatStore.getState().deleteSession(id),
    send: async (sessionId, parts) => {
      const store = useChatStore.getState();
      store.patchAgentMeta({ hitStepCap: false, compactionNotice: null });
      if (!store.mini.open && !store.panelOpen) store.openMini();
      const { getOrCreateChat } = await import(
        "@/modules/ai/store/chatRuntime"
      );
      const chat = getOrCreateChat(sessionId);
      void chat.sendMessage({ role: "user", parts } as Parameters<
        typeof chat.sendMessage
      >[0]);
    },
    stop,
    respondToApproval: (approvalId, approved) => {
      const state = useChatStore.getState();
      const id = state.activeSessionId;
      const messages = id ? (chats.get(id)?.messages ?? []) : [];
      if (!state.approvalResponder || !hasPendingApproval(messages, approvalId))
        return false;
      state.respondToApproval(approvalId, approved);
      return true;
    },
    setAgent: (agentId) => useAgentsStore.getState().setActiveId(agentId),
    settle: () => sleep(SETTLE_MS),
    setModel: (modelId) => useChatStore.getState().setSelectedModelId(modelId),
    canSendImages: (modelId) => {
      const provider = modelOf(modelId)?.provider;
      const cli = provider ? CLI_PROVIDERS[provider] : undefined;
      return !cli || cliAcceptsImages(cli);
    },
    readUpload,
  });
}

function voiceHandlers(): RemoteHandlers {
  return createVoiceCommands({
    readUpload,
    transcribe: async (audio, language) => {
      const [client, commands, postprocess, settings, segmenter] =
        await Promise.all([
          import("@/modules/stt/lib/client"),
          import("@/modules/stt/lib/commands"),
          import("@/modules/stt/lib/postprocess"),
          import("@/modules/stt/lib/settings"),
          import("@/modules/stt/lib/segmenter"),
        ]);
      const prefs = usePreferencesStore.getState();
      client.cancelTranscriberIdleStop();
      // Starts the engine when it is installed but stopped; says so otherwise.
      const endpoint = await client.resolveTranscriber(
        prefs.sttLocalModel,
        prefs.sttDevice,
      );
      let pcm: Float32Array;
      try {
        pcm = await commands.decodeTo16k(audio);
      } catch {
        throw new Error("The recording could not be decoded as audio");
      }
      const seconds = pcm.length / segmenter.STT_SAMPLE_RATE;
      if (seconds > settings.MAX_TRANSCRIBE_FILE_SECONDS)
        throw new Error(
          `Recordings are limited to ${settings.MAX_TRANSCRIBE_FILE_SECONDS} seconds`,
        );
      const spoken =
        language && settings.isSttLanguage(language)
          ? language
          : prefs.sttLanguage;
      const result = await client
        .transcribePcm(endpoint, pcm, {
          model: prefs.sttLocalModel,
          language: spoken,
          ...postprocess.modeQuery(prefs.sttMode),
          context: postprocess.dictionaryContext(prefs.sttDictionary),
        })
        .finally(() =>
          client.scheduleTranscriberIdleStop(
            prefs.sttLocalModel,
            prefs.ttsIdleStopMinutes,
          ),
        );
      return {
        text: postprocess.finishDictation(
          [result.text],
          prefs.sttMode,
          prefs.sttDictionary,
        ),
        audioMs: result.audioMs,
      };
    },
    speaker: async (voiceId) => {
      const [
        { resolveActiveVoice },
        speaker,
        { synthesize },
        { isProfileSpeakable },
      ] = await Promise.all([
        import("@/modules/tts/lib/activeVoice"),
        import("@/modules/tts/lib/useSpeaker"),
        import("@/modules/tts/lib/client"),
        import("@/modules/tts/lib/voices"),
      ]);
      const voice = await resolveActiveVoice({ voiceId: voiceId ?? null });
      if (!voice)
        throw new Error(
          "No voice is configured on the desktop. Add one in Settings, Voice.",
        );
      if (!isProfileSpeakable(voice))
        throw new Error(
          `The voice "${voice.name}" is not ready on the desktop.`,
        );
      speaker.clearIdleTimer();
      const endpoint = await speaker.resolveEndpoint(voice);
      const samplePath = await speaker.resolveSamplePath(voice);
      return async (text) => {
        const blob = await synthesize(endpoint, {
          model: voice.model,
          text,
          language: voice.language,
          voice: voice.voice,
          samplePath,
          params: voice.params,
        });
        return new Uint8Array(await blob.arrayBuffer());
      };
    },
    split: async (text) => {
      const { splitForSpeech } = await import("@/modules/tts/lib/chunk");
      return splitForSpeech(text).chunks;
    },
    putMedia: (wav) => invoke<string>("remote_media_put", wav),
    idle: () => {
      void import("@/modules/tts/lib/useSpeaker").then((speaker) =>
        speaker.armIdleTimer(),
      );
    },
    now: () => Date.now(),
  });
}

/** Library summaries, parsed once per version of each document. */
const summaries = new Map<string, RemoteReaderSummary>();

function readerHandlers(): RemoteHandlers {
  const player = () => import("@/modules/reader/lib/player");
  const viewOf = async (docId: string): Promise<ReaderView> => {
    const [{ loadStored }, { useReaderStore }] = await Promise.all([
      player(),
      import("@/modules/reader/store/readerStore"),
    ]);
    const entry = await loadStored(docId);
    const { playback } = useReaderStore.getState();
    return {
      id: entry.id,
      doc: entry.doc,
      title: entry.state.title,
      speed: entry.state.speed,
      lastWordIndex:
        playback.docId === docId
          ? playback.wordIndex
          : entry.state.lastWordIndex,
      cutPoints: entry.state.cutPoints,
      cached: entry.cached,
      voiceKey: entry.voiceKey,
    };
  };
  return createReaderCommands({
    list: async (limit) => {
      const [
        { readerNative },
        { parseDocument },
        { parseManifest, userBreaks },
        store,
      ] = await Promise.all([
        import("@/modules/reader/lib/native"),
        import("@/modules/reader/lib/document"),
        import("@/modules/reader/lib/manifest"),
        import("@/modules/reader/store/readerStore"),
      ]);
      const entries = (await readerNative.list()).slice(0, limit);
      const out: RemoteReaderSummary[] = [];
      const keep = new Set<string>();
      for (const item of entries) {
        const title = item.title ?? "Untitled";
        const open = store.useReaderStore.getState().docs[item.id];
        if (open) {
          out.push(
            summaryOf(
              item.id,
              title,
              item.updatedAtMs,
              open.doc,
              open.state.lastWordIndex,
            ),
          );
          continue;
        }
        const key = `${item.id}:${item.updatedAtMs}`;
        keep.add(key);
        let summary = summaries.get(key);
        if (!summary) {
          try {
            const stored = await readerNative.load(item.id);
            const probe = parseDocument(stored.source);
            const state = parseManifest(
              stored.manifest,
              probe.words.length,
              title,
              stored.sourcePath,
            );
            const doc = parseDocument(
              stored.source,
              userBreaks(state.cutPoints),
            );
            summary = summaryOf(
              item.id,
              title,
              item.updatedAtMs,
              doc,
              state.lastWordIndex,
            );
            summaries.set(key, summary);
          } catch {
            continue;
          }
        }
        out.push(summary);
      }
      for (const key of summaries.keys())
        if (!keep.has(key)) summaries.delete(key);
      return out;
    },
    open: async (text, title) => {
      const [{ openStored }, { titleFromText }] = await Promise.all([
        player(),
        import("@/modules/reader/lib/readerCommands"),
      ]);
      const entry = await openStored({
        text,
        title: title ?? titleFromText(text),
      });
      return entry.id;
    },
    load: viewOf,
    voiceKey: async (docId) => (await player()).readerVoiceKey(docId),
    prepare: async (docId, indexes) =>
      (await (await player()).prepareReaderSegments(docId, indexes)).ready,
    moveCursor: async (docId, wordIndex) =>
      (await player()).moveCursorTo(docId, wordIndex),
    addBookmark: async (docId, wordIndex, label) => {
      (await player()).toggleReaderCut(
        docId,
        "bookmark",
        wordIndex,
        label ? { label } : {},
      );
    },
    save: async (docId) => (await player()).saveNow(docId),
    remove: async (docId) => {
      await (await player()).deleteReaderDocs([docId]);
      for (const key of summaries.keys())
        if (key.startsWith(`${docId}:`)) summaries.delete(key);
    },
  });
}

let mermaidRenders = 0;

/** Drawings and diagrams; Excalidraw and Mermaid load on a phone's first ask. */
function viewHandlers(context: CompanionContext): RemoteHandlers {
  return createViewCommands({
    getTabs: context.getTabs,
    graphSpec: (source) => JSON.stringify(parseGraphSource(source)),
    readSketch: async (sketchId) => {
      const { readSketchScene } = await import(
        "@/modules/sketch/lib/sketchAccess"
      );
      return (await readSketchScene(sketchId)).scene as ViewScene;
    },
    renderSketch: async (scene, { format, maxSize, dark }) => {
      const { exportScene, EXPORT_DEFAULT_SCALE } = await import(
        "@/modules/sketch/lib/excalidrawShell"
      );
      const rendered = await exportScene(
        scene as Parameters<typeof exportScene>[0],
        {
          format,
          dark,
          ...(format === "png" ? { scale: EXPORT_DEFAULT_SCALE, maxSize } : {}),
        },
      );
      return {
        bytes: rendered.bytes,
        width: rendered.width,
        height: rendered.height,
        scale: rendered.scale,
      };
    },
    renderMermaid: async (source, dark) => {
      const [{ renderMermaidSource }, { validateMermaidSource }, mermaid] =
        await Promise.all([
          import("@/modules/mermaid/lib/render"),
          import("@/modules/mermaid/lib/source"),
          import("mermaid"),
        ]);
      const validation = validateMermaidSource(source);
      if (!validation.ok) throw new Error(validation.message);
      mermaidRenders += 1;
      const renderId = `terax-remote-mermaid-${mermaidRenders}`;
      try {
        return await renderMermaidSource(
          mermaid.default,
          validation.source,
          renderId,
          dark ? "dark" : "light",
        );
      } finally {
        // Mermaid leaves the container it measured in behind on both paths.
        document.getElementById(`d${renderId}`)?.remove();
      }
    },
  });
}

/**
 * Handlers for the companion's domains: tabs, drawings and diagrams, the
 * Terax AI chat, voice and the Reader. Speech, dictation, Reader, Excalidraw
 * and Mermaid code load on a phone's first ask.
 */
export function createCompanionHandlers(
  context: CompanionContext,
): RemoteHandlers {
  return {
    "remote.tabs": () =>
      projectRemoteTabs({
        tabs: context.getTabs(),
        activeTabId: context.activeTabId(),
        spaces: useSpaces.getState().spaces,
        activeSpaceId: useSpaces.getState().activeId,
        sessions: useAgentStore.getState().sessions,
        digests: useAgentStore.getState().digests,
        isMounted: context.isMounted,
      }),
    ...viewHandlers(context),
    ...chatHandlers(),
    ...voiceHandlers(),
    ...readerHandlers(),
  };
}
