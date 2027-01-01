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
  /** Speaker name. When set, the reply is also spoken and `onAudio` gets the sound. */
  voice?: string;
  onAudio?: (chunk: AudioChunk) => void;
};

/** A piece of speech as mono signed 16-bit little-endian PCM. */
export type AudioChunk = {
  sampleRate: number;
  pcm: Buffer;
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
  /** Writes down what is said in a WAV recording, or "" when nobody speaks. Only for servers that can listen. */
  transcribe?: (params: { model: string; wav: Buffer; signal?: AbortSignal }) => Promise<string>;
};


