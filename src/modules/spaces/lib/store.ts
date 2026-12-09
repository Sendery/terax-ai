import {
  loadUsable,
  type VaultLoadReport,
  type VaultReason,
  type VaultRejected,
  vaultWrite,
} from "@/modules/session/lib/vault";
import { createDocWriter, type WriteOutcome } from "@/modules/session/lib/writer";
import {
  emptySpacesDoc,
  fromLegacySpacesStore,
  parseSpacesDoc,
  type SpaceMeta,
  type SpacesDoc,
  type SpaceState,
} from "./spacesDoc";

export type { SpaceMeta, SpaceState } from "./spacesDoc";

/**
 * The spaces document: the space list, the active space and each space's tabs.
 *
 * Held here and written whole through the session vault, which writes it
 * atomically, reads it back and keeps generations, on every change. Until a
 * load succeeds nothing is written, so a launch that could not read the saved
 * state never replaces it with an empty one.
 */
let doc: SpacesDoc | null = null;

const writer = createDocWriter<SpacesDoc>((payload, reason) =>
  vaultWrite("spaces", payload, reason),
);

export type LoadedSpaces = {
  spaces: SpaceMeta[];
  activeId: string | null;
  states: Map<string, SpaceState>;
  report: VaultLoadReport;
  rejected: VaultRejected[];
  /** Entries of the document that could not be read, kept in the backups. */
  dropped: string[];
};

export async function loadAll(): Promise<LoadedSpaces> {
  let dropped: string[] = [];
  const { report, value, rejected } = await loadUsable<SpacesDoc>(
    "spaces",
    (loaded) => {
      const parsed =
        loaded.format === "legacy"
          ? fromLegacySpacesStore(loaded.payload)
          : parseSpacesDoc(loaded.payload);
      if (!parsed.ok) return parsed;
      dropped = parsed.dropped;
      return { ok: true, value: parsed.doc };
    },
  );
  doc = value ?? emptySpacesDoc();
  return {
    spaces: doc.spaces,
    activeId: doc.activeId,
    states: new Map(Object.entries(doc.states)),
    report,
    rejected,
    dropped,
  };
}

const NOT_LOADED: WriteOutcome = {
  ok: false,
  error: "the saved spaces were not loaded, so nothing is written over them",
};

function commit(
  next: SpacesDoc,
  reason: VaultReason = "change",
): Promise<WriteOutcome> {
  if (!doc) return Promise.resolve(NOT_LOADED);
  doc = next;
  return writer.set(next, reason);
}

export async function saveSpacesList(spaces: SpaceMeta[]): Promise<void> {
  if (doc) await commit({ ...doc, spaces });
}

export async function saveActiveId(id: string | null): Promise<void> {
  if (doc) await commit({ ...doc, activeId: id });
}

export async function saveState(id: string, state: SpaceState): Promise<void> {
  if (doc) await commit({ ...doc, states: { ...doc.states, [id]: state } });
}

/**
 * Replaces every space's tabs at once, dropping lists whose space is gone, so
 * one change is one write however many spaces it touched.
 */
export function saveStates(
  states: Record<string, SpaceState>,
  reason: VaultReason = "change",
): Promise<WriteOutcome> {
  if (!doc) return Promise.resolve(NOT_LOADED);
  const listed = new Set(doc.spaces.map((space) => space.id));
  const next: Record<string, SpaceState> = {};
  for (const [id, state] of Object.entries(states)) {
    if (listed.has(id)) next[id] = state;
  }
  return commit({ ...doc, states: next }, reason);
}

export async function deleteSpaceData(id: string): Promise<void> {
  if (!doc || !(id in doc.states)) return;
  const { [id]: _removed, ...states } = doc.states;
  await commit({ ...doc, states });
}

/** Waits for the newest document to be written and verified. */
export function flushSpaces(reason?: VaultReason): Promise<WriteOutcome> {
  if (!doc) return Promise.resolve(NOT_LOADED);
  return writer.flush(reason);
}

export function spacesLoaded(): boolean {
  return doc !== null;
}

export function currentSpacesDoc(): SpacesDoc | null {
  return doc;
}

/** Test hook. */
export function resetSpacesStore(next: SpacesDoc | null = null): void {
  doc = next;
}

export function newSpaceId(): string {
  return `sp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
