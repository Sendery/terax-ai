/** Pure helpers behind the remote page: no DOM, no network. */

export type RemotePane = {
  leafId: number;
  tabId: number;
  spaceId: string;
  title: string;
  cwd?: string;
  focused: boolean;
  activeInTab: boolean;
  started: boolean;
  agent?: { name: string; status: string };
};

export type RemoteSpace = {
  id: string;
  name: string;
  active: boolean;
};

export type TerminalListResult = {
  panes: RemotePane[];
  privateTerminals: number;
};

export type SpaceListResult = { spaces: RemoteSpace[] };

export type TerminalReadResult = {
  leafId: number;
  tabId: number;
  text: string;
  lines: number;
  truncated: boolean;
};

export type PaneGroup = {
  spaceId: string;
  spaceName: string;
  tabs: { tabId: number; title: string; panes: RemotePane[] }[];
};

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

/** The device token the shell app hands over in the URL fragment. */
export function tokenFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const token = params.get("t");
  return token && TOKEN_PATTERN.test(token) ? token : null;
}

const DESKTOP_PATTERN = /^[A-Za-z0-9_-]{1,96}$/;

/** Which paired desktop this page belongs to (`d` in the fragment). */
export function desktopFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const id = params.get("d");
  return id && DESKTOP_PATTERN.test(id) ? id : null;
}

/**
 * Panes as the desktop arranges them: by space, then by tab, in the order the
 * desktop lists them. A pane whose space is unknown still shows, under its id.
 */
export function groupPanes(
  panes: readonly RemotePane[],
  spaces: readonly RemoteSpace[],
): PaneGroup[] {
  const groups = new Map<string, PaneGroup>();
  for (const space of spaces)
    groups.set(space.id, {
      spaceId: space.id,
      spaceName: space.name,
      tabs: [],
    });
  for (const pane of panes) {
    let group = groups.get(pane.spaceId);
    if (!group) {
      group = { spaceId: pane.spaceId, spaceName: pane.spaceId, tabs: [] };
      groups.set(pane.spaceId, group);
    }
    let tab = group.tabs.find((t) => t.tabId === pane.tabId);
    if (!tab) {
      tab = { tabId: pane.tabId, title: pane.title, panes: [] };
      group.tabs.push(tab);
    }
    tab.panes.push(pane);
  }
  return [...groups.values()].filter((group) => group.tabs.length > 0);
}

const MIN_COLUMNS = 40;
const MAX_COLUMNS = 240;
/** Advance width of a monospace cell, as a fraction of the font size. */
const CELL_RATIO = 0.6;

export function widestLine(text: string): number {
  let widest = 0;
  for (const line of text.split("\n")) {
    const length = [...line].length;
    if (length > widest) widest = length;
  }
  return widest;
}

/**
 * The font size at which the widest line of a terminal fits the screen, so a
 * wide desktop terminal is shown whole, scaled to the phone, instead of
 * wrapped. Bounded so text never becomes a hairline or a billboard.
 */
export function fitFontSize(
  text: string,
  widthPx: number,
  bounds: { min: number; max: number } = { min: 5, max: 15 },
  cols: number | null = null,
): number {
  if (widthPx <= 0) return bounds.max;
  // The desktop's own column count wins: the screen then shows the terminal
  // as it is laid out, not as wide as its longest line happens to be.
  const columns = cols
    ? Math.min(MAX_GRID_COLUMNS, Math.max(MIN_GRID_COLUMNS, cols))
    : Math.min(MAX_COLUMNS, Math.max(MIN_COLUMNS, widestLine(text)));
  const size = widthPx / (columns * CELL_RATIO);
  return Math.round(Math.min(bounds.max, Math.max(bounds.min, size)) * 10) / 10;
}

const MIN_GRID_COLUMNS = 20;
const MAX_GRID_COLUMNS = 400;

/**
 * The text laid out on the terminal's grid: a line longer than `cols` wraps
 * where the terminal would wrap it, and a short buffer is padded with empty
 * rows so the screen keeps the terminal's height. Without a grid the text is
 * returned as it came.
 */
export function layoutOnGrid(
  text: string,
  cols: number | null,
  rows: number | null,
): string {
  if (!cols || cols < 1) return text;
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const cells = [...line];
    if (cells.length <= cols) {
      out.push(line);
      continue;
    }
    for (let start = 0; start < cells.length; start += cols)
      out.push(cells.slice(start, start + cols).join(""));
  }
  while (
    out.length > 0 &&
    out[out.length - 1] === "" &&
    rows !== null &&
    out.length > rows
  )
    out.pop();
  if (rows !== null) while (out.length < rows) out.push("");
  return out.join("\n");
}

/** The last two segments of a path, which is what tells panes apart. */
export function shortPath(path: string | undefined): string {
  if (!path) return "";
  const parts = path.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return path;
  return `…/${parts.slice(-2).join("/")}`;
}

export function relativeAge(at: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 45) return "now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

/** What a waiting agent is waiting for, in the words a person would use. */
export function agentStateLabel(status: string, reason: string | null): string {
  if (status === "working") return "Working";
  if (reason === "permission") return "Needs permission";
  if (reason === "question") return "Asked a question";
  return "Waiting for you";
}
