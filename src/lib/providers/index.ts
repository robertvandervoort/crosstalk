import type { Endpoint } from "@prisma/client";

import type { ChatMessage, EndpointAdapter } from "./types";

import { createAnthropicAdapter } from "./anthropic";
import { createOllamaAdapter } from "./ollama";
import { createOpenAIAdapter } from "./openai";
import { createOpenAICompatibleAdapter } from "./openai_compatible";

export function withSystemPrompt(
  messages: ChatMessage[],
  systemPrompt: string,
): ChatMessage[] {
  const prompt = systemPrompt.trim();
  if (!prompt) return messages;

  // Ensure system prompt is first message.
  const stripped = messages.filter((m) => m.role !== "system");
  return [{ role: "system", content: prompt }, ...stripped];
}

export function createAdapterForEndpoint(params: {
  endpoint: Endpoint;
  apiKey: string | null;
}): EndpointAdapter {
  const { endpoint, apiKey } = params;

  switch (endpoint.providerType) {
    case "OPENAI": {
      if (!apiKey) throw new Error("OpenAI endpoint requires an API key");
      return createOpenAIAdapter({ apiKey });
    }
    case "LM_STUDIO":
    case "VLLM":
    case "OPENAI_COMPATIBLE": {
      if (!endpoint.baseUrl)
        throw new Error("OpenAI-compatible endpoint requires a baseUrl");
      return createOpenAICompatibleAdapter({
        baseUrl: endpoint.baseUrl,
        apiKey,
        requestTextOnly: endpoint.providerType === "VLLM",
      });
    }
    case "ANTHROPIC": {
      if (!apiKey) throw new Error("Anthropic endpoint requires an API key");
      return createAnthropicAdapter({ apiKey });
    }
    case "OLLAMA": {
      if (!endpoint.baseUrl) throw new Error("Ollama endpoint requires a baseUrl");
      return createOllamaAdapter({ baseUrl: endpoint.baseUrl, apiKey });
    }
    default: {
      const exhaustive: never = endpoint.providerType;
      throw new Error(`Unsupported providerType: ${exhaustive}`);
    }
  }
}


