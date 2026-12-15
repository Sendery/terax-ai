import type { SearchTarget } from "@/modules/header";
import { MAX_PANES_PER_TAB, type Tab } from "@/modules/tabs";
import { leafIds, repaintLeaf } from "@/modules/terminal";
import {
  AlarmClockIcon,
  AlarmClockPlusIcon,
  AudioWave01Icon,
  BookOpen01Icon,
  Cancel01Icon,
  DashboardSquare01Icon,
  FileEditIcon,
  FileSearchIcon,
  Flowchart01Icon,
  DrawingModeIcon,
  Globe02Icon,
  IncognitoIcon,
  KeyboardIcon,
  LayoutBottomIcon,
  LayoutTwoColumnIcon,
  LayoutTwoRowIcon,
  Note01Icon,
  PaintBoardIcon,
  Refresh01Icon,
  Search01Icon,
  Settings01Icon,
  SidebarLeftIcon,
  SourceCodeIcon,
  SparklesIcon,
  StopIcon,
  TerminalIcon,
} from "@hugeicons/core-free-icons";
import type { PaletteItem } from "./types";

export const COMMAND_GROUPS = [
  "General",
  "Spaces",
  "Tabs",
  "Panes",
  "Git",
  "Search",
  "View",
  "AI",
  "Voice",
] as const;

export type CommandPaletteActionContext = {
  tabs: Tab[];
  activeId: number;
  /** Whether the active terminal or editor pane has a selection right now. */
  hasSelection: boolean;
  searchTarget: SearchTarget;
  explorerRoot: string | null;
  home: string | null;
  openNewTab: () => void;
  openNewBlock: () => void;
  openNewPrivate: () => void;
  openNewEditor: () => void;
  openNewPreview: () => void;
  openNewGraph: () => void;
  openNewSketch: () => void;
  openGitGraph: () => void;
  toggleSourceControl: () => void;
  closeActiveTabOrPane: () => void;
  splitPaneRight: () => void;
  splitPaneDown: () => void;
  focusSearch: () => void;
  focusExplorerSearch: () => void;
  toggleSidebar: () => void;
  toggleNotes: () => void;
  toggleTasks: () => void;
  newScheduledTask: () => void;
  toggleAi: () => void;
  askAiSelection: () => void;
  readSelectionAloud: () => void;
  readSelectionAloudSpanish: () => void;
  readSelectionAloudEnglish: () => void;
  /**
   * Why Speak cannot use this tab (a private terminal, a view with no text),
   * shown as the entry's reason; absent when it can.
   */
  speakDisabled?: string;
  /** Reads the selection, else the document on screen, in the panel under the tab. */
  readHere: () => void;
  readHereDisabled?: string;
  /** The same in a Reader tab of its own. */
  readInNewTab: () => void;
  readInNewTabDisabled?: string;
  /** Opens the Reader panel with the library, or closes it; on a Reader tab, its library. */
  toggleReaderPanel?: () => void;
  /** Present while a reading is open somewhere. */
  toggleReaderPlayback?: () => void;
  resumeLastReader: () => void;
  /** Stops whatever is sounding, one-shot speech or the Reader. */
  stopReading: () => void;
  /** Present when nothing is sounding. */
  stopDisabled?: string;
  openVoiceSettings: () => void;
  openSpeechBubble: () => void;
  openSettings: () => void;
  openKeyboardShortcuts: () => void;
  spaces: { id: string; name: string }[];
  activeSpaceId: string | null;
  openSpacesOverview: () => void;
  newSpace: () => void;
  switchSpace: (id: string) => void;
  /** Present only in builds with the terminal engine. */
  openTerminalLab?: () => void;
};

const noop = () => {};

export function createCommandItems(
  ctx: CommandPaletteActionContext,
): PaletteItem[] {
  const activeTab = ctx.tabs.find((tab) => tab.id === ctx.activeId);
  const activeTerminalTab = activeTab?.kind === "terminal" ? activeTab : null;
  const activePaneCount = activeTerminalTab
    ? leafIds(activeTerminalTab.paneTree).length
    : 0;
  const onlyOneTab = ctx.tabs.length < 2;
  const noWorkspaceRoot = !ctx.explorerRoot && !ctx.home;
  const splitDisabled = !activeTerminalTab
    ? "No terminal tab"
    : activePaneCount >= MAX_PANES_PER_TAB
      ? "Pane limit"
      : undefined;
  const closeDisabled =
    onlyOneTab && activePaneCount < 2 ? "Last tab" : undefined;
  const selectionDisabled = ctx.hasSelection ? undefined : "No selection";

  return [
    {
      id: "settings.open",
      title: "Open settings",
      group: "General",
      keywords: ["preferences", "config"],
      icon: Settings01Icon,
      shortcutId: "settings.open",
      run: ctx.openSettings,
    },
    {
      id: "theme.pick",
      title: "Change theme...",
      group: "General",
      keywords: ["theme", "appearance", "color", "dark", "light"],
      icon: PaintBoardIcon,
      run: noop,
    },
    {
      id: "shortcuts.open",
      title: "Keyboard shortcuts",
      group: "General",
      keywords: ["keys", "keybindings", "settings"],
      icon: KeyboardIcon,
      run: ctx.openKeyboardShortcuts,
    },
    {
      id: "spaces.overview",
      title: "Spaces: Overview",
      group: "Spaces",
      keywords: ["spaces", "sessions", "overview", "organize", "manage", "move"],
      icon: DashboardSquare01Icon,
      run: ctx.openSpacesOverview,
    },
    {
      id: "spaces.new",
      title: "New Space",
      group: "Spaces",
      keywords: ["space", "session", "workspace", "group", "create"],
      icon: DashboardSquare01Icon,
      run: ctx.newSpace,
    },
    ...ctx.spaces.map((sp) => ({
      id: `spaces.switch.${sp.id}`,
      title: `Switch to ${sp.name}`,
      group: "Spaces" as const,
      keywords: ["space", "switch", "session", sp.name],
      icon: DashboardSquare01Icon,
      disabledReason:
        sp.id === ctx.activeSpaceId ? "Current space" : undefined,
      run: () => ctx.switchSpace(sp.id),
    })),
    {
      id: "tab.new",
      title: "New terminal",
      group: "Tabs",
      keywords: ["shell", "terminal", "new tab"],
      icon: TerminalIcon,
      shortcutId: "tab.new",
      run: ctx.openNewTab,
    },
    {
      id: "tab.newBlock",
      title: "New block terminal",
      group: "Tabs",
      keywords: ["blocks", "warp", "command blocks", "terminal"],
      icon: DashboardSquare01Icon,
      run: ctx.openNewBlock,
    },
    {
      id: "tab.newPrivate",
      title: "New private terminal",
      group: "Tabs",
      keywords: ["privacy", "private", "incognito", "hidden from ai"],
      icon: IncognitoIcon,
      shortcutId: "tab.newPrivate",
      run: ctx.openNewPrivate,
    },
    {
      id: "tab.newEditor",
      title: "New editor tab",
      group: "Tabs",
      keywords: ["file", "editor", "create"],
      icon: FileEditIcon,
      shortcutId: "tab.newEditor",
      disabledReason: noWorkspaceRoot ? "No workspace root" : undefined,
      run: ctx.openNewEditor,
    },
    {
      id: "tab.newPreview",
      title: "New web preview",
      group: "Tabs",
      keywords: ["browser", "web", "localhost", "preview"],
      icon: Globe02Icon,
      shortcutId: "tab.newPreview",
      run: ctx.openNewPreview,
    },
    {
      id: "tab.newGraph",
      title: "New GraphX diagram",
      group: "Tabs",
      keywords: ["graphx", "interactive", "diagram", "pi-terax", "graph"],
      icon: Flowchart01Icon,
      run: ctx.openNewGraph,
    },
    {
      id: "tab.newSketch",
      title: "New drawing (Excalidraw)",
      group: "Tabs",
      keywords: ["excalidraw", "draw", "sketch", "whiteboard", "diagram", "mermaid"],
      icon: DrawingModeIcon,
      run: ctx.openNewSketch,
    },
    {
      id: "tab.close",
      title: "Close tab or pane",
      group: "Tabs",
      keywords: ["close", "remove", "pane"],
      icon: Cancel01Icon,
      shortcutId: "tab.close",
      disabledReason: closeDisabled,
      run: ctx.closeActiveTabOrPane,
    },
    {
      id: "pane.splitRight",
      title: "Split pane right",
      group: "Panes",
      keywords: ["terminal", "pane", "split", "right", "column"],
      icon: LayoutTwoColumnIcon,
      shortcutId: "pane.splitRight",
      disabledReason: splitDisabled,
      run: ctx.splitPaneRight,
    },
    {
      id: "pane.splitDown",
      title: "Split pane down",
      group: "Panes",
      keywords: ["terminal", "pane", "split", "down", "row"],
      icon: LayoutTwoRowIcon,
      shortcutId: "pane.splitDown",
      disabledReason: splitDisabled,
      run: ctx.splitPaneDown,
    },
    {
      id: "pane.redraw",
      title: "Redraw terminals",
      group: "Panes",
      keywords: [
        "terminal",
        "pane",
        "redraw",
        "repaint",
        "render",
        "corrupt",
        "garbled",
        "glyph",
        "refresh",
      ],
      icon: Refresh01Icon,
      run: () => repaintLeaf(null),
    },
    {
      id: "git.graph",
      title: "Open git graph",
      group: "Git",
      keywords: ["git", "graph", "history", "log", "commits"],
      icon: SourceCodeIcon,
      run: ctx.openGitGraph,
    },
    {
      id: "git.source",
      title: "Toggle source control",
      group: "Git",
      keywords: ["git", "source control", "changes", "staging", "diff"],
      icon: SourceCodeIcon,
      shortcutId: "pane.source",
      run: ctx.toggleSourceControl,
    },
    {
      id: "search.content",
      title: "Find content in files",
      group: "Search",
      keywords: ["grep", "ripgrep", "text", "contents", "search in files"],
      icon: FileSearchIcon,
      trailing: "#",
      run: noop,
    },
    {
      id: "history.open",
      title: "Search command history",
      group: "Search",
      keywords: ["history", "shell", "rerun", "previous commands"],
      icon: TerminalIcon,
      trailing: ">",
      run: noop,
    },
    {
      id: "search.focus",
      title: "Find in current tab",
      group: "Search",
      keywords: ["find", "terminal", "editor", "current"],
      icon: Search01Icon,
      shortcutId: "search.focus",
      disabledReason: ctx.searchTarget ? undefined : "No searchable view",
      run: ctx.focusSearch,
    },
    {
      id: "explorer.search",
      title: "Search files by name",
      group: "Search",
      keywords: ["explorer", "workspace", "file", "open"],
      icon: Search01Icon,
      shortcutId: "explorer.search",
      disabledReason: ctx.explorerRoot ? undefined : "No workspace root",
      run: ctx.focusExplorerSearch,
    },
    {
      id: "sidebar.toggle",
      title: "Toggle file explorer",
      group: "View",
      keywords: ["sidebar", "files", "explorer"],
      icon: SidebarLeftIcon,
      shortcutId: "sidebar.toggle",
      run: ctx.toggleSidebar,
    },
    {
      id: "notes.toggle",
      title: "Toggle notes panel",
      group: "View",
      keywords: ["notes", "panel", "jira", "pr", "links"],
      icon: Note01Icon,
      run: ctx.toggleNotes,
    },
    {
      id: "tasks.toggle",
      title: "Toggle scheduled tasks panel",
      group: "View",
      keywords: ["scheduled", "tasks", "cron", "schedule", "panel", "waker"],
      icon: AlarmClockIcon,
      run: ctx.toggleTasks,
    },
    {
      id: "tasks.new",
      title: "New scheduled task",
      group: "General",
      keywords: ["scheduled", "task", "cron", "schedule", "prompt", "pi"],
      icon: AlarmClockPlusIcon,
      run: ctx.newScheduledTask,
    },
    {
      id: "ai.toggle",
      title: "Toggle AI agent",
      group: "AI",
      keywords: ["assistant", "chat", "agent"],
      icon: SparklesIcon,
      shortcutId: "ai.toggle",
      run: ctx.toggleAi,
    },
    {
      id: "ai.askSelection",
      title: "Ask AI about selection",
      group: "AI",
      keywords: ["selection", "explain", "assistant", "chat"],
      icon: SparklesIcon,
      shortcutId: "ai.askSelection",
      run: ctx.askAiSelection,
    },
    {
      id: "tts.speechBubble",
      title: "Open Speech Bubble",
      group: "Voice",
      keywords: ["floating", "bubble", "tts", "voice", "speak", "read aloud"],
      icon: AudioWave01Icon,
      run: ctx.openSpeechBubble,
    },
    {
      id: "tts.readSelection",
      title: "Speak selection",
      group: "Voice",
      keywords: ["speak", "tts", "voice", "selection", "read aloud", "audio"],
      icon: AudioWave01Icon,
      shortcutId: "tts.readSelection",
      disabledReason: ctx.speakDisabled ?? selectionDisabled,
      run: ctx.readSelectionAloud,
    },
    {
      id: "tts.readSelection.es",
      title: "Speak selection in Spanish",
      group: "Voice",
      keywords: ["speak", "tts", "voice", "spanish", "espanol", "read aloud"],
      icon: AudioWave01Icon,
      disabledReason: ctx.speakDisabled ?? selectionDisabled,
      run: ctx.readSelectionAloudSpanish,
    },
    {
      id: "tts.readSelection.en",
      title: "Speak selection in English",
      group: "Voice",
      keywords: ["speak", "tts", "voice", "english", "read aloud"],
      icon: AudioWave01Icon,
      disabledReason: ctx.speakDisabled ?? selectionDisabled,
      run: ctx.readSelectionAloudEnglish,
    },
    {
      id: "reader.readHere",
      shortcutId: "reader.readHere",
      title: "Read here",
      group: "Voice",
      keywords: [
        "reader",
        "read along",
        "panel",
        "dock",
        "tts",
        "listen",
        "document",
        "file",
      ],
      icon: LayoutBottomIcon,
      disabledReason: ctx.readHereDisabled,
      run: ctx.readHere,
    },
    {
      id: "reader.readInNewTab",
      title: "Read in new tab",
      group: "Voice",
      keywords: [
        "reader",
        "read along",
        "tts",
        "karaoke",
        "voice",
        "listen",
        "document",
        "file",
        "selection",
      ],
      icon: BookOpen01Icon,
      disabledReason: ctx.readInNewTabDisabled,
      run: ctx.readInNewTab,
    },
    ...(ctx.toggleReaderPanel
      ? [
          {
            id: "reader.togglePanel",
            shortcutId: "reader.togglePanel" as const,
            title: "Show or hide the Reader panel",
            group: "Voice" as const,
            keywords: ["reader", "panel", "library", "readings", "dock"],
            icon: BookOpen01Icon,
            run: ctx.toggleReaderPanel,
          },
        ]
      : []),
    ...(ctx.toggleReaderPlayback
      ? [
          {
            id: "reader.togglePlayback",
            shortcutId: "reader.togglePlayback" as const,
            title: "Play or pause the Reader",
            group: "Voice" as const,
            keywords: ["reader", "play", "pause", "resume", "listen"],
            icon: BookOpen01Icon,
            run: ctx.toggleReaderPlayback,
          },
        ]
      : []),
    {
      id: "reader.resume",
      title: "Resume",
      group: "Voice",
      keywords: [
        "reader",
        "resume",
        "continue",
        "last reading",
        "library",
        "listen",
      ],
      icon: BookOpen01Icon,
      run: ctx.resumeLastReader,
    },
    {
      id: "speech.stop",
      title: "Stop",
      group: "Voice",
      keywords: ["speak", "tts", "voice", "reader", "stop", "silence", "quiet"],
      icon: StopIcon,
      shortcutId: "speech.stop",
      disabledReason: ctx.stopDisabled,
      run: ctx.stopReading,
    },
    ...(ctx.openTerminalLab
      ? [
          {
            id: "terminalLab.open",
            title: "Open Terminal Lab",
            group: "View" as const,
            keywords: ["terminal", "engine", "ghostty", "webgl", "bench"],
            icon: TerminalIcon,
            run: ctx.openTerminalLab,
          },
        ]
      : []),
    {
      id: "tts.settings",
      title: "Open voice settings",
      group: "Voice",
      keywords: ["tts", "voice", "speech", "engine", "model", "settings"],
      icon: Settings01Icon,
      run: ctx.openVoiceSettings,
    },
  ];
}
