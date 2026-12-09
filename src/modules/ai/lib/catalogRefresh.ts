import { parseVariantModelId, type ProviderId, resolveModel } from "@/modules/ai/config";
import { CATALOG_RETRY_MS, CATALOG_SOURCES, CATALOG_TTL_MS } from "@/modules/ai/lib/modelCatalog";

/** What the refresh decision needs to know about a stored catalogue. */
export type CatalogFreshness = {
  status: "loading" | "ready" | "error";
  live: boolean;
  fetchedAt: number;
  attemptedAt?: number;
  fingerprint?: string;
};

/**
 * Whether a catalogue should be listed again: never while a listing runs,
 * always when forced or missing, after a failure only once the retry delay
 * passed (a signed-out CLI is not spawned on every picker open), and for a
 * good list when it is older than the TTL or the CLI behind it was upgraded.
 * A fallback list (nothing listed yet) is always worth another try: without a
 * credential that try costs no request.
 */
export function needsRefresh(
  entry: CatalogFreshness | undefined,
  now: number,
  opts: { force?: boolean; fingerprint?: string | null } = {},
): boolean {
  if (entry?.status === "loading") return false;
  if (opts.force || !entry) return true;
  if (entry.status === "error") {
    return entry.attemptedAt === undefined || now - entry.attemptedAt >= CATALOG_RETRY_MS;
  }
  if (!entry.live) return true;
  if (now - entry.fetchedAt >= CATALOG_TTL_MS) return true;
  return !!opts.fingerprint && !!entry.fingerprint && opts.fingerprint !== entry.fingerprint;
}

function providerOf(id: string): ProviderId | null {
  const variant = parseVariantModelId(id);
  if (variant) return variant.provider;
  try {
    return resolveModel(id).provider;
  } catch {
    return null;
  }
}

/**
 * The providers whose catalogue is worth refreshing in the background: those
 * the user already browsed (a catalogue is stored), the selected model's, the
 * ones a saved selection points at, and every connected API or subscription
 * provider (a listing there is one cheap request). A CLI is only listed when
 * one of the first three names it, since listing spawns it. Only providers
 * that are usable now (key, sign-in or installed CLI) are kept.
 */
export function providersToRefresh(input: {
  stored: readonly ProviderId[];
  selected: string | null;
  saved: readonly string[];
  connected: readonly ProviderId[];
  usable: (provider: ProviderId) => boolean;
}): ProviderId[] {
  const wanted = new Set<ProviderId>(input.stored);
  for (const id of [input.selected, ...input.saved]) {
    const provider = id ? providerOf(id) : null;
    if (provider) wanted.add(provider);
  }
  for (const provider of input.connected) {
    if (!provider.startsWith("cli-")) wanted.add(provider);
  }
  // Claude Code's list includes the Anthropic catalogue.
  if (wanted.has("cli-claude")) wanted.add("anthropic");
  return [...wanted].filter((p) => CATALOG_SOURCES[p] && input.usable(p));
}
