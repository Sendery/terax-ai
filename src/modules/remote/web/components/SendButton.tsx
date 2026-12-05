import { Icon } from "@/modules/remote/web/components/Icon";
import type { Voice } from "@/modules/remote/web/lib/useVoice";
import { type PointerEvent, useRef } from "react";

const HOLD_MS = 280;
const LOCK_PX = 56;

type Props = {
  voice: Voice | null;
  onSend: () => void;
  disabled?: boolean;
  label?: string;
};

/**
 * Send on a tap; hold to talk, slide up while holding to keep recording
 * without the finger. Releasing a held recording transcribes it into the
 * field; nothing is sent until the next tap.
 */
export function SendButton({ voice, onSend, disabled, label }: Props) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ y: number; id: number } | null>(null);
  const held = useRef(false);

  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (!voice || event.button !== 0) return;
    held.current = false;
    start.current = { y: event.clientY, id: event.pointerId };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Without capture a slide off the button ends the hold.
    }
    clear();
    timer.current = setTimeout(() => {
      held.current = true;
      void voice.begin(false);
    }, HOLD_MS);
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    if (!voice || !held.current || !start.current) return;
    if (start.current.y - event.clientY > LOCK_PX) voice.lock();
  };

  const onPointerUp = () => {
    clear();
    start.current = null;
    if (!voice || !held.current) return;
    if (voice.phase === "locked") return;
    if (voice.phase === "starting") voice.cancel();
    else void voice.finish();
  };

  const recording = voice?.phase === "holding";
  return (
    <button
      type="button"
      className="r-send"
      data-recording={recording ? "true" : undefined}
      aria-label={
        label ??
        (voice ? "Send. Hold to dictate; slide up to keep recording" : "Send")
      }
      disabled={disabled && !voice}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        if (!disabled) onSend();
      }}
    >
      <Icon name={recording ? "mic" : "send"} size={19} stroke={2.4} />
      {voice && !recording ? (
        <span className="r-send-hint" aria-hidden="true">
          <Icon name="mic" size={10} stroke={2.4} />
        </span>
      ) : null}
    </button>
  );
}
