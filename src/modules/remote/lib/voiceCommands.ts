import {
  fail,
  invalid,
  isUploadId,
  optionalString,
  payloadObject,
  type RemoteHandlers,
} from "./commandKit";
import type { RemoteSpeakResult, RemoteTranscribeResult } from "./protocol";

export const SPEAK_MAX_CHARS = 4000;
/** Rendering stops here so the answer beats the bridge's two-minute wait. */
export const SPEAK_BUDGET_MS = 90_000;
const VOICE_ID_MAX_CHARS = 128;

export type WavInfo = {
  /** The `fmt ` chunk body, compared byte for byte when joining clips. */
  fmt: Uint8Array;
  byteRate: number;
  dataOffset: number;
  dataLength: number;
};

function tag(bytes: Uint8Array, at: number): string {
  return String.fromCharCode(...bytes.subarray(at, at + 4));
}

/** Walks the RIFF chunks of a PCM WAV; null for anything else. */
export function wavInfo(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 12 || tag(bytes, 0) !== "RIFF" || tag(bytes, 8) !== "WAVE")
    return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fmt: Uint8Array | null = null;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const id = tag(bytes, at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt " && body + 16 <= bytes.length) {
      fmt = bytes.slice(body, body + size);
    } else if (id === "data") {
      if (!fmt || fmt.length < 16) return null;
      const byteRate = new DataView(fmt.buffer).getUint32(8, true);
      if (byteRate <= 0) return null;
      return {
        fmt,
        byteRate,
        dataOffset: body,
        dataLength: Math.min(size, bytes.length - body),
      };
    }
    at = body + size + (size % 2);
  }
  return null;
}

export function wavDurationMs(info: WavInfo): number {
  return Math.round((info.dataLength / info.byteRate) * 1000);
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** One WAV holding the clips' samples in order; they must share a format. */
export function concatWavs(clips: readonly Uint8Array[]): Uint8Array {
  const infos = clips.map((clip) => {
    const info = wavInfo(clip);
    if (!info)
      throw new Error("The speech engine returned audio that is not WAV");
    return info;
  });
  if (infos.length === 0) throw new Error("There is no audio to join");
  const fmt = infos[0].fmt;
  if (!infos.every((info) => sameBytes(info.fmt, fmt)))
    throw new Error("The clips do not share one audio format");
  const dataLength = infos.reduce((sum, info) => sum + info.dataLength, 0);
  const fmtPad = fmt.length % 2;
  const headerLength = 12 + 8 + fmt.length + fmtPad + 8;
  const out = new Uint8Array(headerLength + dataLength);
  const view = new DataView(out.buffer);
  const write = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i);
  };
  write(0, "RIFF");
  view.setUint32(4, out.length - 8, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, fmt.length, true);
  out.set(fmt, 20);
  const dataAt = 20 + fmt.length + fmtPad;
  write(dataAt, "data");
  view.setUint32(dataAt + 4, dataLength, true);
  let at = headerLength;
  clips.forEach((clip, i) => {
    const { dataOffset, dataLength: length } = infos[i];
    out.set(clip.subarray(dataOffset, dataOffset + length), at);
    at += length;
  });
  return out;
}

const LANGUAGE = /^(auto|[a-z]{2,3}(-[A-Za-z]{2,4})?)$/;

export function parseTranscribePayload(payload: unknown): {
  uploadId: string;
  language?: string;
} {
  const body = payloadObject(payload);
  if (!isUploadId(body.uploadId)) invalid("uploadId must be an upload id");
  const language = optionalString(body.language, "language", 16);
  if (language !== undefined && !LANGUAGE.test(language))
    invalid("language must be a language code or auto");
  return { uploadId: body.uploadId, language };
}

export function parseSpeakPayload(payload: unknown): {
  text: string;
  voiceId?: string;
} {
  const body = payloadObject(payload);
  if (typeof body.text !== "string") invalid("text must be a string");
  const text = body.text.trim();
  if (!text) invalid("text is empty");
  if (text.length > SPEAK_MAX_CHARS)
    invalid(`text is limited to ${SPEAK_MAX_CHARS} characters`);
  const voiceId = optionalString(body.voiceId, "voiceId", VOICE_ID_MAX_CHARS);
  return { text, voiceId };
}

export function isWav(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 12 && tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WAVE"
  );
}

export type Synthesizer = (text: string) => Promise<Uint8Array>;

export type VoiceDeps = {
  readUpload: (uploadId: string) => Promise<ArrayBuffer>;
  /** Local dictation, started when it is installed but stopped. */
  transcribe: (
    audio: ArrayBuffer,
    language?: string,
  ) => Promise<RemoteTranscribeResult>;
  /** The desktop's voice (or `voiceId`), ready to render without playing. */
  speaker: (voiceId?: string) => Promise<Synthesizer>;
  /** Engine-sized pieces of the text, in order. */
  split: (text: string) => Promise<string[]>;
  putMedia: (wav: Uint8Array) => Promise<string>;
  /** Lets an engine the phone woke stop again once idle. */
  idle: () => void;
  now: () => number;
};

export function createVoiceCommands(deps: VoiceDeps): RemoteHandlers {
  async function transcribe(payload: unknown): Promise<RemoteTranscribeResult> {
    const { uploadId, language } = parseTranscribePayload(payload);
    const audio = await deps.readUpload(uploadId);
    if (!isWav(new Uint8Array(audio, 0, Math.min(12, audio.byteLength))))
      fail("command_failed", "Send the recording as a WAV upload");
    return deps.transcribe(audio, language);
  }

  async function speak(payload: unknown): Promise<RemoteSpeakResult> {
    const { text, voiceId } = parseSpeakPayload(payload);
    const chunks = await deps.split(text);
    if (chunks.length === 0)
      fail("command_failed", "There is nothing to say in that text");
    const started = deps.now();
    try {
      const render = await deps.speaker(voiceId);
      const clips: Uint8Array[] = [];
      for (const chunk of chunks) {
        if (clips.length > 0 && deps.now() - started > SPEAK_BUDGET_MS) break;
        clips.push(await render(chunk));
      }
      const wav = clips.length === 1 ? clips[0] : concatWavs(clips);
      const info = wavInfo(wav);
      if (!info)
        fail(
          "command_failed",
          "The speech engine returned audio that is not WAV",
        );
      const mediaId = await deps.putMedia(wav);
      return {
        mediaId,
        durationMs: wavDurationMs(info),
        ...(clips.length < chunks.length ? { truncated: true } : {}),
      };
    } finally {
      deps.idle();
    }
  }

  return {
    "remote.voice.transcribe": transcribe,
    "remote.voice.speak": speak,
  };
}
