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
  modelContextTokens: Record<string, number | null> | null;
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
  modelContextTokens: number | null;
  temperature: number | null;
  maxResponseTokens: number | null;
  voice: string | null;
  clock: boolean;
  mcpServerIds: string[];
  enabled: boolean;
  sortOrder: number;
  nickname: string | null;
  exampleDialogue: string;
  postHistoryInstructions: string;
  greetings: string[];
  groupGreetings: string[];
  creatorNotes: string;
  tags: string[];
  defaultScenarioId: string | null;
  sourceFormat: string | null;
  avatarVersion: number | null;
  lorebookIds: string[];
  endpoint: {
    id: string;
    name: string;
    providerType: ProviderType;
    enabled: boolean;
  };
};

export type ScenarioPublic = {
  id: string;
  scenarioName: string;
  scenarioText: string;
  enabled: boolean;
  sortOrder: number;
};

export type LorebookEntryPublic = {
  id: string;
  name: string;
  keys: string[];
  secondaryKeys: string[];
  content: string;
  enabled: boolean;
  constant: boolean;
  selective: boolean;
  useRegex: boolean;
  caseSensitive: boolean;
  insertionOrder: number;
  priority: number | null;
  position: string;
};

export type LorebookPublic = {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  isGlobal: boolean;
  scanDepth: number | null;
  tokenBudget: number | null;
  recursiveScanning: boolean;
  entries: LorebookEntryPublic[];
  agents: { id: string; name: string }[];
};

export type McpServerPublic = {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  instructions: string;
  tools: { name: string; description: string; readOnly: boolean }[];
  enabledTools: string[];
  connectedAt: string | null;
  access: "none" | "key" | "signed-in";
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

