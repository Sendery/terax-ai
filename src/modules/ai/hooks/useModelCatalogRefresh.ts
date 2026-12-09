import { useEffect } from "react";
import {
  providerAvailableInPicker,
  refreshCliAvailability,
  useCliAvailabilityStore,
} from "@/modules/ai/cli/availability";
import { isCliProvider, OAUTH_PROVIDERS, type ProviderId } from "@/modules/ai/config";
import { providersToRefresh } from "@/modules/ai/lib/catalogRefresh";
import { listOAuthAccounts } from "@/modules/ai/lib/oauth";
import { useAgentsStore } from "@/modules/ai/store/agentsStore";
import { useChatStore } from "@/modules/ai/store/chatStore";
import { refreshCatalogs, storedCatalogProviders } from "@/modules/ai/store/modelCatalogStore";
import { usePreferencesStore } from "@/modules/settings/preferences";
import { onKeysChanged, onModelCatalogsRefresh } from "@/modules/settings/store";

/** Startup is busy enough; the lists can wait until the app has settled. */
const STARTUP_DELAY_MS = 8_000;
const CREDENTIALS_DEBOUNCE_MS = 1_500;

type Reason = "startup" | "credentials" | "manual";

async function providersInUse(): Promise<ProviderId[]> {
  await refreshCliAvailability();
  const accounts = await listOAuthAccounts();
  const signedIn = new Set<ProviderId>(
    (Object.entries(OAUTH_PROVIDERS) as [ProviderId, string][])
      .filter(([, oauth]) => accounts.some((a) => a.provider === oauth && a.connected))
      .map(([provider]) => provider),
  );
  const { apiKeys, selectedModelId } = useChatStore.getState();
  const { favoriteModelIds, recentModelIds } = usePreferencesStore.getState();
  const agentDefaults = Object.values(useAgentsStore.getState().modelDefaults).map((d) => d.modelId);
  const paths = useCliAvailabilityStore.getState().paths;
  const connected = [
    ...signedIn,
    ...(Object.keys(apiKeys) as ProviderId[]).filter((p) => !!apiKeys[p]),
  ];
  return providersToRefresh({
    stored: await storedCatalogProviders(),
    selected: selectedModelId,
    saved: [...favoriteModelIds, ...recentModelIds, ...agentDefaults],
    connected,
    usable: (p) => signedIn.has(p) || providerAvailableInPicker(p, apiKeys, paths),
  });
}

/**
 * Keeps model catalogues current without a picker having to open: once after
 * startup (each list still obeys its TTL and the installed CLI build), again
 * when a key or a sign-in changes (API and subscription lists are fetched
 * anew, since what they list depends on the credential), and on the
 * Settings refresh (everything in use is listed anew). Lists run one at a
 * time in the background and never block the UI.
 */
export function useModelCatalogRefresh(ready: boolean): void {
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    let running: Promise<void> = Promise.resolve();
    const run = (reason: Reason) => {
      running = running.then(async () => {
        if (!alive) return;
        const providers = await providersInUse().catch(() => [] as ProviderId[]);
        if (!alive) return;
        if (reason === "manual") return refreshCatalogs(providers, true);
        if (reason === "credentials") {
          await refreshCatalogs(providers.filter((p) => !isCliProvider(p) || p === "cli-claude"), true);
        }
        return refreshCatalogs(providers);
      });
    };
    const startup = setTimeout(() => run("startup"), STARTUP_DELAY_MS);
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const keys = onKeysChanged(() => {
      clearTimeout(debounce);
      debounce = setTimeout(() => run("credentials"), CREDENTIALS_DEBOUNCE_MS);
    });
    // The Settings refresh also announces a key change; it covers that one.
    const manual = onModelCatalogsRefresh(() => {
      clearTimeout(debounce);
      run("manual");
    });
    return () => {
      alive = false;
      clearTimeout(startup);
      clearTimeout(debounce);
      void keys.then((fn) => fn());
      void manual.then((fn) => fn());
    };
  }, [ready]);
}
