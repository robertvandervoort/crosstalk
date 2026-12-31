import { decodePcm16 } from "./pcm";

/** Plays pieces of speech one after the other, in the order they arrive. */
export class SpeechPlayer {
  private context: AudioContext | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private nextAt = 0;

  /** Browsers only allow sound after a click, so call this from one. */
  unlock() {
    this.context ??= new AudioContext({ sampleRate: 24000 });
    if (this.context.state === "suspended") void this.context.resume();
  }

  enqueue(base64: string, sampleRate: number) {
    this.unlock();
    const context = this.context!;
    const samples = decodePcm16(base64);
    if (samples.length === 0) return;
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.onended = () => this.playing.delete(source);
    // A short lead after silence covers small delays between the first pieces.
    if (this.nextAt < context.currentTime) this.nextAt = context.currentTime + 0.15;
    source.start(this.nextAt);
    this.nextAt += buffer.duration;
    this.playing.add(source);
  }

  /** Goes quiet at once and drops everything still waiting to be played. */
  stop() {
    for (const source of this.playing) {
      source.onended = null;
      source.stop();
    }
    this.playing.clear();
    this.nextAt = 0;
  }
}
