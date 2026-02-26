export type ProviderType =
  | "OPENAI"
  | "ANTHROPIC"
  | "LM_STUDIO"
  | "VLLM"
  | "OPENAI_COMPATIBLE"
  | "OLLAMA";

export type ConnectionStatus = "unknown" | "ok" | "fail";

export type EndpointPublic = {
  id: string;
  name: string;
  providerType: ProviderType;
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  hasApiKey: boolean;
};

export type AgentPublic = {
  id: string;
  endpointId: string;
  name: string;
  characterDescription: string;
  systemPrompt: string;
  selectedModel: string | null;
  contextWindowTokens: number | null;
  temperature: number | null;
  maxResponseTokens: number | null;
  enabled: boolean;
  sortOrder: number;
  mcpServers: Array<{
    id: string;
    mcpServerId: string;
    enabled: boolean;
    sortOrder: number;
    toolNames: string[];
  }>;
  endpoint: {
    id: string;
    name: string;
    providerType: ProviderType;
    enabled: boolean;
  };
};

export type McpToolDefinition = {
  name: string;
  description?: string;
  inputSchema?: unknown;
};

export type McpServerPublic = {
  id: string;
  name: string;
  transport: "HTTP" | "STDIO";
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  authType: "NONE" | "BEARER" | "HEADER";
  headerName: string | null;
  hasAuthSecret: boolean;
  instructions: string | null;
  tools: McpToolDefinition[];
  toolsUpdatedAt: string | null;
};

export type ScenarioPublic = {
  id: string;
  scenarioName: string;
  scenarioText: string;
  enabled: boolean;
  sortOrder: number;
};

export type ModelInfo = { id: string; label?: string };

export type ConnectModelInfo = {
  id: string;
  label?: string;
  kind?: string;
  state?: string;
  capabilities?: string[];
  maxContextTokens?: number | null;
  loadedContextTokens?: number | null;
};

export type ConnectWarning = { message: string; details?: unknown };

export type ConnectResult =
  | { ok: true; providerType: ProviderType; models: ConnectModelInfo[]; warnings?: ConnectWarning[] }
  | {
      ok: false;
      providerType: ProviderType;
      models: ConnectModelInfo[];
      message: string;
      details?: unknown;
    };

export type AutopilotSettingsPublic = {
  toolEnabled: boolean;
  notifySound: boolean;
  notifyModal: boolean;
  notifyDesktop: boolean;
};

