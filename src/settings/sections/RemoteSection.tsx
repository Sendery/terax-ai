import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  REMOTE_CHANGED_EVENT,
  type RemoteDevice,
  type RemoteStatus,
  remoteNative,
} from "@/modules/remote/lib/native";
import { BUILD_INFO } from "@/lib/buildInfo";
import { openUpdateTo, useAppVersion } from "@/modules/remote/lib/appVersion";
import { pairingQrDataUrl, secondsLeft } from "@/modules/remote/lib/pairing";
import { checkVersions } from "@/modules/remote/lib/versions";
import { companionReleaseUrl } from "@/modules/updater/lib/releases";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useMemo, useState } from "react";
import { SectionHeader } from "../components/SectionHeader";
import { SettingRow } from "../components/SettingRow";

const INSTALL_COMMAND = "brew install tailcat";
const PAIRING_POLL_MS = 2000;

function formatDate(ms: number): string {
  if (!ms) return "never";
  return new Date(ms).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return "Remote access could not be changed";
}

export function RemoteSection() {
  const [status, setStatus] = useState<RemoteStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const version = useAppVersion();

  const refresh = useCallback(async () => {
    try {
      setStatus(await remoteNative.status());
    } catch (error) {
      setFailure(messageOf(error));
    }
  }, []);

  const run = useCallback(async (action: () => Promise<RemoteStatus>) => {
    setBusy(true);
    setFailure(null);
    try {
      setStatus(await action());
    } catch (error) {
      setFailure(messageOf(error));
      try {
        setStatus(await remoteNative.status());
      } catch {
        // The failure above is already on screen.
      }
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const unlisten = listen(REMOTE_CHANGED_EVENT, () => void refresh());
    return () => {
      void unlisten.then((stop) => stop());
    };
  }, [refresh]);

  const pairing = status?.pairing ?? null;
  const pairingActive = pairing !== null;
  useEffect(() => {
    if (!pairingActive) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, PAIRING_POLL_MS);
    return () => clearInterval(timer);
  }, [pairingActive, refresh]);

  const pairingPayload = pairing?.payload ?? null;
  const qr = useMemo(
    () => (pairingPayload ? pairingQrDataUrl(pairingPayload) : null),
    [pairingPayload],
  );

  const copyPayload = async () => {
    if (!pairing || !navigator?.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(pairing.payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  if (!status) {
    return (
      <div className="flex flex-col gap-6">
        <SectionHeader
          title="Remote access"
          description="Reach this Terax from the companion app on a phone."
        />
        {failure ? (
          <p className="text-[11.5px] text-destructive">{failure}</p>
        ) : null}
      </div>
    );
  }

  const error = failure ?? status.error;

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="Remote access"
        description="Reach this Terax from the companion app on a phone, over an encrypted tailcat tunnel. No account and no open ports."
      />

      {!status.supported ? (
        <p className="text-[11.5px] text-muted-foreground">
          Remote access is not available on this platform yet.
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <SettingRow
              title="Allow remote access"
              description="Off by default. While it is off nothing listens and no tunnel runs. A paired phone can read every terminal that is not private."
            >
              <Switch
                checked={status.enabled}
                disabled={busy || status.starting}
                onCheckedChange={(enabled) =>
                  void run(() => remoteNative.setEnabled(enabled))
                }
              />
            </SettingRow>
            <p className="px-1 text-[10.5px] text-muted-foreground">
              {status.starting
                ? "Starting the tunnel…"
                : status.enabled
                  ? status.running
                    ? "The tunnel is up."
                    : "The tunnel is down; Terax retries on its own."
                  : "Remote access is off."}
            </p>
            {!status.tailcatPath ? (
              <div className="rounded-lg border border-border/60 bg-card/60 px-3 py-2.5 text-[11.5px]">
                <p className="font-medium">tailcat is not available</p>
                <p className="mt-0.5 text-muted-foreground">
                  Remote access runs on tailcat. Released builds carry it; this
                  one does not. Install it and turn the switch on again:
                </p>
                <pre className="mt-1.5 overflow-x-auto rounded-md bg-muted/60 px-2 py-1.5 font-mono text-[11px] select-text">
                  {INSTALL_COMMAND}
                </pre>
              </div>
            ) : null}
            {error ? (
              <p className="px-1 text-[11.5px] text-destructive select-text">
                {error}
              </p>
            ) : null}
          </div>

          {status.enabled ? (
            <div className="flex flex-col gap-2">
              <h2 className="text-[13px] font-semibold">Pair a phone</h2>
              {pairing && qr ? (
                <div className="flex flex-wrap gap-4 rounded-lg border border-border/60 bg-card/60 p-3">
                  <img
                    src={qr}
                    alt="Pairing code for the companion app"
                    className="size-72 shrink-0 rounded-md bg-white [image-rendering:pixelated]"
                  />
                  <div className="flex min-w-0 flex-col gap-2 text-[11.5px]">
                    <p>Open Terax Companion on the phone and scan this code.</p>
                    <p className="text-muted-foreground">
                      It works once and expires in{" "}
                      {secondsLeft(pairing.expiresAtMs, now)} s. Anyone who
                      scans it before you do pairs instead of you, so do not
                      share the screen while it is up.
                    </p>
                    <div className="mt-auto flex gap-2">
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void copyPayload()}
                      >
                        {copied ? "Copied" : "Copy as text"}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void run(remoteNative.pairCancel)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !status.running}
                    onClick={() => void run(() => remoteNative.pairStart(""))}
                  >
                    {busy ? "Working…" : "Show a pairing code"}
                  </Button>
                </div>
              )}
            </div>
          ) : null}

          <CompanionDownload version={version} />

          <div className="flex flex-col gap-2">
            <h2 className="text-[13px] font-semibold">Paired devices</h2>
            {status.devices.length === 0 ? (
              <p className="text-[11.5px] text-muted-foreground">
                No device is paired.
              </p>
            ) : (
              status.devices.map((device) => (
                <DeviceRow
                  key={device.id}
                  device={device}
                  localVersion={version}
                  busy={busy}
                  onWrite={(write) =>
                    void run(() => remoteNative.setWrite(device.id, write))
                  }
                  onRevoke={() =>
                    void run(() => remoteNative.revoke(device.id))
                  }
                />
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** A QR code to the companion app released together with this version. */
function CompanionDownload({ version }: { version: string | null }) {
  const androidUrl = version
    ? companionReleaseUrl(BUILD_INFO.repository, version, "android")
    : null;
  const iosUrl = version
    ? companionReleaseUrl(BUILD_INFO.repository, version, "ios")
    : null;
  const qr = useMemo(
    () => (androidUrl ? pairingQrDataUrl(androidUrl) : null),
    [androidUrl],
  );
  if (!androidUrl || !iosUrl || !qr) return null;

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-[13px] font-semibold">Get the companion app</h2>
      <div className="flex flex-wrap gap-4 rounded-lg border border-border/60 bg-card/60 p-3">
        <img
          src={qr}
          alt={`Download link for Pi-Terax Companion ${version} for Android`}
          className="size-40 shrink-0 rounded-md bg-white [image-rendering:pixelated]"
        />
        <div className="flex min-w-0 flex-col gap-2 text-[11.5px]">
          <p>
            Android: scan this code with the phone camera to download Pi-Terax
            Companion {version}, the build released with this desktop version.
          </p>
          <p className="text-muted-foreground">
            Allow installing from the browser when Android asks. iPhone has no
            build yet; its download will appear on the same release.
          </p>
          <div className="mt-auto flex flex-wrap gap-2">
            <Button
              size="xs"
              variant="outline"
              onClick={() => void openUrl(androidUrl)}
            >
              Android APK
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => void openUrl(iosUrl)}
            >
              Release page
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DeviceRow({
  device,
  localVersion,
  busy,
  onWrite,
  onRevoke,
}: {
  device: RemoteDevice;
  localVersion: string | null;
  busy: boolean;
  onWrite: (write: boolean) => void;
  onRevoke: () => void;
}) {
  const check = checkVersions(
    { version: localVersion },
    { version: device.appVersion },
  );
  const newer = check.kind === "local-older" ? device.appVersion : null;
  return (
    <div className="flex items-center justify-between gap-4 rounded-lg border border-border/60 bg-card/60 px-3 py-2.5">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium">
            {device.name}
          </span>
          <span className="shrink-0 rounded border border-border/70 px-1 py-px text-[9.5px] font-medium uppercase tracking-wide text-muted-foreground">
            {device.kind === "desktop" ? "Desktop" : "Phone"}
          </span>
          {device.appVersion ? (
            <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
              {device.appVersion}
            </span>
          ) : null}
          {check.kind === "remote-older" ? (
            <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px text-[9.5px] font-medium text-amber-600 dark:text-amber-400">
              Outdated
            </span>
          ) : check.kind === "local-older" ? (
            <span className="shrink-0 rounded bg-sky-500/15 px-1 py-px text-[9.5px] font-medium text-sky-600 dark:text-sky-400">
              Newer than this Terax
            </span>
          ) : null}
        </span>
        <span className="text-[10.5px] text-muted-foreground">
          Paired {formatDate(device.createdAtMs)}. Last seen{" "}
          {formatDate(device.lastSeenAtMs)}.
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {newer ? (
          <Button
            size="xs"
            variant="outline"
            onClick={() => void openUpdateTo(newer)}
          >
            Update Pi-Terax
          </Button>
        ) : null}
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span aria-hidden="true">Can type</span>
          <Switch
            aria-label={`Let ${device.name} type into terminals`}
            checked={device.write}
            disabled={busy}
            onCheckedChange={onWrite}
          />
        </div>
        <Button
          size="xs"
          variant="destructive"
          disabled={busy}
          onClick={onRevoke}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}
