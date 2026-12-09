/**
 * The recording's sound: the dictation recorder's microphone capture (same
 * device, same processing, 16 kHz mono), kept whole for the WAV and cut at
 * pauses by the dictation segmenter so the transcript can be placed on the
 * recording's timeline.
 */
import type { RecordingClock } from "@/modules/sketch/recording/lib/clock";
import type { SpeechSegment } from "@/modules/sketch/recording/lib/transcript";
import { toInt16, wavFromChunks } from "@/modules/sketch/recording/lib/wav";
import { DictationRecorder } from "@/modules/stt/lib/recorder";
import { Segmenter, STT_SAMPLE_RATE } from "@/modules/stt/lib/segmenter";

export type AudioResult = {
  wav: Uint8Array;
  /** Recording time of the first sample. */
  startMs: number;
  durationMs: number;
  segments: SpeechSegment[];
};

export class RecordingAudio {
  private readonly clock: RecordingClock;
  private readonly maxSamples: number;
  private readonly recorder: DictationRecorder;
  private readonly segmenter: Segmenter;
  private readonly chunks: Int16Array[] = [];
  private readonly segments: SpeechSegment[] = [];
  private samples = 0;
  private startMs: number | null = null;
  private paused = false;
  private done = false;

  constructor(clock: RecordingClock, maxMs: number) {
    this.clock = clock;
    this.maxSamples = Math.ceil((maxMs / 1000) * STT_SAMPLE_RATE);
    this.segmenter = new Segmenter((pcm, start) => {
      const startMs = this.timeOf(start);
      this.segments.push({
        startMs,
        endMs: startMs + (pcm.length / STT_SAMPLE_RATE) * 1000,
      });
    });
    this.recorder = new DictationRecorder({
      // Segments are cut here instead, so pauses can leave samples out.
      onSegment: () => undefined,
      onPcm: (pcm) => this.take(pcm),
    });
  }

  static supported(): boolean {
    return DictationRecorder.supported();
  }

  /** Opens the microphone; rejects when it is missing or access is refused. */
  start(): Promise<void> {
    return this.recorder.start();
  }

  /** 0..1 loudness for the meter; 0 while paused. */
  level(): number {
    return this.paused || this.done ? 0 : this.recorder.level;
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  private timeOf(sample: number): number {
    return (this.startMs ?? 0) + (sample / STT_SAMPLE_RATE) * 1000;
  }

  private take(pcm: Float32Array): void {
    if (this.paused || this.done || this.samples >= this.maxSamples) return;
    this.startMs ??= this.clock.elapsed();
    const room = this.maxSamples - this.samples;
    const kept = pcm.length > room ? pcm.subarray(0, room) : pcm;
    this.chunks.push(toInt16(kept));
    this.samples += kept.length;
    this.segmenter.push(kept);
  }

  /** Closes the microphone and hands out the take; null when nothing was captured. */
  stop(): AudioResult | null {
    if (!this.done) {
      this.done = true;
      this.recorder.stop();
      this.segmenter.flush();
    }
    if (!this.samples || this.startMs === null) return null;
    return {
      wav: wavFromChunks(this.chunks, STT_SAMPLE_RATE),
      startMs: this.startMs,
      durationMs: (this.samples / STT_SAMPLE_RATE) * 1000,
      segments: [...this.segments],
    };
  }

  /** Closes the microphone and drops the take. */
  cancel(): void {
    this.done = true;
    this.recorder.cancel();
    this.chunks.length = 0;
  }
}
