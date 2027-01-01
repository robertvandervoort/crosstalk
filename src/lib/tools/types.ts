/** A tool as it is described to a model. */
export type ToolDefinition = {
  name: string;
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>;
};

export type Tool = ToolDefinition & {
  /** Returns the result as text for the model. Throws with a message the model can act on. */
  run: (args: Record<string, unknown>, signal?: AbortSignal) => Promise<string>;
};

/** A model's request to use a tool. */
export type ToolCall = { id: string; name: string; arguments: Record<string, unknown> };

/** A finished tool use, as saved with the reply and shown in the chat. */
export type ToolRecord = {
  name: string;
  arguments: Record<string, unknown>;
  result: string;
  ok: boolean;
};

export function readToolRecords(value: unknown): ToolRecord[] {
  return Array.isArray(value) ? (value as ToolRecord[]) : [];
}
