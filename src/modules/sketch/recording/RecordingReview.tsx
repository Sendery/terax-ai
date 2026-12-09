import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Spinner } from "@/components/ui/spinner";
import {
  drawingChanged,
  restoreDrawing,
} from "@/modules/sketch/recording/lib/applyRestore";
import { copyRecording } from "@/modules/sketch/recording/lib/clipboard";
import { writeManifest } from "@/modules/sketch/recording/lib/files";
import { askMainWindow } from "@/modules/sketch/recording/lib/mainRequests";
import {
  type ChangesChoice,
  manifestSummary,
  type RecordingManifest,
} from "@/modules/sketch/recording/lib/manifest";
import {
  clipboardSummary,
  confirmLabel,
  DEFAULT_CHOICE,
  type ReviewChoice,
  toggleTarget,
} from "@/modules/sketch/recording/lib/sendPlan";
import type { FinishedRecording } from "@/modules/sketch/recording/lib/session";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useId, useMemo, useRef, useState } from "react";

type Props = {
  finished: FinishedRecording;
  api: ExcalidrawImperativeAPI;
  /** Deletes the recording's files. */
  discard: () => Promise<void>;
  /** Closes the dialog; the message says what happened. */
  onClose: (message: string) => void;
};

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function TranscriptStatus({ manifest }: { manifest: RecordingManifest }) {
  const { state, note, engine } = manifest.transcript;
  if (state === "pending")
    return (
      <p
        className="flex items-center gap-2 text-xs text-muted-foreground"
        role="status"
      >
        <Spinner className="size-3.5" /> Transcribing the voice with the
        dictation engine…
      </p>
    );
  const text =
    state === "done"
      ? `Transcript ready${engine ? `, made with ${engine}` : ""}. Each line is timed against the frames and actions.`
      : state === "none"
        ? manifest.audio
          ? "Nothing was said, so there is no transcript."
          : (manifest.audioNote ?? "Recorded without sound.")
        : (note ?? "There is no transcript.");
  return (
    <p className="text-xs text-muted-foreground" role="status">
      {text}
    </p>
  );
}

/** Asked when a recording stops: where it goes and whether the drawing keeps the changes. */
export function RecordingReview({ finished, api, discard, onClose }: Props) {
  const [manifest, setManifest] = useState(finished.manifest);
  const [choice, setChoice] = useState<ReviewChoice>(DEFAULT_CHOICE);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = useMemo(
    () => drawingChanged(api, finished.start),
    [api, finished.start],
  );
  const settled = useRef(false);
  const ids = {
    ai: useId(),
    clipboard: useId(),
    permanent: useId(),
    temporary: useId(),
  };

  const preview = useMemo(
    () =>
      finished.gif
        ? URL.createObjectURL(
            new Blob([finished.gif as Uint8Array<ArrayBuffer>], {
              type: "image/gif",
            }),
          )
        : null,
    [finished.gif],
  );
  useEffect(
    () => () => (preview ? URL.revokeObjectURL(preview) : undefined),
    [preview],
  );

  const id = manifest.id;
  useEffect(() => {
    if (finished.manifest.transcript.state !== "pending") return;
    let live = true;
    askMainWindow("transcribe", finished.manifest.id).then(
      (next) => {
        if (live) setManifest(next as RecordingManifest);
      },
      (reason: unknown) => {
        if (live)
          setManifest((current) => ({
            ...current,
            transcript: {
              state: "failed",
              note: `The transcript failed: ${errorText(reason)}`,
            },
          }));
      },
    );
    return () => {
      live = false;
    };
  }, [finished.manifest]);

  const pending = manifest.transcript.state === "pending";
  const sending = choice.targets.length > 0;

  /** Records the outcome in the manifest, unless the transcript is still being written to it. */
  function remember(
    changes: ChangesChoice,
    sentTo: RecordingManifest["sentTo"],
  ) {
    if (manifest.transcript.state === "pending") return;
    void writeManifest({ ...manifest, changes, sentTo }).catch(() => undefined);
  }

  function applyChanges(): string | null {
    if (choice.changes !== "temporary" || !changed) return null;
    restoreDrawing(api, finished.start);
    return "The drawing is back as it was when the recording started; Undo brings the changes back.";
  }

  function confirm() {
    if (busy) return;
    setBusy(true);
    setError("");
    // Started inside the click, before any await: WebKit needs the gesture.
    const copying = choice.targets.includes("clipboard")
      ? copyRecording(id)
      : null;
    void (async () => {
      const notes: string[] = [];
      const sentTo: RecordingManifest["sentTo"] = [];
      if (copying) {
        try {
          notes.push(clipboardSummary((await copying).image));
          sentTo.push("clipboard");
        } catch (reason) {
          notes.push(`Nothing was copied: ${errorText(reason)}`);
        }
      }
      if (choice.targets.includes("ai")) {
        try {
          await askMainWindow("send-ai", id);
          notes.push(
            "The recording is attached in the Terax AI chat; send the message when ready.",
          );
          sentTo.push("ai");
        } catch (reason) {
          setBusy(false);
          setError(
            `The recording could not be attached in the chat: ${errorText(reason)}`,
          );
          return;
        }
      }
      const restored = applyChanges();
      if (restored) notes.push(restored);
      remember(choice.changes, sentTo);
      settled.current = true;
      onClose(notes.join(" ") || "The recording is kept on this computer.");
    })();
  }

  function discardRecording() {
    if (busy) return;
    setBusy(true);
    const restored = applyChanges();
    discard().then(
      () => {
        settled.current = true;
        onClose(
          ["The recording and its files are deleted.", restored]
            .filter(Boolean)
            .join(" "),
        );
      },
      (reason: unknown) => {
        setBusy(false);
        setError(`The recording could not be deleted: ${errorText(reason)}`);
      },
    );
  }

  function dismiss(open: boolean) {
    if (open || busy || settled.current) return;
    settled.current = true;
    remember("permanent", []);
    onClose(
      "The recording is kept on this computer; the drawing keeps the changes.",
    );
  }

  return (
    <Dialog open onOpenChange={dismiss}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Recording stopped</DialogTitle>
          <DialogDescription>
            {manifestSummary(manifest)}. It is saved on this computer only;
            nothing leaves it unless you send it below.
          </DialogDescription>
        </DialogHeader>

        {preview ? (
          <img
            src={preview}
            alt="Animated preview of the recording"
            className="max-h-48 w-full rounded-md border bg-muted object-contain"
          />
        ) : null}

        <TranscriptStatus manifest={manifest} />

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">Send it to</legend>
          <div className="flex items-start gap-2">
            <Checkbox
              id={ids.ai}
              checked={choice.targets.includes("ai")}
              onCheckedChange={(on) =>
                setChoice((c) => toggleTarget(c, "ai", on === true))
              }
              disabled={busy}
            />
            <Label htmlFor={ids.ai} className="grid gap-0.5 font-normal">
              <span className="text-sm">Terax AI</span>
              <span className="text-xs text-muted-foreground">
                Opens the chat with the GIF, the last frame and a text file with
                the transcript and the action log attached. You send the
                message.
              </span>
            </Label>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id={ids.clipboard}
              checked={choice.targets.includes("clipboard")}
              onCheckedChange={(on) =>
                setChoice((c) => toggleTarget(c, "clipboard", on === true))
              }
              disabled={busy}
            />
            <Label htmlFor={ids.clipboard} className="grid gap-0.5 font-normal">
              <span className="text-sm">Clipboard</span>
              <span className="text-xs text-muted-foreground">
                Copies the last frame as an image, and the transcript, the
                action log and the paths of the GIF and the audio as text. The
                clipboard cannot hold the GIF file itself.
              </span>
            </Label>
          </div>
          {!sending ? (
            <p className="text-xs text-muted-foreground">
              Neither: the recording is only kept, and agents can read it later.
            </p>
          ) : null}
        </fieldset>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">
            Changes made while recording
          </legend>
          {changed ? (
            <RadioGroup
              value={choice.changes}
              onValueChange={(value) =>
                setChoice((c) => ({ ...c, changes: value as ChangesChoice }))
              }
              disabled={busy}
            >
              <div className="flex items-start gap-2">
                <RadioGroupItem id={ids.permanent} value="permanent" />
                <Label
                  htmlFor={ids.permanent}
                  className="grid gap-0.5 font-normal"
                >
                  <span className="text-sm">Permanent</span>
                  <span className="text-xs text-muted-foreground">
                    The drawing stays as it is now.
                  </span>
                </Label>
              </div>
              <div className="flex items-start gap-2">
                <RadioGroupItem id={ids.temporary} value="temporary" />
                <Label
                  htmlFor={ids.temporary}
                  className="grid gap-0.5 font-normal"
                >
                  <span className="text-sm">Temporary</span>
                  <span className="text-xs text-muted-foreground">
                    The drawing goes back to how it was when the recording
                    started. Undo brings the changes back.
                  </span>
                </Label>
              </div>
            </RadioGroup>
          ) : (
            <p className="text-xs text-muted-foreground">
              The drawing did not change.
            </p>
          )}
        </fieldset>

        <p
          className="truncate font-mono text-[11px] text-muted-foreground"
          title={finished.dir}
        >
          {finished.dir}
        </p>

        {error ? (
          <p className="text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="ghost" onClick={discardRecording} disabled={busy}>
            Discard
          </Button>
          <Button onClick={confirm} disabled={busy || (sending && pending)}>
            {busy
              ? "Working…"
              : sending && pending
                ? "Waiting for the transcript…"
                : confirmLabel(choice)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
