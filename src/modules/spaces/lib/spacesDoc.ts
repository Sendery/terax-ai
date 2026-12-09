import type { WorkspaceEnv } from "@/modules/workspace";
import type { SerializedTab } from "./serialize";

export type SpaceMeta = {
  id: string;
  name: string;
  root: string | null;
  env: WorkspaceEnv;
  /** Opt-in accent, index into SPACE_COLORS. Undefined = theme primary. */
  color?: number;
  createdAt: number;
  updatedAt: number;
};

export type SpaceState = {
  tabs: SerializedTab[];
  activeTabIndex: number;
};

/**
 * Version of the spaces document inside the vault envelope. The store older
 * builds wrote (`terax-spaces.json`, one `state:<id>` key per space) is
 * version 0 and is read by `fromLegacySpacesStore`.
 */
export const SPACES_SCHEMA = 1;

export type SpacesDoc = {
  schema: typeof SPACES_SCHEMA;
  spaces: SpaceMeta[];
  activeId: string | null;
  states: Record<string, SpaceState>;
};

export type ParsedSpaces =
  | { ok: true; doc: SpacesDoc; dropped: string[] }
  | { ok: false; reason: string };

export function emptySpacesDoc(): SpacesDoc {
  return { schema: SPACES_SCHEMA, spaces: [], activeId: null, states: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function parseEnv(value: unknown): WorkspaceEnv {
  if (
    isRecord(value) &&
    value.kind === "wsl" &&
    typeof value.distro === "string"
  ) {
    return { kind: "wsl", distro: value.distro };
  }
  return { kind: "local" };
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export function parseSpaceMeta(value: unknown): SpaceMeta | null {
  if (!isRecord(value) || typeof value.id !== "string" || value.id === "") {
    return null;
  }
  return {
    id: value.id,
    name: typeof value.name === "string" && value.name ? value.name : "Space",
    root: typeof value.root === "string" ? value.root : null,
    env: parseEnv(value.env),
    ...(typeof value.color === "number" &&
      Number.isInteger(value.color) && { color: value.color }),
    createdAt: finite(value.createdAt, 0),
    updatedAt: finite(value.updatedAt, 0),
  };
}

export function parseSpaceState(value: unknown): SpaceState | null {
  if (!isRecord(value) || !Array.isArray(value.tabs)) return null;
  const index = value.activeTabIndex;
  return {
    tabs: value.tabs as SerializedTab[],
    activeTabIndex:
      typeof index === "number" && Number.isInteger(index) && index >= 0
        ? index
        : 0,
  };
}

function build(
  rawSpaces: unknown,
  rawActive: unknown,
  rawStates: Iterable<[string, unknown]>,
): ParsedSpaces {
  if (rawSpaces !== undefined && !Array.isArray(rawSpaces)) {
    return { ok: false, reason: "the space list is not a list" };
  }
  const dropped: string[] = [];
  const spaces: SpaceMeta[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of (rawSpaces ?? []).entries()) {
    const meta = parseSpaceMeta(raw);
    if (!meta) {
      dropped.push(`space entry ${index + 1} has no id`);
      continue;
    }
    if (seen.has(meta.id)) {
      dropped.push(`space ${meta.name} is listed twice`);
      continue;
    }
    seen.add(meta.id);
    spaces.push(meta);
  }
  const states: Record<string, SpaceState> = {};
  for (const [id, raw] of rawStates) {
    const state = parseSpaceState(raw);
    if (state) states[id] = state;
    else dropped.push(`the saved tabs of space ${id} are not a tab list`);
  }
  const activeId =
    typeof rawActive === "string" && seen.has(rawActive)
      ? rawActive
      : (spaces[0]?.id ?? null);
  return {
    ok: true,
    doc: { schema: SPACES_SCHEMA, spaces, activeId, states },
    dropped,
  };
}

export function parseSpacesDoc(value: unknown): ParsedSpaces {
  if (!isRecord(value))
    return { ok: false, reason: "the document is not an object" };
  if (typeof value.schema !== "number") {
    return { ok: false, reason: "the document has no schema version" };
  }
  if (value.schema > SPACES_SCHEMA) {
    return {
      ok: false,
      reason: `the document was written by a newer Terax (schema ${value.schema})`,
    };
  }
  if (value.states !== undefined && !isRecord(value.states)) {
    return { ok: false, reason: "the saved tab lists are not an object" };
  }
  return build(
    value.spaces,
    value.activeId,
    Object.entries(value.states ?? {}),
  );
}

const STATE_PREFIX = "state:";

/** Reads the store older builds wrote through the store plugin. */
export function fromLegacySpacesStore(value: unknown): ParsedSpaces {
  if (!isRecord(value))
    return { ok: false, reason: "the store is not an object" };
  const states: [string, unknown][] = [];
  for (const [key, raw] of Object.entries(value)) {
    if (key.startsWith(STATE_PREFIX))
      states.push([key.slice(STATE_PREFIX.length), raw]);
  }
  return build(value.spaces, value.activeId, states);
}

/** States saved for spaces that are no longer listed. */
export function orphanStates(doc: SpacesDoc): string[] {
  const ids = new Set(doc.spaces.map((space) => space.id));
  return Object.keys(doc.states).filter(
    (id) => !ids.has(id) && (doc.states[id]?.tabs.length ?? 0) > 0,
  );
}
