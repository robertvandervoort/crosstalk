import type { AudioChunk } from "@/lib/providers/types";

/**
 * Speech is made faster than it is played. This keeps track of how much of it the listener
 * still has to hear, so the next character does not start long before its turn to speak.
 */
export function createSpeechPacer(now: () => number = Date.now) {
  let endsAt = 0;
  return {
    add(chunk: AudioChunk) {
      const ms = (chunk.pcm.length / 2 / chunk.sampleRate) * 1000;
      endsAt = Math.max(endsAt, now()) + ms;
    },
    /** Waits until at most `leadMs` of speech is left to play, or until aborted. */
    async waitUntilLeft(leadMs: number, signal: AbortSignal): Promise<void> {
      const ms = endsAt - now() - leadMs;
      if (ms <= 0 || signal.aborted) return;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, ms);
        signal.addEventListener("abort", done);
      });
    },
  };
}
