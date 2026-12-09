/**
 * One recording over a drawing on screen: it watches the scene for the
 * action log and the frames, records the microphone, and on finish writes
 * the GIF, the audio, the two key frames, the log and the manifest to the
 * recording's folder. Transcription happens afterwards, in the main window
 * (`transcribe.ts`), where dictation's engine and keys live.
 */

import { elementBounds } from "@/modules/sketch/lib/sceneInspect";
import type { SceneElement } from "@/modules/sketch/lib/sceneTypes";
import {
  type ActionLog,
  appendActions,
  diffScene,
  formatActionLog,
  pointerAction,
  type SceneSnapshot,
  snapshotScene,
  type ViewState,
  viewAction,
} from "@/modules/sketch/recording/lib/actions";
import {
  type AudioResult,
  RecordingAudio,
} from "@/modules/sketch/recording/lib/audio";
import { RecordingClock } from "@/modules/sketch/recording/lib/clock";
import {
  beginRecording,
  discardRecording,
  writeManifest,
  writeRecordingFile,
  writeRecordingText,
} from "@/modules/sketch/recording/lib/files";
import {
  FrameGrabber,
  frameHash,
  type TrailPoint,
} from "@/modules/sketch/recording/lib/frameCapture";
import {
  DEFAULT_FRAME_POLICY,
  decideFrame,
  type FramePolicy,
  type FrameScheduleState,
  initialScheduleState,
  markCaptured,
  markChanged,
} from "@/modules/sketch/recording/lib/frameSchedule";
import { GifStream } from "@/modules/sketch/recording/lib/gifStream";
import { fitSize } from "@/modules/sketch/recording/lib/gifTiming";
import {
  RECORDING_FILES,
  type RecordingManifest,
} from "@/modules/sketch/recording/lib/manifest";
import {
  captureStart,
  type StartScene,
} from "@/modules/sketch/recording/lib/restore";
import type {
  AppState,
  ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";

/** A recording stops by itself after ten minutes. */
export const MAX_RECORDING_MS = 10 * 60 * 1000;
const DIFF_DELAY_MS = 300;
const DIFF_MAX_WAIT_MS = 1000;
const TRAIL_MS = 1200;

export type AudioState = "starting" | "on" | "off";

export type LiveStatus = {
  elapsedMs: number;
  paused: boolean;
  audio: AudioState;
  /** Why there is no sound, once known. */
  audioNote?: string;
  level: number;
  frames: number;
};

export type FinishedRecording = {
  manifest: RecordingManifest;
  start: StartScene<SceneElement>;
  dir: string;
  /** The GIF, for the preview in the dialog. */
  gif: Uint8Array | null;
};

export type RecorderTarget = {
  api: ExcalidrawImperativeAPI;
  /** The element Excalidraw renders into. */
  container: HTMLElement;
  sketchId: string;
  title: string;
};

function sceneElements(api: ExcalidrawImperativeAPI): SceneElement[] {
  return api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
}

function viewOf(appState: AppState): ViewState {
  return {
    scrollX: appState.scrollX,
    scrollY: appState.scrollY,
    zoom: appState.zoom.value,
  };
}

function signatureOf(
  elements: readonly { version: number }[],
  appState: AppState,
): string {
  let hash = elements.length;
  for (const element of elements)
    hash = (Math.imul(hash, 31) + element.version) | 0;
  return [
    hash,
    Math.round(appState.scrollX),
    Math.round(appState.scrollY),
    appState.zoom.value.toFixed(3),
    appState.width,
    appState.height,
    Object.keys(appState.selectedElementIds).join(","),
    appState.editingTextElement?.id ?? "",
  ].join(":");
}

/** Excalidraw's own font families (Latin faces), as it registers them. */
const DRAWING_FONTS = [
  "Excalifont",
  "Nunito",
  "Lilita One",
  "Comic Shanns",
  "Liberation Sans",
  "Virgil",
  "Cascadia",
];

/**
 * Loads the drawing fonts up front. Excalidraw loads a font when text first
 * uses it and shows a fallback meanwhile, so text added while recording
 * could otherwise sit in the fallback font across several frames.
 */
function preloadDrawingFonts(): void {
  if (typeof document === "undefined" || !document.fonts) return;
  for (const family of DRAWING_FONTS)
    void document.fonts
      .load(`20px "${family}"`, "AaBb09")
      .catch(() => undefined);
}

function microphoneNote(error: unknown): string {
  if (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "SecurityError")
  )
    return "Recorded without sound: microphone access was refused. Allow Terax in System Settings, Privacy & Security, Microphone.";
  if (error instanceof DOMException && error.name === "NotFoundError")
    return "Recorded without sound: no microphone was found.";
  return `Recorded without sound: the microphone could not be opened${error instanceof Error && error.message ? ` (${error.message})` : ""}.`;
}

export class RecordingSession {
  readonly id: string;
  readonly dir: string;
  private readonly target: RecorderTarget;
  private readonly clock = new RecordingClock();
  private readonly startedAt = new Date();
  private readonly start: StartScene<SceneElement>;
  private readonly grabber: FrameGrabber;
  private readonly gif: GifStream;
  private readonly audio: RecordingAudio | null;
  private audioState: AudioState;
  private audioNote: string | undefined;
  private schedule: FrameScheduleState = initialScheduleState();
  private frameTimer: ReturnType<typeof setTimeout> | null = null;
  private diffTimer: ReturnType<typeof setTimeout> | null = null;
  private diffDueBy: number | null = null;
  private snapshot: SceneSnapshot;
  private view: ViewState;
  private signature = "";
  private readonly log: ActionLog = { actions: [], dropped: 0 };
  private trail: (TrailPoint & { t: number })[] = [];
  private lastHash: number | null = null;
  private firstFrame: ImageData | null = null;
  private lastFrame: ImageData | null = null;
  private readonly cleanups: (() => void)[] = [];
  private stopped = false;
  private finishing: Promise<FinishedRecording> | null = null;

  private constructor(
    target: RecorderTarget,
    folder: { id: string; dir: string },
  ) {
    this.target = target;
    this.id = folder.id;
    this.dir = folder.dir;
    const { api } = target;
    const appState = api.getAppState();
    const elements = sceneElements(api);
    this.start = captureStart(
      elements,
      api.getFiles() as unknown as Record<string, unknown>,
      appState as unknown as Record<string, unknown>,
    );
    this.snapshot = snapshotScene(elements);
    this.view = viewOf(appState);
    const size = fitSize(appState.width, appState.height);
    this.grabber = new FrameGrabber(size.width, size.height);
    this.gif = new GifStream(size.width, size.height);
    this.audio = RecordingAudio.supported()
      ? new RecordingAudio(this.clock, MAX_RECORDING_MS)
      : null;
    this.audioState = this.audio ? "starting" : "off";
    if (!this.audio)
      this.audioNote =
        "Recorded without sound: this window cannot record audio.";
  }

  /** Starts recording the drawing on screen. */
  static async begin(target: RecorderTarget): Promise<RecordingSession> {
    const folder = await beginRecording();
    let session: RecordingSession;
    try {
      session = new RecordingSession(target, folder);
    } catch (error) {
      await discardRecording(folder.id).catch(() => undefined);
      throw error;
    }
    preloadDrawingFonts();
    session.listen();
    session.poke();
    session.openMicrophone();
    return session;
  }

  status(): LiveStatus {
    return {
      elapsedMs: this.clock.elapsed(),
      paused: this.clock.paused,
      audio: this.audioState,
      audioNote: this.audioNote,
      level: this.audio && this.audioState === "on" ? this.audio.level() : 0,
      frames: this.gif.frames,
    };
  }

  pause(): void {
    if (this.stopped || this.clock.paused) return;
    this.runDiff();
    this.clock.pause();
    this.audio?.pause();
    this.clearTimers();
  }

  resume(): void {
    if (this.stopped || !this.clock.paused) return;
    this.clock.resume();
    this.audio?.resume();
    // Whatever changed during the pause shows in the next frame, not the log.
    const elements = sceneElements(this.target.api);
    this.snapshot = snapshotScene(elements);
    this.view = viewOf(this.target.api.getAppState());
    this.schedule = markChanged(this.schedule, this.clock.elapsed());
    this.poke();
  }

  private openMicrophone(): void {
    const audio = this.audio;
    if (!audio) return;
    audio.start().then(
      () => {
        if (this.stopped) return;
        this.audioState = "on";
      },
      (error: unknown) => {
        this.audioState = "off";
        this.audioNote = microphoneNote(error);
      },
    );
  }

  private listen(): void {
    const { api, container } = this.target;
    this.cleanups.push(
      api.onChange((elements, appState) =>
        this.onScene(elements as unknown as { version: number }[], appState),
      ),
    );
    const onMove = (event: PointerEvent) => this.onPointer(event, false);
    const onUp = (event: PointerEvent) => this.onPointer(event, true);
    container.addEventListener("pointermove", onMove, true);
    container.addEventListener("pointerup", onUp, true);
    this.cleanups.push(() => {
      container.removeEventListener("pointermove", onMove, true);
      container.removeEventListener("pointerup", onUp, true);
    });
  }

  private onScene(
    elements: readonly { version: number }[],
    appState: AppState,
  ): void {
    if (this.stopped || this.clock.paused) return;
    const signature = signatureOf(elements, appState);
    if (signature === this.signature) return;
    this.signature = signature;
    const now = this.clock.elapsed();
    this.schedule = markChanged(this.schedule, now);
    this.poke();
    this.diffDueBy ??= now + DIFF_MAX_WAIT_MS;
    if (this.diffTimer) clearTimeout(this.diffTimer);
    const wait = Math.max(0, Math.min(DIFF_DELAY_MS, this.diffDueBy - now));
    this.diffTimer = setTimeout(() => this.runDiff(), wait);
  }

  private runDiff(): void {
    if (this.diffTimer) clearTimeout(this.diffTimer);
    this.diffTimer = null;
    this.diffDueBy = null;
    const t = this.clock.elapsed();
    const { actions, next } = diffScene(
      this.snapshot,
      sceneElements(this.target.api),
      t,
    );
    this.snapshot = next;
    const view = viewOf(this.target.api.getAppState());
    const moved = viewAction(this.view, view, t);
    if (moved) this.view = view;
    appendActions(this.log, moved ? [...actions, moved] : actions);
  }

  private onPointer(event: PointerEvent, up: boolean): void {
    if (this.stopped || this.clock.paused) return;
    const appState = this.target.api.getAppState();
    if (appState.activeTool.type !== "laser") return;
    if (!up && !(event.buttons & 1)) return;
    const base = this.target.container.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    );
    const rect = base?.getBoundingClientRect();
    if (!rect) return;
    const t = this.clock.elapsed();
    this.trail.push({
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      t,
    });
    this.trail = this.trail.filter((point) => t - point.t <= TRAIL_MS);
    this.schedule = markChanged(this.schedule, t);
    this.poke();
    if (up) this.logPointer(event, appState);
  }

  private pointedLabels(points: readonly { x: number; y: number }[]): string[] {
    const elements =
      this.target.api.getSceneElements() as unknown as SceneElement[];
    const labels: string[] = [];
    for (const point of points) {
      for (let i = elements.length - 1; i >= 0; i--) {
        const element = elements[i];
        const box = elementBounds(element);
        if (
          point.x < box.x ||
          point.y < box.y ||
          point.x > box.x + box.width ||
          point.y > box.y + box.height
        )
          continue;
        const id = element.containerId ?? element.id;
        const label = this.snapshot.get(id)?.label;
        if (label) {
          labels.push(label);
          break;
        }
      }
    }
    return labels;
  }

  private logPointer(event: PointerEvent, appState: AppState): void {
    const zoom = appState.zoom.value;
    const toScene = (clientX: number, clientY: number) => ({
      x: (clientX - appState.offsetLeft) / zoom - appState.scrollX,
      y: (clientY - appState.offsetTop) / zoom - appState.scrollY,
    });
    const base = this.target.container.querySelector<HTMLCanvasElement>(
      "canvas.excalidraw__canvas.static",
    );
    const rect = base?.getBoundingClientRect();
    const stroke = rect
      ? this.trail.map((point) =>
          toScene(point.x + rect.left, point.y + rect.top),
        )
      : [toScene(event.clientX, event.clientY)];
    const step = Math.max(1, Math.floor(stroke.length / 40));
    const sampled = stroke.filter((_, i) => i % step === 0);
    appendActions(this.log, [
      pointerAction(this.pointedLabels(sampled), this.clock.elapsed()),
    ]);
  }

  /** Takes a frame now or sets a timer for when one is due. */
  private poke(): void {
    if (this.stopped || this.clock.paused) return;
    if (this.frameTimer) clearTimeout(this.frameTimer);
    this.frameTimer = null;
    const now = this.clock.elapsed();
    const budget = this.gif.budget();
    if (budget === "full") return;
    const policy: FramePolicy =
      budget === "sparse"
        ? {
            ...DEFAULT_FRAME_POLICY,
            minGapMs: DEFAULT_FRAME_POLICY.minGapMs * 2,
          }
        : DEFAULT_FRAME_POLICY;
    const decision = decideFrame(this.schedule, now, policy);
    if (decision.capture) {
      this.capture(now);
      this.poke();
      return;
    }
    if (decision.wakeAt !== null)
      this.frameTimer = setTimeout(
        () => this.poke(),
        Math.max(16, decision.wakeAt - now),
      );
  }

  private capture(now: number): void {
    this.schedule = markCaptured(this.schedule, now);
    const { api, container } = this.target;
    const appState = api.getAppState();
    // The container is Excalidraw's root, which carries the theme class itself.
    const dark =
      container.classList.contains("theme--dark") ||
      !!container.querySelector(".excalidraw.theme--dark");
    const trail = this.trail.filter((point) => now - point.t <= TRAIL_MS);
    let frame: ImageData | null;
    try {
      frame = this.grabber.grab(
        container,
        appState.viewBackgroundColor,
        dark,
        trail,
      );
    } catch (error) {
      console.warn("sketch.recording frame", error);
      return;
    }
    if (!frame) return;
    const hash = frameHash(frame.data);
    // The same picture again: the frame on show simply lasts longer.
    if (hash === this.lastHash) return;
    this.lastHash = hash;
    this.firstFrame ??= frame;
    this.lastFrame = frame;
    this.gif.push(frame.data, now);
  }

  private clearTimers(): void {
    if (this.frameTimer) clearTimeout(this.frameTimer);
    this.frameTimer = null;
  }

  private stopWatching(): void {
    this.stopped = true;
    this.clearTimers();
    if (this.diffTimer) clearTimeout(this.diffTimer);
    this.diffTimer = null;
    for (const cleanup of this.cleanups.splice(0)) cleanup();
  }

  /** Stops recording and writes every file; the transcript is left pending when there is speech. */
  finish(): Promise<FinishedRecording> {
    // Stop and the drawing going away can both ask; they share one result.
    this.finishing ??= this.writeFiles();
    return this.finishing;
  }

  private async writeFiles(): Promise<FinishedRecording> {
    if (this.stopped) throw new Error("The recording has already stopped");
    if (!this.clock.paused) {
      this.runDiff();
      this.capture(this.clock.elapsed());
    }
    const endMs = this.clock.elapsed();
    this.stopWatching();
    let audio: AudioResult | null = null;
    try {
      audio = this.audio?.stop() ?? null;
    } catch (error) {
      this.audioNote = microphoneNote(error);
    }
    if (!audio && !this.audioNote)
      this.audioNote = "Recorded without sound: the microphone gave no audio.";
    const gif = this.gif.finish(endMs);
    const writes: Promise<unknown>[] = [];
    if (gif) writes.push(writeRecordingFile(this.id, RECORDING_FILES.gif, gif));
    if (audio)
      writes.push(
        writeRecordingFile(this.id, RECORDING_FILES.audio, audio.wav),
      );
    if (this.firstFrame)
      writes.push(
        this.grabber
          .png(this.firstFrame)
          .then((png) =>
            writeRecordingFile(this.id, RECORDING_FILES.first, png),
          ),
      );
    // One canvas draws both PNGs: the first must be read out before the last is put in.
    await Promise.all(writes);
    if (this.lastFrame)
      await writeRecordingFile(
        this.id,
        RECORDING_FILES.last,
        await this.grabber.png(this.lastFrame),
      );
    await writeRecordingText(
      this.id,
      RECORDING_FILES.actions,
      `${JSON.stringify(this.log, null, 1)}\n`,
    );
    await writeRecordingText(
      this.id,
      RECORDING_FILES.actionsText,
      formatActionLog(this.log),
    );
    const speech = audio?.segments.length ?? 0;
    const manifest: RecordingManifest = {
      version: 1,
      status: "ready",
      id: this.id,
      sketchId: this.target.sketchId,
      title: this.target.title,
      startedAt: this.startedAt.toISOString(),
      durationMs: Math.round(endMs),
      gif: gif
        ? {
            frames: this.gif.frames,
            width: this.gif.width,
            height: this.gif.height,
            bytes: gif.length,
          }
        : null,
      frameTimes: this.gif.frameTimes.map(Math.round),
      audio: audio
        ? {
            durationMs: Math.round(audio.durationMs),
            startMs: Math.round(audio.startMs),
            sampleRate: 16_000,
          }
        : null,
      ...(audio ? {} : { audioNote: this.audioNote }),
      segments: (audio?.segments ?? []).map((segment) => ({
        startMs: Math.round(segment.startMs),
        endMs: Math.round(segment.endMs),
      })),
      transcript: { state: speech ? "pending" : "none" },
      actions: { count: this.log.actions.length, dropped: this.log.dropped },
      changes: null,
      sentTo: [],
    };
    await writeManifest(manifest);
    return { manifest, start: this.start, dir: this.dir, gif };
  }

  /** Stops recording and deletes everything it wrote, once any write in progress is done. */
  async discard(): Promise<void> {
    if (!this.stopped) this.stopWatching();
    await this.finishing?.catch(() => undefined);
    this.audio?.cancel();
    await discardRecording(this.id);
  }
}
