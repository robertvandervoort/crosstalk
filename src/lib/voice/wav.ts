import type { AudioChunk } from "@/lib/providers/types";

/**
 * Reads one piece of streamed speech. The first piece is a WAV file with a header;
 * the ones after it are bare 16-bit PCM at the same rate.
 */
export function readAudioChunk(bytes: Buffer, sampleRate: number): AudioChunk {
  const isWav =
    bytes.length >= 12 &&
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WAVE";
  if (!isWav) return { sampleRate, pcm: bytes };

  let rate = sampleRate;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = bytes.toString("latin1", offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 8 <= bytes.length) rate = bytes.readUInt32LE(body + 4);
    if (id === "data") {
      // A streamed WAV cannot know its length, so the size field may be 0 or far too big.
      const end = size > 0 ? Math.min(body + size, bytes.length) : bytes.length;
      return { sampleRate: rate, pcm: bytes.subarray(body, end) };
    }
    offset = body + size + (size % 2);
  }
  return { sampleRate: rate, pcm: Buffer.alloc(0) };
}
