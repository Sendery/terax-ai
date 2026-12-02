import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { ComputerTerminal02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef, useState } from "react";
import { peerErrorMessage } from "../lib/native";
import { useRemotePeers } from "../lib/peerStore";
import { looksLikePairingText } from "../lib/remoteTabs";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The name a pairing text carries, to prefill the name field. */
function nameIn(text: string): string {
  const match = /[?&]n=([^&#]*)/.exec(text.trim());
  if (!match) return "";
  try {
    return decodeURIComponent(match[1].replace(/\+/g, " ")).trim();
  } catch {
    return "";
  }
}

/** Pairs with another Terax from the text its Settings > Remote copies. */
export function ConnectPeerDialog({ open, onOpenChange }: Props) {
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setText("");
    setName("");
    setNameTouched(false);
    setError(null);
    setBusy(false);
    const id = requestAnimationFrame(() => textRef.current?.focus());
    return () => cancelAnimationFrame(id);
  }, [open]);

  const valid = looksLikePairingText(text);

  const submit = async () => {
    if (busy) return;
    if (!valid) {
      setError("Paste the text from the host's Settings > Remote > Copy as text.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const peer = await useRemotePeers.getState().pair(text.trim(), name.trim());
      onOpenChange(false);
      void useRemotePeers.getState().select(peer.id);
    } catch (cause) {
      setError(peerErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex gap-1.75">
            <HugeiconsIcon icon={ComputerTerminal02Icon} size={16} strokeWidth={1.75} />
            Connect a remote Terax
          </DialogTitle>
          <DialogDescription>
            On the other Terax, open Settings &gt; Remote, choose Show a pairing
            code and then Copy as text. Paste it here. Its tabs and terminals
            then appear as a space in this menu.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          ref={textRef}
          value={text}
          rows={3}
          spellCheck={false}
          placeholder="terax://pair?v=1&a=…"
          className="font-mono text-xs break-all"
          onChange={(e) => {
            const value = e.target.value;
            setText(value);
            setError(null);
            if (!nameTouched) setName(nameIn(value));
          }}
        />
        <Input
          value={name}
          placeholder="Name in the Spaces menu"
          maxLength={80}
          onChange={(e) => {
            setName(e.target.value);
            setNameTouched(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
        />
        {error ? (
          <div role="alert" className="text-xs text-destructive">
            {error}
          </div>
        ) : busy ? (
          <div className="text-xs text-muted-foreground">
            Opening a tunnel and pairing. This can take up to a minute.
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !valid} onClick={() => void submit()}>
            {busy ? <Spinner /> : null}
            Connect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
