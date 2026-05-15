import type { EndpointAdapter } from "./types";

import { createOpenAICompatibleAdapter } from "./openai_compatible";

export function createOpenAIAdapter(params: {
  apiKey: string;
}): EndpointAdapter {
  return createOpenAICompatibleAdapter({
    baseUrl: "https://api.openai.com",
    apiKey: params.apiKey,
    includeUsageInStream: true,
  });
}


