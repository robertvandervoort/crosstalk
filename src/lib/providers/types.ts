export type ChatRole = "system" | "user" | "assistant";

export type ChatMessage = {
  role: ChatRole;
  content: string;
};

export type ModelInfo = {
  id: string;
  label?: string;
};

export type StreamChatParams = {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type StreamChatUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
};

export type StreamChatResult = {
  usage?: StreamChatUsage;
  finishReason?: string;
  // Provider-specific metadata (best-effort)
  providerRequestId?: string;
};

export type EndpointAdapter = {
  listModels: (signal?: AbortSignal) => Promise<ModelInfo[]>;
  streamChat: (params: StreamChatParams) => AsyncGenerator<string, StreamChatResult, void>;
};


