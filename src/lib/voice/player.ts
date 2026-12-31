import { decodePcm16 } from "./pcm";

/** Plays pieces of speech one after the other, in the order they arrive. */
export class SpeechPlayer {
  private context: AudioContext | null = null;
  private playing = new Set<AudioBufferSourceNode>();
  private nextAt = 0;

  /** `onSpeaking` is told when sound starts and when it has all been played or stopped. */
  constructor(private onSpeaking: (speaking: boolean) => void) {}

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
    source.onended = () => {
      this.playing.delete(source);
      if (this.playing.size === 0) this.onSpeaking(false);
    };
    // The first pieces of a reply arrive about 0.2 s slower than they play. Starting a
    // little late hides that pause.
    if (this.nextAt < context.currentTime) this.nextAt = context.currentTime + 0.4;
    source.start(this.nextAt);
    this.nextAt += buffer.duration;
    this.playing.add(source);
    this.onSpeaking(true);
  }

  /** Goes quiet at once and drops everything still waiting to be played. */
  stop() {
    for (const source of this.playing) {
      source.onended = null;
      source.stop();
    }
    this.playing.clear();
    this.nextAt = 0;
    this.onSpeaking(false);
  }
}
