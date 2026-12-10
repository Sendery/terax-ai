import { clampScrollback, TERMINAL_SCROLLBACK_DEFAULT } from "@/modules/settings/terminalScrollback";
import { isOpenLayout, type OpenLayout } from "@/modules/tabs/lib/openBeside";
import {
  isTerminalLinkLayout,
  type TerminalLinkLayout,
} from "@/modules/terminal/lib/linkRouting";
export {
  TERMINAL_SCROLLBACK_DEFAULT, TERMINAL_SCROLLBACK_MIN,
  TERMINAL_SCROLLBACK_MAX, TERMINAL_SCROLLBACK_PRESETS,
} from "@/modules/settings/terminalScrollback";
import {
  DEFAULT_AUTOCOMPLETE_MODEL,
  DEFAULT_MODEL_ID,
  DEFAULT_STT_PROVIDER,
  isKnownModelId,
  LMSTUDIO_DEFAULT_BASE_URL,
  MLX_DEFAULT_BASE_URL,
  OLLAMA_DEFAULT_BASE_URL,
  migrateLegacyCompatEndpoint,
  migrateModelId,
  migrateModelIds,
  OPENAI_COMPATIBLE_DEFAULT_BASE_URL,
  WHISPERCPP_DEFAULT_BASE_URL,
  isSttProvider,
  type AutocompleteProviderId,
  type CustomEndpoint,
  type ModelId,
  type SttProvider,
} from "@/modules/ai/config";
import { isPiModelPattern } from "@/modules/ai/cli/pi";
import type { CliPermissionMode } from "@/modules/ai/cli/types";
import {
  DEFAULT_ENABLED_LANGUAGES,
  isTtsDevice,
  isTtsEngineId,
  isTtsLanguage,
  TTS_LANGUAGES,
  type TtsDevice,
  type TtsEngineId,
  type TtsLanguage,
} from "@/modules/tts/lib/engines";
import {
  coerceSttDevice,
  coerceSttDictionary,
  coerceSttLanguage,
  coerceSttLocalModel,
  coerceSttMode,
  DEFAULT_STT_LOCAL_MODEL,
  DEFAULT_STT_MODE,
  type SttDictionaryEntry,
  type SttLanguage,
  type SttLocalModel,
  type SttMode,
} from "@/modules/stt/lib/settings";
import {
  type KeyBinding,
  migrateShortcutOverrides,
  type ShortcutId,
} from "@/modules/shortcuts/shortcuts";
import {
  sanitizeHiddenFilesMap,
  type HiddenFilesMap,
} from "@/modules/source-control/lib/hiddenFiles";
import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { LazyStore } from "@tauri-apps/plugin-store";

export type ThemePref = "system" | "light" | "dark";

export const DEFAULT_THEME_ID = "terax-default";

export type BackgroundKind = "none" | "image";

export const EDITOR_THEMES = [
  "kanagawa",
  "kanagawa-lotus",
  "kanagawa-dragon",
  "tokyo-night",
  "catppuccin-mocha",
  "catppuccin-latte",
  "rose-pine",
  "rose-pine-dawn",
  "everforest",
  "everforest-light",
  "dracula",
  "solarized-dark",
  "solarized-light",
  "nord",
  "gruvbox-dark",
  "atomone",
  "aura",
  "copilot",
  "github-dark",
  "github-light",
  "xcode-dark",
  "xcode-light",
] as const;

export type EditorThemeId = (typeof EDITOR_THEMES)[number];

/** "auto" follows the active app theme's editorTheme pairing (resolved live). */
export const EDITOR_THEME_AUTO = "auto" as const;
export type EditorThemePref = typeof EDITOR_THEME_AUTO | EditorThemeId;

export function isEditorThemeId(v: unknown): v is EditorThemeId {
  return typeof v === "string" && (EDITOR_THEMES as readonly string[]).includes(v);
}

export const EDITOR_THEME_MODE: Record<EditorThemeId, "light" | "dark"> = {
  kanagawa: "dark",
  "kanagawa-lotus": "light",
  "kanagawa-dragon": "dark",
  "tokyo-night": "dark",
  "catppuccin-mocha": "dark",
  "catppuccin-latte": "light",
  "rose-pine": "dark",
  "rose-pine-dawn": "light",
  everforest: "dark",
  "everforest-light": "light",
  dracula: "dark",
  "solarized-dark": "dark",
  "solarized-light": "light",
  nord: "dark",
  "gruvbox-dark": "dark",
  atomone: "dark",
  aura: "dark",
  copilot: "dark",
  "github-dark": "dark",
  "github-light": "light",
  "xcode-dark": "dark",
  "xcode-light": "light",
};

export const EDITOR_THEME_LABELS: Record<EditorThemeId, string> = {
  kanagawa: "Kanagawa Wave",
  "kanagawa-lotus": "Kanagawa Lotus",
  "kanagawa-dragon": "Kanagawa Dragon",
  "tokyo-night": "Tokyo Night",
  "catppuccin-mocha": "Catppuccin Mocha",
  "catppuccin-latte": "Catppuccin Latte",
  "rose-pine": "Rosé Pine",
  "rose-pine-dawn": "Rosé Pine Dawn",
  everforest: "Everforest Dark",
  "everforest-light": "Everforest Light",
  dracula: "Dracula",
  "solarized-dark": "Solarized Dark",
  "solarized-light": "Solarized Light",
  nord: "Nord",
  "gruvbox-dark": "Gruvbox Dark",
  atomone: "Atom One",
  aura: "Aura",
  copilot: "Copilot",
  "github-dark": "GitHub Dark",
  "github-light": "GitHub Light",
  "xcode-dark": "Xcode Dark",
  "xcode-light": "Xcode Light",
};

export type Preferences = {
  theme: ThemePref;
  themeId: string;
  backgroundKind: BackgroundKind;
  backgroundImageId: string | null;
  backgroundOpacity: number;
  backgroundBlur: number;
  defaultModelId: ModelId;
  editorTheme: EditorThemePref;
  customInstructions: string;
  autostart: boolean;
  restoreWindowState: boolean;
  updateChannel: UpdateChannel;
  autocompleteEnabled: boolean;
  autocompleteProvider: AutocompleteProviderId;
  autocompleteModelId: string;
  lmstudioBaseURL: string;
  lmstudioModelId: string;
  mlxBaseURL: string;
  mlxModelId: string;
  ollamaBaseURL: string;
  ollamaModelId: string;
  /** Pi `--model` pattern (`provider/id`); empty uses Pi's own default. */
  piModel: string;
  openaiCompatibleBaseURL: string;
  openaiCompatibleModelId: string;
  openaiCompatibleContextLimit: number;
  customEndpoints: CustomEndpoint[];
  openrouterModelId: string;
  /** Permission posture for wrapped CLI agents (claude/codex/cursor/opencode). */
  cliAgentPermission: CliPermissionMode;
  sttProvider: SttProvider;
  groqSttModel: string;
  whispercppBaseURL: string;
  /** Model the local dictation engine transcribes with. */
  sttLocalModel: SttLocalModel;
  /** Language dictation expects; `auto` detects it per segment. */
  sttLanguage: SttLanguage;
  /** How dictated text is tidied before it is inserted. */
  sttMode: SttMode;
  /** Terms the local engine is biased towards, with optional corrections. */
  sttDictionary: SttDictionaryEntry[];
  /** Transcribe while recording, cutting at pauses, so only the last
   *  segment is left when the key is released. */
  sttLiveSegments: boolean;
  /** Compute device the local dictation engine starts with. */
  sttDevice: TtsDevice;
  /** Run each dictation segment through the voice isolator before it is
   *  transcribed. */
  cleanDictationAudio: boolean;
  /** Run each synthesized chunk through the voice isolator before it plays,
   *  for Speak and the Reader. */
  cleanReadingAudio: boolean;
  /** Clean an imported voice sample before it is stored for cloning. */
  cleanVoiceSamples: boolean;
  /** Compute device the voice isolator starts with. */
  isolatorDevice: TtsDevice;
  /** Language "read aloud" speaks in when the caller names none. */
  ttsDefaultLanguage: TtsLanguage;
  /** Compute device each speech engine is started with; an engine absent
   *  from the map runs on `auto`, which follows the machine's plan. */
  ttsDevices: Partial<Record<TtsEngineId, TtsDevice>>;
  /** Languages offered for reading, in Settings order. Always contains
   *  `ttsDefaultLanguage`. */
  ttsLanguages: TtsLanguage[];
  /** Minutes of silence before running speech engines are stopped. 0 keeps
   *  them resident. */
  ttsIdleStopMinutes: number;
  prepareChatAudio: boolean;
  favoriteModelIds: string[];
  recentModelIds: string[];
  vimMode: boolean;
  editorWordWrap: boolean;
  showHidden: boolean;
  explorerGitDecorations: boolean;
  /** Paths muted in the Source Control panel, keyed by repo root.
   *  A view filter only: nothing is written to .gitignore. */
  sourceControlHiddenFiles: HiddenFilesMap;
  terminalWebglEnabled: boolean;
  terminalCursorBlink: boolean;
  terminalFontFamily: string;
  terminalFontWeight: string;
  terminalLetterSpacing: number;
  terminalFontSize: number;
  terminalScrollback: number;
  lastWslDistro: string | null;
  zoomLevel: number;
  agentNotifications: boolean;
  /** What to do with the agent sessions that were live at the last shutdown. */
  restoreAgentSessions: AgentSessionRestorePolicy;
  /** Where videos, audio and diagrams an agent opens appear when it does not say. */
  openViewLayout: OpenLayout;
  /** Where a link or path clicked in a terminal opens when Terax can show it. */
  terminalLinkLayout: TerminalLinkLayout;
  shortcuts: Record<ShortcutId, KeyBinding[]>;
  editorAutoSave: boolean;
  editorAutoSaveDelay: number;
  lspActivation: Record<string, LspActivation>;
  lspCustomServers: LspCustomServer[];
};

export type LspActivation = "enabled" | "dismissed";

export type LspCustomServer = {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** languageResolver id -> LSP languageId */
  languages: Record<string, string>;
  rootMarkers: string[];
};

const STORE_PATH = "terax-settings.json";
const KEY_THEME = "theme";
const KEY_LSP_ACTIVATION = "lspActivation";
const KEY_LSP_CUSTOM_SERVERS = "lspCustomServers";
const KEY_THEME_ID = "themeId";
const KEY_BG_KIND = "backgroundKind";
const KEY_BG_IMAGE_ID = "backgroundImageId";
const KEY_BG_OPACITY = "backgroundOpacity";
const KEY_BG_BLUR = "backgroundBlur";
const KEY_DEFAULT_MODEL = "defaultModelId";
const KEY_EDITOR_THEME = "editorTheme";
const KEY_CUSTOM_INSTRUCTIONS = "customInstructions";
const KEY_AUTOSTART = "autostart";
const KEY_RESTORE_WINDOW = "restoreWindowState";
const KEY_UPDATE_CHANNEL = "updateChannel";

export const UPDATE_CHANNELS = ["stable", "dev"] as const;
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export function isUpdateChannel(value: unknown): value is UpdateChannel {
  return value === "stable" || value === "dev";
}
const KEY_AUTOCOMPLETE_ENABLED = "autocompleteEnabled";
const KEY_AUTOCOMPLETE_PROVIDER = "autocompleteProvider";
const KEY_AUTOCOMPLETE_MODEL = "autocompleteModelId";
const KEY_LMSTUDIO_BASE_URL = "lmstudioBaseURL";
const KEY_LMSTUDIO_MODEL_ID = "lmstudioModelId";
const KEY_MLX_BASE_URL = "mlxBaseURL";
const KEY_MLX_MODEL_ID = "mlxModelId";
const KEY_OLLAMA_BASE_URL = "ollamaBaseURL";
const KEY_OLLAMA_MODEL_ID = "ollamaModelId";
const KEY_PI_MODEL = "piModel";
const KEY_OPENAI_COMPAT_BASE_URL = "openaiCompatibleBaseURL";
const KEY_OPENAI_COMPAT_MODEL_ID = "openaiCompatibleModelId";
const KEY_OPENAI_COMPAT_CONTEXT_LIMIT = "openaiCompatibleContextLimit";
const KEY_CUSTOM_ENDPOINTS = "customEndpoints";
const KEY_OPENROUTER_MODEL_ID = "openrouterModelId";
const KEY_CLI_AGENT_PERMISSION = "cliAgentPermission";
const KEY_STT_PROVIDER = "sttProvider";
const KEY_GROQ_STT_MODEL = "groqSttModel";
const KEY_WHISPERCPP_BASE_URL = "whispercppBaseURL";
const KEY_STT_LOCAL_MODEL = "sttLocalModel";
const KEY_STT_LANGUAGE = "sttLanguage";
const KEY_STT_MODE = "sttMode";
const KEY_STT_DICTIONARY = "sttDictionary";
const KEY_STT_LIVE_SEGMENTS = "sttLiveSegments";
const KEY_STT_DEVICE = "sttDevice";
const KEY_CLEAN_DICTATION_AUDIO = "cleanDictationAudio";
const KEY_CLEAN_READING_AUDIO = "cleanReadingAudio";
const KEY_CLEAN_VOICE_SAMPLES = "cleanVoiceSamples";
const KEY_ISOLATOR_DEVICE = "isolatorDevice";
const KEY_TTS_DEFAULT_LANGUAGE = "ttsDefaultLanguage";
/** Pre-dev.26 single device for every engine; read once to seed ttsDevices. */
const LEGACY_KEY_TTS_DEVICE = "ttsDevice";
const KEY_TTS_DEVICES = "ttsDevices";
const KEY_TTS_LANGUAGES = "ttsLanguages";
const KEY_TTS_IDLE_STOP_MINUTES = "ttsIdleStopMinutes";
const KEY_PREPARE_CHAT_AUDIO = "prepareChatAudio";

export const TTS_IDLE_STOP_MIN = 0;
export const TTS_IDLE_STOP_MAX = 240;
export const TTS_IDLE_STOP_DEFAULT = 10;

/**
 * Per-engine devices from storage. Before dev.26 one device applied to every
 * engine, so a stored legacy value other than `auto` seeds every engine.
 */
export function coerceTtsDevices(
  value: unknown,
  legacy?: unknown,
): Partial<Record<TtsEngineId, TtsDevice>> {
  const out: Partial<Record<TtsEngineId, TtsDevice>> = {};
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [engine, device] of Object.entries(value)) {
      if (isTtsEngineId(engine) && isTtsDevice(device) && device !== "auto") {
        out[engine] = device;
      }
    }
    return out;
  }
  if (isTtsDevice(legacy) && legacy !== "auto") {
    for (const engine of [
      "kokoro",
      "chatterbox",
      "pocket",
      "omnivoice",
      "zonos3",
    ] as const) {
      out[engine] = legacy;
    }
  }
  return out;
}

/** Enabled languages: valid, unique, in catalogue order, never empty, and
 *  always including the default language. */
export function coerceTtsLanguages(
  value: unknown,
  defaultLanguage: TtsLanguage,
): TtsLanguage[] {
  const wanted = new Set<TtsLanguage>(
    Array.isArray(value) ? value.filter(isTtsLanguage) : DEFAULT_ENABLED_LANGUAGES,
  );
  wanted.add(defaultLanguage);
  return TTS_LANGUAGES.filter((language) => wanted.has(language));
}

export function coerceTtsIdleStopMinutes(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TTS_IDLE_STOP_DEFAULT;
  }
  return Math.min(
    TTS_IDLE_STOP_MAX,
    Math.max(TTS_IDLE_STOP_MIN, Math.round(value)),
  );
}
const KEY_FAVORITE_MODELS = "favoriteModelIds";
const KEY_RECENT_MODELS = "recentModelIds";
const KEY_VIM_MODE = "vimMode";
const KEY_EDITOR_WORD_WRAP = "editorWordWrap";
const KEY_SHOW_HIDDEN = "showHidden";
const LEGACY_KEY_SHOW_HIDDEN_DIRS = "showHiddenDirectories";
const KEY_EXPLORER_GIT_DECORATIONS = "explorerGitDecorations";
const KEY_SC_HIDDEN_FILES = "sourceControlHiddenFiles";
const KEY_TERMINAL_WEBGL_ENABLED = "terminalWebglEnabled";
const KEY_TERMINAL_CURSOR_BLINK = "terminalCursorBlink";
const KEY_TERMINAL_FONT_FAMILY = "terminalFontFamily";
const KEY_TERMINAL_FONT_WEIGHT = "terminalFontWeight";
const KEY_TERMINAL_LETTER_SPACING = "terminalLetterSpacing";
const KEY_TERMINAL_FONT_SIZE = "terminalFontSize";
const KEY_TERMINAL_SCROLLBACK = "terminalScrollback";
const KEY_LAST_WSL_DISTRO = "lastWslDistro";
const KEY_ZOOM_LEVEL = "zoomLevel";
const KEY_AGENT_NOTIFICATIONS = "agentNotifications";
const KEY_RESTORE_AGENT_SESSIONS = "restoreAgentSessions";

export const AGENT_SESSION_RESTORE_POLICIES = [
  "ask",
  "always",
  "never",
] as const;
export type AgentSessionRestorePolicy =
  (typeof AGENT_SESSION_RESTORE_POLICIES)[number];
export function isAgentSessionRestorePolicy(
  value: unknown,
): value is AgentSessionRestorePolicy {
  return (
    typeof value === "string" &&
    (AGENT_SESSION_RESTORE_POLICIES as readonly string[]).includes(value)
  );
}

function coerceRestorePolicy(value: unknown): AgentSessionRestorePolicy {
  return isAgentSessionRestorePolicy(value)
    ? value
    : DEFAULT_PREFERENCES.restoreAgentSessions;
}
const KEY_SHORTCUTS = "shortcuts";
const KEY_OPEN_VIEW_LAYOUT = "openViewLayout";
const KEY_TERMINAL_LINK_LAYOUT = "terminalLinkLayout";
const KEY_EDITOR_AUTO_SAVE = "editorAutoSave";
const KEY_EDITOR_AUTO_SAVE_DELAY = "editorAutoSaveDelay";

export const TERMINAL_FONT_SIZE_DEFAULT = 14;
export const TERMINAL_FONT_SIZE_MIN = 8;
export const TERMINAL_FONT_SIZE_MAX = 32;

/** Every size the setting accepts, so a size reached by the text-size keys shows. */
export const TERMINAL_FONT_SIZES: readonly number[] = Array.from(
  { length: TERMINAL_FONT_SIZE_MAX - TERMINAL_FONT_SIZE_MIN + 1 },
  (_, i) => TERMINAL_FONT_SIZE_MIN + i,
);

export const DEFAULT_PREFERENCES: Preferences = {
  lspActivation: {},
  lspCustomServers: [],
  theme: "system",
  themeId: DEFAULT_THEME_ID,
  backgroundKind: "none",
  backgroundImageId: null,
  backgroundOpacity: 0.5,
  backgroundBlur: 0,
  defaultModelId: DEFAULT_MODEL_ID,
  editorTheme: EDITOR_THEME_AUTO,
  customInstructions: "",
  autostart: false,
  restoreWindowState: true,
  updateChannel: "stable",
  autocompleteEnabled: false,
  autocompleteProvider: "cerebras",
  autocompleteModelId: DEFAULT_AUTOCOMPLETE_MODEL.cerebras ?? "",
  lmstudioBaseURL: LMSTUDIO_DEFAULT_BASE_URL,
  lmstudioModelId: "",
  mlxBaseURL: MLX_DEFAULT_BASE_URL,
  mlxModelId: "",
  ollamaBaseURL: OLLAMA_DEFAULT_BASE_URL,
  ollamaModelId: "",
  piModel: "",
  openaiCompatibleBaseURL: OPENAI_COMPATIBLE_DEFAULT_BASE_URL,
  openaiCompatibleModelId: "",
  openaiCompatibleContextLimit: 128_000,
  customEndpoints: [],
  openrouterModelId: "",
  cliAgentPermission: "acceptEdits",
  sttProvider: DEFAULT_STT_PROVIDER,
  groqSttModel: "whisper-large-v3-turbo",
  whispercppBaseURL: WHISPERCPP_DEFAULT_BASE_URL,
  sttLocalModel: DEFAULT_STT_LOCAL_MODEL,
  sttLanguage: "auto",
  sttMode: DEFAULT_STT_MODE,
  sttDictionary: [],
  sttLiveSegments: true,
  sttDevice: "auto",
  cleanDictationAudio: false,
  cleanReadingAudio: false,
  cleanVoiceSamples: false,
  isolatorDevice: "auto",
  ttsDefaultLanguage: "es-ES",
  ttsDevices: {},
  ttsLanguages: [...DEFAULT_ENABLED_LANGUAGES],
  ttsIdleStopMinutes: TTS_IDLE_STOP_DEFAULT,
  prepareChatAudio: false,
  favoriteModelIds: [],
  recentModelIds: [],
  vimMode: false,
  editorWordWrap: false,
  showHidden: false,
  explorerGitDecorations: true,
  sourceControlHiddenFiles: {},
  terminalWebglEnabled: true,
  terminalCursorBlink: false,
  terminalFontFamily: "",
  terminalFontWeight: "normal",
  terminalLetterSpacing: 0,
  terminalFontSize: TERMINAL_FONT_SIZE_DEFAULT,
  terminalScrollback: TERMINAL_SCROLLBACK_DEFAULT,
  lastWslDistro: null,
  zoomLevel: 1.0,
  agentNotifications: true,
  restoreAgentSessions: "ask",
  openViewLayout: "beside",
  terminalLinkLayout: "beside",
  shortcuts: {} as Record<ShortcutId, KeyBinding[]>,
  editorAutoSave: false,
  editorAutoSaveDelay: 1000,
};

const store = new LazyStore(STORE_PATH, { defaults: {}, autoSave: 200 });

// LazyStore.onChange only fires within the writing process. The settings
// page lives in a separate webview, so writes there never reach the main
// window's subscribers. Mirror every setter through a Tauri event so any
// window can listen.
const PREFS_CHANGED_EVENT = "terax://prefs-changed";

async function writePref<T>(key: string, value: T): Promise<void> {
  await store.set(key, value);
  await store.save();
  await emit(PREFS_CHANGED_EVENT, { key, value });
}

export async function loadPreferences(): Promise<Preferences> {
  // Single IPC roundtrip — fetching keys individually fans out to one
  // `plugin:store|get` per setting and is the dominant boot cost.
  const entries = await store.entries();
  const map = new Map<string, unknown>(entries);
  const get = <T>(k: string): T | undefined => map.get(k) as T | undefined;
  return {
    lspActivation:
      get<Record<string, LspActivation>>(KEY_LSP_ACTIVATION) ??
      DEFAULT_PREFERENCES.lspActivation,
    lspCustomServers:
      get<LspCustomServer[]>(KEY_LSP_CUSTOM_SERVERS) ??
      DEFAULT_PREFERENCES.lspCustomServers,
    theme: get<ThemePref>(KEY_THEME) ?? DEFAULT_PREFERENCES.theme,
    themeId: get<string>(KEY_THEME_ID) ?? DEFAULT_PREFERENCES.themeId,
    backgroundKind:
      get<BackgroundKind>(KEY_BG_KIND) ?? DEFAULT_PREFERENCES.backgroundKind,
    backgroundImageId:
      get<string | null>(KEY_BG_IMAGE_ID) ??
      DEFAULT_PREFERENCES.backgroundImageId,
    backgroundOpacity: clampBgOpacity(
      get<number>(KEY_BG_OPACITY) ?? DEFAULT_PREFERENCES.backgroundOpacity,
    ),
    backgroundBlur: clampBlur(
      get<number>(KEY_BG_BLUR) ?? DEFAULT_PREFERENCES.backgroundBlur,
    ),
    defaultModelId: coerceDefaultModelId(get<unknown>(KEY_DEFAULT_MODEL)),
    editorTheme: ((): EditorThemePref => {
      const stored = get<string>(KEY_EDITOR_THEME);
      if (stored === EDITOR_THEME_AUTO || isEditorThemeId(stored)) return stored;
      return DEFAULT_PREFERENCES.editorTheme;
    })(),
    customInstructions:
      get<string>(KEY_CUSTOM_INSTRUCTIONS) ??
      DEFAULT_PREFERENCES.customInstructions,
    autostart: get<boolean>(KEY_AUTOSTART) ?? DEFAULT_PREFERENCES.autostart,
    restoreWindowState:
      get<boolean>(KEY_RESTORE_WINDOW) ??
      DEFAULT_PREFERENCES.restoreWindowState,
    updateChannel: (() => {
      const stored = get<unknown>(KEY_UPDATE_CHANNEL);
      return isUpdateChannel(stored)
        ? stored
        : DEFAULT_PREFERENCES.updateChannel;
    })(),
    autocompleteEnabled:
      get<boolean>(KEY_AUTOCOMPLETE_ENABLED) ??
      DEFAULT_PREFERENCES.autocompleteEnabled,
    autocompleteProvider:
      get<AutocompleteProviderId>(KEY_AUTOCOMPLETE_PROVIDER) ??
      DEFAULT_PREFERENCES.autocompleteProvider,
    autocompleteModelId: migrateModelId(
      get<string>(KEY_AUTOCOMPLETE_MODEL) ??
        DEFAULT_PREFERENCES.autocompleteModelId,
    ),
    lmstudioBaseURL:
      get<string>(KEY_LMSTUDIO_BASE_URL) ?? DEFAULT_PREFERENCES.lmstudioBaseURL,
    lmstudioModelId:
      get<string>(KEY_LMSTUDIO_MODEL_ID) ?? DEFAULT_PREFERENCES.lmstudioModelId,
    mlxBaseURL:
      get<string>(KEY_MLX_BASE_URL) ?? DEFAULT_PREFERENCES.mlxBaseURL,
    mlxModelId:
      get<string>(KEY_MLX_MODEL_ID) ?? DEFAULT_PREFERENCES.mlxModelId,
    ollamaBaseURL:
      get<string>(KEY_OLLAMA_BASE_URL) ?? DEFAULT_PREFERENCES.ollamaBaseURL,
    ollamaModelId:
      get<string>(KEY_OLLAMA_MODEL_ID) ?? DEFAULT_PREFERENCES.ollamaModelId,
    piModel: coercePiModel(get<unknown>(KEY_PI_MODEL)),
    openaiCompatibleBaseURL:
      get<string>(KEY_OPENAI_COMPAT_BASE_URL) ??
      DEFAULT_PREFERENCES.openaiCompatibleBaseURL,
    openaiCompatibleModelId:
      get<string>(KEY_OPENAI_COMPAT_MODEL_ID) ??
      DEFAULT_PREFERENCES.openaiCompatibleModelId,
    openaiCompatibleContextLimit:
      get<number>(KEY_OPENAI_COMPAT_CONTEXT_LIMIT) ??
      DEFAULT_PREFERENCES.openaiCompatibleContextLimit,
    customEndpoints: (() => {
      const stored = get<CustomEndpoint[]>(KEY_CUSTOM_ENDPOINTS);
      if (stored && stored.length > 0) return stored;
      return migrateLegacyCompatEndpoint(
        get<string>(KEY_OPENAI_COMPAT_BASE_URL) ?? "",
        get<string>(KEY_OPENAI_COMPAT_MODEL_ID) ?? "",
        get<number>(KEY_OPENAI_COMPAT_CONTEXT_LIMIT) ?? 128_000,
        crypto.randomUUID().slice(0, 8),
      );
    })(),
    openrouterModelId:
      get<string>(KEY_OPENROUTER_MODEL_ID) ??
      DEFAULT_PREFERENCES.openrouterModelId,
    cliAgentPermission:
      get<CliPermissionMode>(KEY_CLI_AGENT_PERMISSION) ??
      DEFAULT_PREFERENCES.cliAgentPermission,
    sttProvider: ((): SttProvider => {
      const stored = get<unknown>(KEY_STT_PROVIDER);
      return isSttProvider(stored) ? stored : DEFAULT_PREFERENCES.sttProvider;
    })(),
    groqSttModel:
      get<string>(KEY_GROQ_STT_MODEL) ?? DEFAULT_PREFERENCES.groqSttModel,
    whispercppBaseURL:
      get<string>(KEY_WHISPERCPP_BASE_URL) ?? DEFAULT_PREFERENCES.whispercppBaseURL,
    sttLocalModel: coerceSttLocalModel(get<unknown>(KEY_STT_LOCAL_MODEL)),
    sttLanguage: coerceSttLanguage(get<unknown>(KEY_STT_LANGUAGE)),
    sttMode: coerceSttMode(get<unknown>(KEY_STT_MODE)),
    sttDictionary: coerceSttDictionary(get<unknown>(KEY_STT_DICTIONARY)),
    sttLiveSegments:
      get<boolean>(KEY_STT_LIVE_SEGMENTS) ?? DEFAULT_PREFERENCES.sttLiveSegments,
    sttDevice: coerceSttDevice(get<unknown>(KEY_STT_DEVICE)),
    cleanDictationAudio: get<unknown>(KEY_CLEAN_DICTATION_AUDIO) === true,
    cleanReadingAudio: get<unknown>(KEY_CLEAN_READING_AUDIO) === true,
    cleanVoiceSamples: get<unknown>(KEY_CLEAN_VOICE_SAMPLES) === true,
    isolatorDevice: coerceSttDevice(get<unknown>(KEY_ISOLATOR_DEVICE)),
    ttsDefaultLanguage: ((): TtsLanguage => {
      const stored = get<unknown>(KEY_TTS_DEFAULT_LANGUAGE);
      return isTtsLanguage(stored)
        ? stored
        : DEFAULT_PREFERENCES.ttsDefaultLanguage;
    })(),
    ttsDevices: coerceTtsDevices(
      get<unknown>(KEY_TTS_DEVICES),
      get<unknown>(LEGACY_KEY_TTS_DEVICE),
    ),
    ttsLanguages: coerceTtsLanguages(
      get<unknown>(KEY_TTS_LANGUAGES),
      ((): TtsLanguage => {
        const stored = get<unknown>(KEY_TTS_DEFAULT_LANGUAGE);
        return isTtsLanguage(stored)
          ? stored
          : DEFAULT_PREFERENCES.ttsDefaultLanguage;
      })(),
    ),
    ttsIdleStopMinutes: coerceTtsIdleStopMinutes(
      get<unknown>(KEY_TTS_IDLE_STOP_MINUTES),
    ),
    prepareChatAudio: get<unknown>(KEY_PREPARE_CHAT_AUDIO) === true,
    favoriteModelIds: coerceModelIdList(get<unknown>(KEY_FAVORITE_MODELS)),
    recentModelIds: coerceModelIdList(get<unknown>(KEY_RECENT_MODELS)),
    vimMode: get<boolean>(KEY_VIM_MODE) ?? DEFAULT_PREFERENCES.vimMode,
    editorWordWrap:
      get<boolean>(KEY_EDITOR_WORD_WRAP) ?? DEFAULT_PREFERENCES.editorWordWrap,
    showHidden:
      get<boolean>(KEY_SHOW_HIDDEN) ??
      get<boolean>(LEGACY_KEY_SHOW_HIDDEN_DIRS) ??
      DEFAULT_PREFERENCES.showHidden,
    explorerGitDecorations:
      get<boolean>(KEY_EXPLORER_GIT_DECORATIONS) ??
      DEFAULT_PREFERENCES.explorerGitDecorations,
    sourceControlHiddenFiles: sanitizeHiddenFilesMap(
      get<unknown>(KEY_SC_HIDDEN_FILES),
    ),
    terminalWebglEnabled:
      get<boolean>(KEY_TERMINAL_WEBGL_ENABLED) ??
      DEFAULT_PREFERENCES.terminalWebglEnabled,
    terminalCursorBlink:
      get<boolean>(KEY_TERMINAL_CURSOR_BLINK) ??
      DEFAULT_PREFERENCES.terminalCursorBlink,
    terminalFontFamily:
      get<string>(KEY_TERMINAL_FONT_FAMILY) ??
      DEFAULT_PREFERENCES.terminalFontFamily,
    terminalFontWeight: coerceFontWeight(
      get<string>(KEY_TERMINAL_FONT_WEIGHT) ??
        DEFAULT_PREFERENCES.terminalFontWeight,
    ),
    terminalLetterSpacing:
      get<number>(KEY_TERMINAL_LETTER_SPACING) ??
      DEFAULT_PREFERENCES.terminalLetterSpacing,
    terminalFontSize:
      get<number>(KEY_TERMINAL_FONT_SIZE) ??
      DEFAULT_PREFERENCES.terminalFontSize,
    terminalScrollback: clampScrollback(
      get<number>(KEY_TERMINAL_SCROLLBACK) ??
        DEFAULT_PREFERENCES.terminalScrollback,
    ),
    lastWslDistro:
      get<string | null>(KEY_LAST_WSL_DISTRO) ??
      DEFAULT_PREFERENCES.lastWslDistro,
    zoomLevel: get<number>(KEY_ZOOM_LEVEL) ?? DEFAULT_PREFERENCES.zoomLevel,
    agentNotifications:
      get<boolean>(KEY_AGENT_NOTIFICATIONS) ??
      DEFAULT_PREFERENCES.agentNotifications,
    restoreAgentSessions: coerceRestorePolicy(
      get<unknown>(KEY_RESTORE_AGENT_SESSIONS),
    ),
    openViewLayout: coerceOpenViewLayout(get<unknown>(KEY_OPEN_VIEW_LAYOUT)),
    terminalLinkLayout: coerceTerminalLinkLayout(
      get<unknown>(KEY_TERMINAL_LINK_LAYOUT),
    ),
    shortcuts:
      (migrateShortcutOverrides(
        get<Record<string, KeyBinding[]>>(KEY_SHORTCUTS),
      ) as Record<ShortcutId, KeyBinding[]> | null | undefined) ??
      DEFAULT_PREFERENCES.shortcuts,
    editorAutoSave:
      get<boolean>(KEY_EDITOR_AUTO_SAVE) ??
      DEFAULT_PREFERENCES.editorAutoSave,
    editorAutoSaveDelay: clampAutoSaveDelay(
      get<number>(KEY_EDITOR_AUTO_SAVE_DELAY) ??
        DEFAULT_PREFERENCES.editorAutoSaveDelay,
    ),
  };
}

export async function setLspActivation(
  id: string,
  value: LspActivation | null,
): Promise<void> {
  const current =
    ((await store.get(KEY_LSP_ACTIVATION)) as Record<string, LspActivation>) ??
    {};
  const next = { ...current };
  if (value === null) delete next[id];
  else next[id] = value;
  await writePref(KEY_LSP_ACTIVATION, next);
}

export async function setLspCustomServers(
  value: LspCustomServer[],
): Promise<void> {
  await writePref(KEY_LSP_CUSTOM_SERVERS, value);
}

export async function setTheme(value: ThemePref): Promise<void> {
  await writePref(KEY_THEME, value);
}

export async function setThemeId(value: string): Promise<void> {
  await writePref(KEY_THEME_ID, value);
}

/** Slider stores 0..1. Actual rendered opacity is halved in SurfaceLayer
 *  so the image never exceeds 50% — keeps UI/terminal readable at any setting. */
export const BG_OPACITY_RENDER_FACTOR = 0.5;

function clampBgOpacity(v: number): number {
  if (!Number.isFinite(v)) return 0.7;
  return Math.min(1, Math.max(0, v));
}

function clampBlur(v: number): number {
  if (!Number.isFinite(v)) return 16;
  return Math.min(64, Math.max(0, Math.round(v)));
}

export async function setBackgroundKind(value: BackgroundKind): Promise<void> {
  await writePref(KEY_BG_KIND, value);
}

export async function setBackgroundImageId(value: string | null): Promise<void> {
  await writePref(KEY_BG_IMAGE_ID, value);
}

export async function setBackgroundOpacity(value: number): Promise<void> {
  await writePref(KEY_BG_OPACITY, clampBgOpacity(value));
}

export async function setBackgroundBlur(value: number): Promise<void> {
  await writePref(KEY_BG_BLUR, clampBlur(value));
}


export async function setDefaultModel(value: ModelId): Promise<void> {
  await writePref(KEY_DEFAULT_MODEL, value);
}

export async function setEditorTheme(value: EditorThemePref): Promise<void> {
  await writePref(KEY_EDITOR_THEME, value);
}

export async function setCustomInstructions(value: string): Promise<void> {
  await writePref(KEY_CUSTOM_INSTRUCTIONS, value);
}

export async function setAutostart(value: boolean): Promise<void> {
  await writePref(KEY_AUTOSTART, value);
}

export async function setRestoreWindowState(value: boolean): Promise<void> {
  await writePref(KEY_RESTORE_WINDOW, value);
}

export async function setRestoreAgentSessions(
  value: AgentSessionRestorePolicy,
): Promise<void> {
  await writePref(KEY_RESTORE_AGENT_SESSIONS, value);
}

export function coerceOpenViewLayout(value: unknown): OpenLayout {
  return isOpenLayout(value) ? value : DEFAULT_PREFERENCES.openViewLayout;
}

export async function setOpenViewLayout(value: OpenLayout): Promise<void> {
  await writePref(KEY_OPEN_VIEW_LAYOUT, value);
}

export function coerceTerminalLinkLayout(value: unknown): TerminalLinkLayout {
  return isTerminalLinkLayout(value)
    ? value
    : DEFAULT_PREFERENCES.terminalLinkLayout;
}

export async function setTerminalLinkLayout(
  value: TerminalLinkLayout,
): Promise<void> {
  await writePref(KEY_TERMINAL_LINK_LAYOUT, value);
}

export async function setUpdateChannel(value: UpdateChannel): Promise<void> {
  await writePref(KEY_UPDATE_CHANNEL, value);
}

export async function setAutocompleteEnabled(value: boolean): Promise<void> {
  await writePref(KEY_AUTOCOMPLETE_ENABLED, value);
}

export async function setAutocompleteProvider(
  value: AutocompleteProviderId,
): Promise<void> {
  await writePref(KEY_AUTOCOMPLETE_PROVIDER, value);
}

export async function setAutocompleteModelId(value: string): Promise<void> {
  await writePref(KEY_AUTOCOMPLETE_MODEL, value);
}

export async function setLmstudioBaseURL(value: string): Promise<void> {
  await writePref(KEY_LMSTUDIO_BASE_URL, value);
}

export async function setLmstudioModelId(value: string): Promise<void> {
  await writePref(KEY_LMSTUDIO_MODEL_ID, value);
}

export async function setMlxBaseURL(value: string): Promise<void> {
  await writePref(KEY_MLX_BASE_URL, value);
}

export async function setMlxModelId(value: string): Promise<void> {
  await writePref(KEY_MLX_MODEL_ID, value);
}

export async function setOllamaBaseURL(value: string): Promise<void> {
  await writePref(KEY_OLLAMA_BASE_URL, value);
}

export async function setOllamaModelId(value: string): Promise<void> {
  await writePref(KEY_OLLAMA_MODEL_ID, value);
}

/** The saved default model, moved to its successor when its vendor retired
 *  it (the user's choice of family survives), else the app default. */
export function coerceDefaultModelId(value: unknown): ModelId {
  const migrated = typeof value === "string" ? migrateModelId(value) : null;
  return migrated && isKnownModelId(migrated)
    ? migrated
    : DEFAULT_PREFERENCES.defaultModelId;
}

/** Saved favourites or recents: retired models moved to their successors,
 *  duplicates and unknown ids dropped. */
export function coerceModelIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return migrateModelIds(
    value.filter((v): v is string => typeof v === "string"),
  ).filter(isKnownModelId);
}

function coercePiModel(value: unknown): string {
  return typeof value === "string" && isPiModelPattern(value) ? value : "";
}

export async function setPiModel(value: string): Promise<void> {
  await writePref(KEY_PI_MODEL, coercePiModel(value));
}

export async function setOpenaiCompatibleBaseURL(value: string): Promise<void> {
  await writePref(KEY_OPENAI_COMPAT_BASE_URL, value);
}

export async function setOpenaiCompatibleModelId(value: string): Promise<void> {
  await writePref(KEY_OPENAI_COMPAT_MODEL_ID, value);
}

export async function setOpenaiCompatibleContextLimit(
  value: number,
): Promise<void> {
  const clamped = Number.isFinite(value)
    ? Math.max(1_000, Math.round(value))
    : DEFAULT_PREFERENCES.openaiCompatibleContextLimit;
  await writePref(KEY_OPENAI_COMPAT_CONTEXT_LIMIT, clamped);
}

export async function setCustomEndpoints(
  value: CustomEndpoint[],
): Promise<void> {
  await writePref(KEY_CUSTOM_ENDPOINTS, value);
}

export async function setOpenrouterModelId(value: string): Promise<void> {
  await writePref(KEY_OPENROUTER_MODEL_ID, value);
}

export async function setCliAgentPermission(
  value: CliPermissionMode,
): Promise<void> {
  await writePref(KEY_CLI_AGENT_PERMISSION, value);
}

export async function setSttProvider(value: SttProvider): Promise<void> {
  await writePref(KEY_STT_PROVIDER, value);
}

export async function setGroqSttModel(value: string): Promise<void> {
  await writePref(KEY_GROQ_STT_MODEL, value.trim());
}

export async function setWhispercppBaseURL(value: string): Promise<void> {
  await writePref(KEY_WHISPERCPP_BASE_URL, value.trim());
}

export async function setSttLocalModel(value: SttLocalModel): Promise<void> {
  await writePref(KEY_STT_LOCAL_MODEL, coerceSttLocalModel(value));
}

export async function setSttLanguage(value: SttLanguage): Promise<void> {
  await writePref(KEY_STT_LANGUAGE, coerceSttLanguage(value));
}

export async function setSttMode(value: SttMode): Promise<void> {
  await writePref(KEY_STT_MODE, coerceSttMode(value));
}

export async function setSttDictionary(
  value: SttDictionaryEntry[],
): Promise<void> {
  await writePref(KEY_STT_DICTIONARY, coerceSttDictionary(value));
}

export async function setSttLiveSegments(value: boolean): Promise<void> {
  await writePref(KEY_STT_LIVE_SEGMENTS, value === true);
}

export async function setSttDevice(value: TtsDevice): Promise<void> {
  await writePref(KEY_STT_DEVICE, coerceSttDevice(value));
}

export async function setCleanDictationAudio(value: boolean): Promise<void> {
  await writePref(KEY_CLEAN_DICTATION_AUDIO, value === true);
}

export async function setCleanReadingAudio(value: boolean): Promise<void> {
  await writePref(KEY_CLEAN_READING_AUDIO, value === true);
}

export async function setCleanVoiceSamples(value: boolean): Promise<void> {
  await writePref(KEY_CLEAN_VOICE_SAMPLES, value === true);
}

export async function setIsolatorDevice(value: TtsDevice): Promise<void> {
  await writePref(KEY_ISOLATOR_DEVICE, coerceSttDevice(value));
}

export async function setTtsDefaultLanguage(value: TtsLanguage): Promise<void> {
  await writePref(KEY_TTS_DEFAULT_LANGUAGE, value);
  // The default language is always one of the enabled ones.
  const enabled = coerceTtsLanguages(
    await store.get<unknown>(KEY_TTS_LANGUAGES),
    value,
  );
  await writePref(KEY_TTS_LANGUAGES, enabled);
}

/** Sets one engine's device; `auto` removes the override. */
export async function setTtsDevice(
  engine: TtsEngineId,
  value: TtsDevice,
): Promise<void> {
  const current = coerceTtsDevices(
    (await store.get<unknown>(KEY_TTS_DEVICES)) ?? {},
  );
  if (value === "auto") delete current[engine];
  else current[engine] = value;
  await writePref(KEY_TTS_DEVICES, current);
}

/** The device an engine starts with. */
export function ttsDeviceFor(
  devices: Partial<Record<TtsEngineId, TtsDevice>>,
  engine: TtsEngineId,
): TtsDevice {
  return devices[engine] ?? "auto";
}

export async function setTtsLanguages(value: TtsLanguage[]): Promise<void> {
  const stored = await store.get<unknown>(KEY_TTS_DEFAULT_LANGUAGE);
  const language = isTtsLanguage(stored)
    ? stored
    : DEFAULT_PREFERENCES.ttsDefaultLanguage;
  await writePref(KEY_TTS_LANGUAGES, coerceTtsLanguages(value, language));
}

export async function setTtsIdleStopMinutes(value: number): Promise<void> {
  await writePref(KEY_TTS_IDLE_STOP_MINUTES, coerceTtsIdleStopMinutes(value));
}

export async function setPrepareChatAudio(value: boolean): Promise<void> {
  await writePref(KEY_PREPARE_CHAT_AUDIO, value);
}

export async function setFavoriteModelIds(value: string[]): Promise<void> {
  await writePref(KEY_FAVORITE_MODELS, value);
}

export async function setRecentModelIds(value: string[]): Promise<void> {
  await writePref(KEY_RECENT_MODELS, value);
}

export async function setVimMode(value: boolean): Promise<void> {
  await writePref(KEY_VIM_MODE, value);
}

export async function setEditorWordWrap(value: boolean): Promise<void> {
  await writePref(KEY_EDITOR_WORD_WRAP, value);
}

export async function setShowHidden(value: boolean): Promise<void> {
  await writePref(KEY_SHOW_HIDDEN, value);
}

export async function setExplorerGitDecorations(value: boolean): Promise<void> {
  await writePref(KEY_EXPLORER_GIT_DECORATIONS, value);
}

export async function setSourceControlHiddenFiles(
  value: HiddenFilesMap,
): Promise<void> {
  await writePref(KEY_SC_HIDDEN_FILES, sanitizeHiddenFilesMap(value));
}

export async function setTerminalWebglEnabled(value: boolean): Promise<void> {
  await writePref(KEY_TERMINAL_WEBGL_ENABLED, value);
}

export async function setTerminalCursorBlink(value: boolean): Promise<void> {
  await writePref(KEY_TERMINAL_CURSOR_BLINK, value);
}

export async function setTerminalFontFamily(value: string): Promise<void> {
  await writePref(KEY_TERMINAL_FONT_FAMILY, value.trim());
}

const TERMINAL_FONT_WEIGHT_VALUES = new Set(["normal", "500", "600", "bold"]);

export function coerceFontWeight(value: string): string {
  const v = value.trim();
  return TERMINAL_FONT_WEIGHT_VALUES.has(v) ? v : "normal";
}

export async function setTerminalFontWeight(value: string): Promise<void> {
  await writePref(KEY_TERMINAL_FONT_WEIGHT, coerceFontWeight(value));
}

export async function setTerminalLetterSpacing(value: number): Promise<void> {
  const clamped = Number.isFinite(value) ? Math.max(-10, Math.min(10, Math.round(value))) : 0;
  await writePref(KEY_TERMINAL_LETTER_SPACING, clamped);
}

export async function setTerminalFontSize(value: number): Promise<void> {
  const clamped = Number.isFinite(value)
    ? Math.min(
        TERMINAL_FONT_SIZE_MAX,
        Math.max(TERMINAL_FONT_SIZE_MIN, Math.round(value)),
      )
    : TERMINAL_FONT_SIZE_DEFAULT;
  await writePref(KEY_TERMINAL_FONT_SIZE, clamped);
}

/** The terminal text size one step bigger or smaller (1 px), within its range. */
export function steppedTerminalFontSize(current: number, delta: 1 | -1): number {
  return Math.min(
    TERMINAL_FONT_SIZE_MAX,
    Math.max(TERMINAL_FONT_SIZE_MIN, Math.round(current) + delta),
  );
}

export async function setTerminalScrollback(value: number): Promise<void> {
  await writePref(KEY_TERMINAL_SCROLLBACK, clampScrollback(value));
}

export async function setLastWslDistro(value: string | null): Promise<void> {
  await writePref(KEY_LAST_WSL_DISTRO, value);
}

export async function setZoomLevel(value: number): Promise<void> {
  await writePref(KEY_ZOOM_LEVEL, value);
}

function clampAutoSaveDelay(v: number): number {
  if (!Number.isFinite(v)) return 1000;
  return Math.min(60000, Math.max(100, Math.round(v)));
}

export async function setEditorAutoSave(value: boolean): Promise<void> {
  await writePref(KEY_EDITOR_AUTO_SAVE, value);
}

export async function setEditorAutoSaveDelay(value: number): Promise<void> {
  await writePref(KEY_EDITOR_AUTO_SAVE_DELAY, clampAutoSaveDelay(value));
}

export async function setAgentNotifications(value: boolean): Promise<void> {
  await writePref(KEY_AGENT_NOTIFICATIONS, value);
}

export async function setShortcuts(
  value: Record<ShortcutId, KeyBinding[]> | {},
): Promise<void> {
  await writePref(KEY_SHORTCUTS, value);
}

export async function resetShortcuts(): Promise<void> {
  await writePref(KEY_SHORTCUTS, DEFAULT_PREFERENCES.shortcuts);
}

export type PrefKey = keyof Preferences;

/** Subscribe to changes from any window (settings → main). */
export async function onPreferencesChange(
  cb: (key: PrefKey, value: unknown) => void,
): Promise<UnlistenFn> {
  const map: Record<string, PrefKey> = {
    [KEY_LSP_ACTIVATION]: "lspActivation",
    [KEY_LSP_CUSTOM_SERVERS]: "lspCustomServers",
    [KEY_THEME]: "theme",
    [KEY_THEME_ID]: "themeId",
    [KEY_BG_KIND]: "backgroundKind",
    [KEY_BG_IMAGE_ID]: "backgroundImageId",
    [KEY_BG_OPACITY]: "backgroundOpacity",
    [KEY_BG_BLUR]: "backgroundBlur",
    [KEY_DEFAULT_MODEL]: "defaultModelId",
    [KEY_EDITOR_THEME]: "editorTheme",
    [KEY_CUSTOM_INSTRUCTIONS]: "customInstructions",
    [KEY_AUTOSTART]: "autostart",
    [KEY_RESTORE_WINDOW]: "restoreWindowState",
    [KEY_UPDATE_CHANNEL]: "updateChannel",
    [KEY_AUTOCOMPLETE_ENABLED]: "autocompleteEnabled",
    [KEY_AUTOCOMPLETE_PROVIDER]: "autocompleteProvider",
    [KEY_AUTOCOMPLETE_MODEL]: "autocompleteModelId",
    [KEY_LMSTUDIO_BASE_URL]: "lmstudioBaseURL",
    [KEY_LMSTUDIO_MODEL_ID]: "lmstudioModelId",
    [KEY_MLX_BASE_URL]: "mlxBaseURL",
    [KEY_MLX_MODEL_ID]: "mlxModelId",
    [KEY_OLLAMA_BASE_URL]: "ollamaBaseURL",
    [KEY_OLLAMA_MODEL_ID]: "ollamaModelId",
    [KEY_PI_MODEL]: "piModel",
    [KEY_OPENAI_COMPAT_BASE_URL]: "openaiCompatibleBaseURL",
    [KEY_OPENAI_COMPAT_MODEL_ID]: "openaiCompatibleModelId",
    [KEY_OPENAI_COMPAT_CONTEXT_LIMIT]: "openaiCompatibleContextLimit",
    [KEY_CUSTOM_ENDPOINTS]: "customEndpoints",
    [KEY_OPENROUTER_MODEL_ID]: "openrouterModelId",
    [KEY_CLI_AGENT_PERMISSION]: "cliAgentPermission",
    [KEY_STT_PROVIDER]: "sttProvider",
    [KEY_GROQ_STT_MODEL]: "groqSttModel",
    [KEY_WHISPERCPP_BASE_URL]: "whispercppBaseURL",
    [KEY_STT_LOCAL_MODEL]: "sttLocalModel",
    [KEY_STT_LANGUAGE]: "sttLanguage",
    [KEY_STT_MODE]: "sttMode",
    [KEY_STT_DICTIONARY]: "sttDictionary",
    [KEY_STT_LIVE_SEGMENTS]: "sttLiveSegments",
    [KEY_STT_DEVICE]: "sttDevice",
    [KEY_CLEAN_DICTATION_AUDIO]: "cleanDictationAudio",
    [KEY_CLEAN_READING_AUDIO]: "cleanReadingAudio",
    [KEY_CLEAN_VOICE_SAMPLES]: "cleanVoiceSamples",
    [KEY_ISOLATOR_DEVICE]: "isolatorDevice",
    [KEY_TTS_DEFAULT_LANGUAGE]: "ttsDefaultLanguage",
    [KEY_TTS_DEVICES]: "ttsDevices",
    [KEY_TTS_LANGUAGES]: "ttsLanguages",
    [KEY_TTS_IDLE_STOP_MINUTES]: "ttsIdleStopMinutes",
    [KEY_PREPARE_CHAT_AUDIO]: "prepareChatAudio",
    [KEY_FAVORITE_MODELS]: "favoriteModelIds",
    [KEY_RECENT_MODELS]: "recentModelIds",
    [KEY_VIM_MODE]: "vimMode",
    [KEY_EDITOR_WORD_WRAP]: "editorWordWrap",
    [KEY_SHOW_HIDDEN]: "showHidden",
    [KEY_EXPLORER_GIT_DECORATIONS]: "explorerGitDecorations",
    [KEY_SC_HIDDEN_FILES]: "sourceControlHiddenFiles",
    [KEY_TERMINAL_WEBGL_ENABLED]: "terminalWebglEnabled",
    [KEY_TERMINAL_CURSOR_BLINK]: "terminalCursorBlink",
    [KEY_TERMINAL_FONT_FAMILY]: "terminalFontFamily",
    [KEY_TERMINAL_FONT_WEIGHT]: "terminalFontWeight",
    [KEY_TERMINAL_LETTER_SPACING]: "terminalLetterSpacing",
    [KEY_TERMINAL_FONT_SIZE]: "terminalFontSize",
    [KEY_TERMINAL_SCROLLBACK]: "terminalScrollback",
    [KEY_LAST_WSL_DISTRO]: "lastWslDistro",
    [KEY_ZOOM_LEVEL]: "zoomLevel",
    [KEY_AGENT_NOTIFICATIONS]: "agentNotifications",
    [KEY_RESTORE_AGENT_SESSIONS]: "restoreAgentSessions",
    [KEY_OPEN_VIEW_LAYOUT]: "openViewLayout",
    [KEY_TERMINAL_LINK_LAYOUT]: "terminalLinkLayout",
    [KEY_SHORTCUTS]: "shortcuts",
    [KEY_EDITOR_AUTO_SAVE]: "editorAutoSave",
    [KEY_EDITOR_AUTO_SAVE_DELAY]: "editorAutoSaveDelay",
  };
  // Same-process writes still fire onChange immediately; cross-window writes
  // arrive via the Tauri event emitted by writePref().
  const unsubLocal = await store.onChange<unknown>((key, value) => {
    const mapped = map[key];
    if (mapped) cb(mapped, value);
  });
  const unsubEvent = await listen<{ key: string; value: unknown }>(
    PREFS_CHANGED_EVENT,
    (e) => {
      const mapped = map[e.payload.key];
      if (mapped) cb(mapped, e.payload.value);
    },
  );
  return () => {
    unsubLocal();
    unsubEvent();
  };
}

// API key changes are stored in OS keychain (not the prefs store),
// so we broadcast via a Tauri event for cross-window listeners.
const KEYS_CHANGED_EVENT = "terax://ai-keys-changed";

export async function emitKeysChanged(): Promise<void> {
  await emit(KEYS_CHANGED_EVENT);
}

export function onKeysChanged(cb: () => void): Promise<UnlistenFn> {
  return listen(KEYS_CHANGED_EVENT, () => cb());
}

// Settings asks the main window to list every model catalogue in use again.
const MODEL_CATALOGS_REFRESH_EVENT = "terax://ai-model-catalogs-refresh";

export async function emitModelCatalogsRefresh(): Promise<void> {
  await emit(MODEL_CATALOGS_REFRESH_EVENT);
}

export function onModelCatalogsRefresh(cb: () => void): Promise<UnlistenFn> {
  return listen(MODEL_CATALOGS_REFRESH_EVENT, () => cb());
}
