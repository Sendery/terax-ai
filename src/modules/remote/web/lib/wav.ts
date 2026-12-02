/**
 * Turns recorded audio into what the desktop's transcriber wants: mono,
 * 16 kHz, 16-bit PCM in a WAV container. Pure: the decoding is done by the
 * browser's AudioContext, this only mixes, resamples and encodes.
 */

export const TARGET_RATE = 16_000;

/** Averages the channels into one. */
export function mixToMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  if (channels.length === 1) return channels[0];
  const length = Math.min(...channels.map((c) => c.length));
  const out = new Float32Array(length);
  for (const channel of channels)
    for (let i = 0; i < length; i++) out[i] += channel[i] / channels.length;
  return out;
}

/**
 * Resamples by averaging the source samples each output sample covers when
 * going down (a cheap low-pass), and by linear interpolation when going up.
 */
export function resample(
  input: Float32Array,
  fromRate: number,
  toRate: number = TARGET_RATE,
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const length = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(length);
  if (ratio > 1) {
    for (let i = 0; i < length; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(
        input.length,
        Math.max(start + 1, Math.floor((i + 1) * ratio)),
      );
      let sum = 0;
      for (let j = start; j < end; j++) sum += input[j];
      out[i] = sum / (end - start);
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    const at = i * ratio;
    const left = Math.floor(at);
    const right = Math.min(input.length - 1, left + 1);
    const t = at - left;
    out[i] = input[left] * (1 - t) + input[right] * t;
  }
  return out;
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++)
    view.setUint8(offset + i, text.charCodeAt(i));
}

/** Mono 16-bit PCM WAV of samples in [-1, 1] (clipped outside). */
export function encodeWav(
  samples: Float32Array,
  sampleRate: number = TARGET_RATE,
): Uint8Array {
  const bytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + bytes);
  const view = new DataView(buffer);
  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, "data");
  view.setUint32(40, bytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      44 + i * 2,
      s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff),
      true,
    );
  }
  return new Uint8Array(buffer);
}

/** Decoded channels at any rate to the transcriber's WAV. */
export function toTranscriberWav(
  channels: readonly Float32Array[],
  sampleRate: number,
): Uint8Array {
  return encodeWav(resample(mixToMono(channels), sampleRate, TARGET_RATE));
}
