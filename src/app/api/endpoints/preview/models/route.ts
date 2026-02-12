import type { ModelInfo } from "@/lib/providers/types";

import { createAnthropicAdapter } from "@/lib/providers/anthropic";
import { createOllamaAdapter } from "@/lib/providers/ollama";
import { createOpenAIAdapter } from "@/lib/providers/openai";
import { createOpenAICompatibleAdapter } from "@/lib/providers/openai_compatible";

export const runtime = "nodejs";

const PROVIDERS = [
  "OPENAI",
  "ANTHROPIC",
  "LM_STUDIO",
  "VLLM",
  "OPENAI_COMPATIBLE",
  "OLLAMA",
] as const;
type ProviderType = (typeof PROVIDERS)[number];

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const providerType = body.providerType as ProviderType;
  if (!PROVIDERS.includes(providerType)) {
    return Response.json(
      { error: `providerType must be one of: ${PROVIDERS.join(", ")}` },
      { status: 400 },
    );
  }

  const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : "";
  const apiKey = body.apiKey ? String(body.apiKey).trim() : "";

  if (
    providerType === "OPENAI_COMPATIBLE" ||
    providerType === "LM_STUDIO" ||
    providerType === "VLLM" ||
    providerType === "OLLAMA"
  ) {
    if (!baseUrl) {
      return Response.json(
        { error: "baseUrl is required for this providerType" },
        { status: 400 },
      );
    }
  }

  if (providerType === "OPENAI" || providerType === "ANTHROPIC") {
    if (!apiKey) {
      return Response.json(
        { error: "apiKey is required for this providerType" },
        { status: 400 },
      );
    }
  }

  try {
    let models: ModelInfo[] = [];
    switch (providerType) {
      case "OPENAI": {
        models = await createOpenAIAdapter({ apiKey }).listModels();
        break;
      }
      case "LM_STUDIO":
      case "VLLM":
      case "OPENAI_COMPATIBLE": {
        models = await createOpenAICompatibleAdapter({
          baseUrl,
          apiKey: apiKey || null,
        }).listModels();
        break;
      }
      case "ANTHROPIC": {
        models = await createAnthropicAdapter({ apiKey }).listModels();
        break;
      }
      case "OLLAMA": {
        models = await createOllamaAdapter({ baseUrl, apiKey: apiKey || null }).listModels();
        break;
      }
      default: {
        const exhaustive: never = providerType;
        throw new Error(`Unsupported providerType: ${exhaustive}`);
      }
    }

    return Response.json({ models });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list models";
    return Response.json({ error: message }, { status: 502 });
  }
}

