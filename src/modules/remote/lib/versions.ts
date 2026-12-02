import type { BuildChannel } from "@/lib/buildInfo";
import { compareSemver, parseSemver } from "@/modules/updater/lib/releases";

/**
 * How two paired apps compare. `local` is this side, `remote` the device or
 * host on the other end. A different bridge protocol means the older side
 * must update before they can work together; a different version with the
 * same protocol only offers an update.
 */
export type VersionCheck =
  | { kind: "unknown" }
  | { kind: "same" }
  | { kind: "local-older"; required: boolean }
  | { kind: "remote-older"; required: boolean };

export type VersionSide = {
  version: string | null | undefined;
  protocol?: number | null;
};

const VERSION_RE = /^v?\d[0-9A-Za-z.+-]{0,39}$/;

export function isVersion(value: unknown): value is string {
  return typeof value === "string" && VERSION_RE.test(value.trim());
}

export function checkVersions(
  local: VersionSide,
  remote: VersionSide,
): VersionCheck {
  const lp = local.protocol ?? null;
  const rp = remote.protocol ?? null;
  const lv = isVersion(local.version) ? local.version : null;
  const rv = isVersion(remote.version) ? remote.version : null;
  if (lp !== null && rp !== null && lp !== rp) {
    return lp < rp
      ? { kind: "local-older", required: true }
      : { kind: "remote-older", required: true };
  }
  if (!lv || !rv) return { kind: "unknown" };
  const order = compareSemver(lv, rv);
  if (order < 0) return { kind: "local-older", required: false };
  if (order > 0) return { kind: "remote-older", required: false };
  return { kind: "same" };
}

export function releaseTagUrl(repository: string, version: string): string {
  const clean = version.trim().replace(/^v/, "");
  return `https://github.com/${repository}/releases/tag/v${clean}`;
}

/**
 * Where "Update Pi-Terax" goes for a newer version seen on another device.
 * The in-app updater installs stable releases on official builds; every
 * other case (a dev build, a pre-release) installs by hand from the
 * release page of that exact version.
 */
export type UpdateRoute =
  | { kind: "updater" }
  | { kind: "release-page"; url: string };

export function updateRoute(
  build: { channel: BuildChannel; repository: string },
  version: string,
): UpdateRoute {
  if (build.channel === "official" && parseSemver(version).pre === null)
    return { kind: "updater" };
  return {
    kind: "release-page",
    url: releaseTagUrl(build.repository, version),
  };
}
