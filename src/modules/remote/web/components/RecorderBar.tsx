import { Icon } from "@/modules/remote/web/components/Icon";
import { clock } from "@/modules/remote/web/lib/useAudio";
import type { Voice } from "@/modules/remote/web/lib/useVoice";
import { useEffect, useState } from "react";

/** Timer, waveform and lock state of a recording in progress. */
export function RecordingStrip({ voice }: { voice: Voice }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!voice.recording) return;
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [voice.recording]);
  const bars = voice.wave.length > 0 ? voice.wave : [0];
  return (
    <div className="r-rec-strip" role="status" aria-live="polite">
      <span className="r-rec-dot" aria-hidden="true" />
      <span className="r-mono">
        {voice.phase === "transcribing"
          ? "Transcribing…"
          : clock(now - voice.startedAt)}
      </span>
      <span className="r-wave" aria-hidden="true">
        {bars.map((level, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: bars are positional.
            key={i}
            style={{ height: `${Math.max(12, Math.round(level * 100))}%` }}
          />
        ))}
      </span>
      {voice.phase === "locked" ? (
        <span className="r-rec-lock">
          <Icon name="lock" size={11} stroke={2.4} />
          locked
        </span>
      ) : voice.phase === "holding" ? (
        <span className="r-meta">Slide up to lock</span>
      ) : null}
    </div>
  );
}

/** The locked recorder that replaces the composer's buttons. */
export function RecorderControls({ voice }: { voice: Voice }) {
  return (
    <div className="r-rec-controls">
      <button
        type="button"
        className="r-round r-danger-outline"
        aria-label="Discard the recording"
        onClick={voice.cancel}
      >
        <Icon name="trash" size={19} />
      </button>
      <span className="r-meta r-center r-grow">
        When you stop, the text lands in the field to edit; it is never sent on
        its own.
      </span>
      <button
        type="button"
        className="r-round r-big r-danger"
        aria-label="Stop the recording"
        onClick={() => void voice.finish()}
      >
        <Icon name="stop" size={18} />
      </button>
    </div>
  );
}
