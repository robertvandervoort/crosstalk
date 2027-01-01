/** The speakers built into Qwen3-Omni. Its server takes these names in lower case. */
export const VOICES = ["ethan", "chelsie", "aiden"] as const;

export type Voice = (typeof VOICES)[number];

export function voiceLabel(voice: string): string {
  return voice.charAt(0).toUpperCase() + voice.slice(1);
}

/** Reads a voice from a request body. Anything that is not a known voice means "text only". */
export function readVoice(value: unknown): Voice | null {
  return VOICES.find((v) => v === value) ?? null;
}

export const SPOKEN_REPLY_INSTRUCTIONS = [
  "Your reply is spoken aloud, exactly as you write it.",
  "Write only the words to be said, in plain sentences.",
  "Do not use markdown, lists, headings, emoji, links or stage directions.",
  // Qwen3-Omni often garbles digits such as "1:37 PM" and says words correctly.
  // The example must not be a time or a date: the model has copied one as its answer.
  "Write every number, time and date as words, never as digits: three hundred and five, not 305.",
].join(" ");
