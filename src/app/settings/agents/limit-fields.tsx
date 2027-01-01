"use client";

import {
  effectiveLimits,
  maxResponseFor,
  MIN_CONTEXT_TOKENS,
  MIN_RESPONSE_TOKENS,
  readTokens,
} from "@/lib/llm/limits";

type FieldProps = {
  /** The model's longest context, or null when the server does not say. */
  modelMax: number | null;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
};

function TokensField(
  props: Omit<FieldProps, "modelMax"> & {
    label: string;
    placeholder: string;
    min: number;
    max?: number;
    hint: string;
  },
) {
  return (
    <label className="grid content-start gap-1 text-sm">
      <span className="text-ink/80">{props.label}</span>
      <input
        type="number"
        min={props.min}
        max={props.max}
        className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
        value={props.value}
        placeholder={props.placeholder}
        onChange={(e) => props.onChange(e.target.value)}
        onBlur={props.onBlur}
      />
      <span className="text-xs text-ink-faint">{props.hint}</span>
    </label>
  );
}

export function ContextField({ modelMax, ...field }: FieldProps) {
  const min = Math.min(MIN_CONTEXT_TOKENS, modelMax ?? MIN_CONTEXT_TOKENS);
  return (
    <TokensField
      {...field}
      label="Context window (tokens)"
      placeholder={modelMax ? String(modelMax) : "(model's maximum)"}
      min={min}
      max={modelMax ?? undefined}
      hint={
        modelMax
          ? `${min} to ${modelMax}, this model's maximum. Empty uses the maximum.`
          : "Empty uses the model's maximum, when its server says what that is."
      }
    />
  );
}

export function ResponseField({ modelMax, ownContext, ...field }: FieldProps & { ownContext: string }) {
  const inUse = effectiveLimits(
    { contextWindowTokens: readTokens(ownContext), maxResponseTokens: null },
    modelMax,
  );
  const max = inUse.contextWindowTokens ? maxResponseFor(inUse.contextWindowTokens) : undefined;
  return (
    <TokensField
      {...field}
      label="Response limit (tokens)"
      placeholder={inUse.maxResponseTokens ? String(inUse.maxResponseTokens) : "(optional)"}
      min={MIN_RESPONSE_TOKENS}
      max={max}
      hint={
        max
          ? `${MIN_RESPONSE_TOKENS} to ${max}, half of the context. Empty uses ${inUse.maxResponseTokens}.`
          : "How long a reply can get."
      }
    />
  );
}
