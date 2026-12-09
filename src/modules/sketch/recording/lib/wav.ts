/**
 * The recording's audio as 16-bit mono WAV: kept as 16-bit chunks while
 * recording (half the memory of floats), written once at the end, and read
 * back by the window that transcribes it.
 */

const HEADER_BYTES = 44;

export function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

export function wavFromChunks(
  chunks: readonly Int16Array[],
  sampleRate: number,
): Uint8Array {
  const samples = chunks.reduce((n, chunk) => n + chunk.length, 0);
  const dataLength = samples * 2;
  const bytes = new Uint8Array(HEADER_BYTES + dataLength);
  const view = new DataView(bytes.buffer);
  const tag = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++)
      view.setUint8(offset + i, text.charCodeAt(i));
  };
  tag(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = HEADER_BYTES;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      view.setInt16(offset, chunk[i], true);
      offset += 2;
    }
  }
  return bytes;
}

/** Reads 16-bit mono PCM WAV, the only shape a recording writes. */
export function readWav16(bytes: Uint8Array): {
  sampleRate: number;
  samples: Float32Array;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (offset: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (bytes.length < HEADER_BYTES || tag(0) !== "RIFF" || tag(8) !== "WAVE")
    throw new Error("The audio is not a WAV file");
  let offset = 12;
  let sampleRate = 0;
  let format = 0;
  let channels = 0;
  let bits = 0;
  while (offset + 8 <= bytes.length) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === "fmt " && size >= 16) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (format !== 1 || channels !== 1 || bits !== 16 || !sampleRate)
        throw new Error("The audio is not 16-bit mono PCM");
      const count = Math.floor(Math.min(size, bytes.length - body) / 2);
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i++)
        samples[i] = view.getInt16(body + i * 2, true) / 0x8000;
      return { sampleRate, samples };
    }
    offset = body + size + (size % 2);
  }
  throw new Error("The WAV file has no audio data");
}
