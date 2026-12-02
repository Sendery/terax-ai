import { BUILD_INFO } from "@/lib/buildInfo";
import { openSettingsWindow } from "@/modules/settings/openSettingsWindow";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import { updateRoute } from "./versions";

let cached: Promise<string | null> | null = null;

function appVersion(): Promise<string | null> {
  cached ??= getVersion().catch(() => null);
  return cached;
}

/** This app's version, read once per window; null until it is known. */
export function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void appVersion().then((value) => {
      if (live) setVersion(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return version;
}

/** "Update Pi-Terax" to a version another device runs. */
export async function openUpdateTo(version: string): Promise<void> {
  const route = updateRoute(BUILD_INFO, version);
  if (route.kind === "updater") await openSettingsWindow("about");
  else await openUrl(route.url);
}
