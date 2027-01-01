/** The shortest context an agent can be given. */
export const MIN_CONTEXT_TOKENS = 2048;
/** The shortest response limit an agent can be given. */
export const MIN_RESPONSE_TOKENS = 64;

/** Response limit of an agent that has none of its own. */
const DEFAULT_RESPONSE_TOKENS = 4096;

export type TokenLimits = {
  /** Context and response limit in use, or null when neither the agent nor the server gives one. */
  contextWindowTokens: number | null;
  maxResponseTokens: number | null;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.floor(value)));
}

/** Turns a setting into a usable number. Empty, zero and nonsense mean "not set". */
export function readTokens(value: unknown): number | null {
  const n = value === null || value === "" ? NaN : Number(value);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

/** Keeps an agent's own context limit between the minimum and what its model can take. */
export function clampContext(own: number | null, modelMax: number | null): number | null {
  if (own === null) return null;
  const max = modelMax ?? Number.MAX_SAFE_INTEGER;
  return clamp(own, Math.min(MIN_CONTEXT_TOKENS, max), max);
}

/** A reply gets at most half of the context, so that there is room for the chat it answers. */
export function maxResponseFor(context: number): number {
  return Math.floor(context / 2);
}

export function clampResponse(own: number | null, context: number | null): number | null {
  if (own === null) return null;
  return clamp(own, MIN_RESPONSE_TOKENS, context === null ? Number.MAX_SAFE_INTEGER : maxResponseFor(context));
}

/** The limits a reply is written with. An agent without limits of its own gets the model's maximum. */
export function effectiveLimits(own: TokenLimits, modelMax: number | null): TokenLimits {
  const context = clampContext(own.contextWindowTokens, modelMax) ?? modelMax;
  const response =
    clampResponse(own.maxResponseTokens, context) ??
    (context === null ? null : Math.min(DEFAULT_RESPONSE_TOKENS, Math.floor(context / 4)));
  return { contextWindowTokens: context, maxResponseTokens: response };
}

/** Reads one model's maximum from what is stored with its endpoint. */
export function storedModelContext(stored: unknown, model: string | null | undefined): number | null {
  if (!model || !stored || typeof stored !== "object") return null;
  return readTokens((stored as Record<string, unknown>)[model]);
}
