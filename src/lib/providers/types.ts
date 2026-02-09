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

export type EndpointAdapter = {
  listModels: (signal?: AbortSignal) => Promise<ModelInfo[]>;
  streamChat: (params: StreamChatParams) => AsyncGenerator<string, void, void>;
};


