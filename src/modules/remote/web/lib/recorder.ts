import { toTranscriberWav } from "@/modules/remote/web/lib/wav";

export type Recorder = {
  /** Stops and returns the take as mono 16 kHz 16-bit WAV. */
  stop: () => Promise<Uint8Array>;
  cancel: () => void;
  /** Loudness right now, 0 to 1, for the waveform. */
  level: () => number;
};

type AudioContextClass = typeof AudioContext;

function audioContextClass(): AudioContextClass | null {
  const w = window as Window & { webkitAudioContext?: AudioContextClass };
  return window.AudioContext ?? w.webkitAudioContext ?? null;
}

export function canRecord(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined" &&
    audioContextClass() !== null
  );
}

/**
 * Records from the microphone. The WebView's MediaRecorder gives a
 * compressed container (WebM or MP4); once stopped, the browser decodes it
 * and the page re-encodes it as the WAV the desktop transcribes.
 */
export async function startRecorder(): Promise<Recorder> {
  const Context = audioContextClass();
  if (!Context || !canRecord())
    throw new Error("This browser cannot record audio");
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  const context = new Context();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  const source = context.createMediaStreamSource(stream);
  source.connect(analyser);
  const samples = new Uint8Array(analyser.fftSize);

  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.addEventListener("dataavailable", (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  });
  recorder.start(250);

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const track of stream.getTracks()) track.stop();
    source.disconnect();
    void context.close().catch(() => {});
  };

  return {
    level() {
      if (closed) return 0;
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (const value of samples) peak = Math.max(peak, Math.abs(value - 128));
      return Math.min(1, peak / 100);
    },
    cancel() {
      if (recorder.state !== "inactive") recorder.stop();
      close();
    },
    async stop() {
      const stopped = new Promise<void>((resolve) =>
        recorder.addEventListener("stop", () => resolve(), { once: true }),
      );
      if (recorder.state !== "inactive") recorder.stop();
      await stopped;
      close();
      const blob = new Blob(chunks, { type: recorder.mimeType });
      const decoder = new Context();
      try {
        const decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
        const channels: Float32Array[] = [];
        for (let i = 0; i < decoded.numberOfChannels; i++)
          channels.push(decoded.getChannelData(i));
        return toTranscriberWav(channels, decoded.sampleRate);
      } finally {
        void decoder.close().catch(() => {});
      }
    },
  };
}
