import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";
import { peerErrorMessage, type RemotePeer } from "../lib/native";
import { useRemotePeers } from "../lib/peerStore";
import { looksLikePairingText } from "../lib/remoteTabs";

/** The name a pairing text carries, to prefill the name field. */
export function nameIn(text: string): string {
  const match = /[?&]n=([^&#]*)/.exec(text.trim());
  if (!match) return "";
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " ")).trim();
  } catch {
    return "";
  }
}

type Props = {
  /** Called once paired; the peer is then shown. */
  onPaired: (peer: RemotePeer) => void;
  onCancel: () => void;
  /** Tighter layout for the Spaces menu. */
  compact?: boolean;
  /** Reports the pairing in progress, so a dialog can refuse to close. */
  onBusyChange?: (busy: boolean) => void;
};

/**
 * Pairs with another Terax from the text its Settings > Remote copies: paste
 * it, adjust the name, connect.
 */
export function ConnectPeerForm({
  onPaired,
  onCancel,
  compact,
  onBusyChange,
}: Props) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => textRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);

  const valid = looksLikePairingText(text);

  const submit = async () => {
    if (busy) return;
    if (!valid) {
      setError(
        "Paste the text from the host's Settings > Remote > Copy as text.",
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const peer = await useRemotePeers
        .getState()
        .pair(text.trim(), name.trim());
      setBusy(false);
      onPaired(peer);
      void useRemotePeers.getState().select(peer.id);
    } catch (cause) {
      setError(peerErrorMessage(cause));
      setBusy(false);
    }
  };

  return (
    <div className={cn("flex flex-col", compact ? "gap-1.5" : "gap-3")}>
      <Textarea
        ref={textRef}
        value={text}
        rows={compact ? 2 : 3}
        spellCheck={false}
        aria-label="Pairing text of the remote Terax"
        placeholder="terax://pair?v=1&a=…"
        className={cn(
          "font-mono break-all",
          compact ? "min-h-0 text-[11px]" : "text-xs",
        )}
        onChange={(e) => {
          const value = e.target.value;
          setText(value);
          setError(null);
          if (!nameTouched) setName(nameIn(value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      <Input
        value={name}
        aria-label="Name in the Spaces menu"
        placeholder="Name in the Spaces menu"
        maxLength={80}
        className={compact ? "h-7 text-xs" : undefined}
        onChange={(e) => {
          setName(e.target.value);
          setNameTouched(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void submit();
          } else if (e.key === "Escape" && !busy) {
            e.stopPropagation();
            onCancel();
          }
        }}
      />
      {error ? (
        <div
          role="alert"
          className={cn(
            "text-destructive",
            compact ? "text-[11px]" : "text-xs",
          )}
        >
          {error}
        </div>
      ) : busy ? (
        <div
          className={cn(
            "text-muted-foreground",
            compact ? "text-[11px]" : "text-xs",
          )}
        >
          Opening a tunnel and pairing. This can take up to a minute.
        </div>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button
          variant="ghost"
          size={compact ? "sm" : "default"}
          disabled={busy}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          size={compact ? "sm" : "default"}
          disabled={busy || !valid}
          onClick={() => void submit()}
        >
          {busy ? <Spinner /> : null}
          Connect
        </Button>
      </div>
    </div>
  );
}
