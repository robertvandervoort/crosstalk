import type { ProviderType } from "./types";

export function providerLabel(p: ProviderType): string {
  switch (p) {
    case "OPENAI":
      return "OpenAI";
    case "ANTHROPIC":
      return "Anthropic (Claude)";
    case "LM_STUDIO":
      return "LM Studio (OpenAI-compatible)";
    case "VLLM":
      return "vLLM (OpenAI-compatible)";
    case "OPENAI_COMPATIBLE":
      return "Other OpenAI-compatible";
    case "OLLAMA":
      return "Ollama";
    default:
      return p;
  }
}

export function clampNumber(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function formatTemperature(n: number): string {
  return clampNumber(n, 0, 2).toFixed(2);
}

export function temperaturePersona(temp: number): string {
  if (temp <= 0.3) return "The Librarian";
  if (temp <= 0.7) return "The Professional";
  if (temp <= 1.1) return "The Artist";
  if (temp <= 1.5) return "The Dreamer";
  return "Acid Trip";
}

export function firstWordSortKey(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  const first = trimmed.split(/\s+/)[0] ?? "";
  return first.toLocaleLowerCase();
}

export function compareByFirstWord(a: string, b: string): number {
  const ak = firstWordSortKey(a);
  const bk = firstWordSortKey(b);
  const primary = ak.localeCompare(bk, undefined, { sensitivity: "base" });
  if (primary !== 0) return primary;

  const secondary = String(a ?? "").localeCompare(String(b ?? ""), undefined, {
    sensitivity: "base",
  });
  if (secondary !== 0) return secondary;

  return 0;
}

