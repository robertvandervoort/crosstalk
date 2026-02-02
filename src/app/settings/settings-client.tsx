"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

type ProviderType = "OPENAI" | "ANTHROPIC" | "OPENAI_COMPATIBLE" | "OLLAMA";
type ConnectionStatus = "unknown" | "ok" | "fail";

type EndpointPublic = {
  id: string;
  name: string;
  providerType: ProviderType;
  baseUrl: string | null;
  enabled: boolean;
  sortOrder: number;
  hasApiKey: boolean;
};

type AgentPublic = {
  id: string;
  endpointId: string;
  name: string;
  characterDescription: string;
  systemPrompt: string;
  selectedModel: string | null;
  contextWindowTokens: number | null;
  enabled: boolean;
  sortOrder: number;
  endpoint: {
    id: string;
    name: string;
    providerType: ProviderType;
    enabled: boolean;
  };
};

type ModelInfo = { id: string; label?: string };

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(text || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

function providerLabel(p: ProviderType): string {
  switch (p) {
    case "OPENAI":
      return "OpenAI";
    case "ANTHROPIC":
      return "Anthropic (Claude)";
    case "OPENAI_COMPATIBLE":
      return "OpenAI-compatible (vLLM / LM Studio / etc.)";
    case "OLLAMA":
      return "Ollama";
    default:
      return p;
  }
}

export function SettingsClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [userName, setUserName] = React.useState<string>("");
  const [userNameSaved, setUserNameSaved] = React.useState<string>("");
  const [userNameSaving, setUserNameSaving] = React.useState(false);

  const [endpoints, setEndpoints] = React.useState<EndpointPublic[]>([]);
  const [agents, setAgents] = React.useState<AgentPublic[]>([]);

  const [expandedEndpointsById, setExpandedEndpointsById] = React.useState<
    Record<string, boolean>
  >({});
  const [expandedAgentsById, setExpandedAgentsById] = React.useState<
    Record<string, boolean>
  >({});

  const [modelsByEndpointId, setModelsByEndpointId] = React.useState<
    Record<string, ModelInfo[] | undefined>
  >({});

  const [testingByEndpointId, setTestingByEndpointId] = React.useState<
    Record<string, boolean | undefined>
  >({});
  const [testResultByEndpointId, setTestResultByEndpointId] = React.useState<
    Record<string, string | undefined>
  >({});
  const [statusByEndpointId, setStatusByEndpointId] = React.useState<
    Record<string, ConnectionStatus | undefined>
  >({});
  const [testedAtByEndpointId, setTestedAtByEndpointId] = React.useState<
    Record<string, number | undefined>
  >({});

  const [endpointDraft, setEndpointDraft] = React.useState<{
    name: string;
    providerType: ProviderType;
    baseUrl: string;
    apiKey: string;
    enabled: boolean;
  }>({
    name: "",
    providerType: "OPENAI_COMPATIBLE",
    baseUrl: "",
    apiKey: "",
    enabled: true,
  });

  const [agentDraft, setAgentDraft] = React.useState<{
    name: string;
    endpointId: string;
    selectedModel: string;
    contextWindowTokens: string;
    systemPrompt: string;
    characterDescription: string;
    enabled: boolean;
  }>({
    name: "",
    endpointId: "",
    selectedModel: "",
    contextWindowTokens: "",
    systemPrompt: "",
    characterDescription: "",
    enabled: true,
  });

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eps, ags, settings] = await Promise.all([
        api<{ endpoints: EndpointPublic[] }>("/api/endpoints"),
        api<{ agents: AgentPublic[] }>("/api/agents"),
        api<{ userName: string }>("/api/settings"),
      ]);
      setEndpoints(eps.endpoints);
      setAgents(ags.agents);
      setUserName(settings.userName);
      setUserNameSaved(settings.userName);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load settings");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const userNameDirty = userName.trim() !== userNameSaved.trim();

  const toggleEndpointExpanded = React.useCallback((endpointId: string) => {
    setExpandedEndpointsById((prev) => ({
      ...prev,
      [endpointId]: !prev[endpointId],
    }));
  }, []);

  const toggleAgentExpanded = React.useCallback((agentId: string) => {
    setExpandedAgentsById((prev) => ({
      ...prev,
      [agentId]: !prev[agentId],
    }));
  }, []);

  async function loadModels(endpointId: string) {
    setError(null);
    try {
      const data = await api<{ models: ModelInfo[] }>(
        `/api/endpoints/${endpointId}/models`,
      );
      setModelsByEndpointId((m) => ({ ...m, [endpointId]: data.models }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load models");
    }
  }

  async function patchEndpoint(id: string, patch: Record<string, unknown>) {
    await api<{ endpoint: EndpointPublic }>(`/api/endpoints/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await refresh();
  }

  async function patchAgent(id: string, patch: Record<string, unknown>) {
    await api<{ agent: AgentPublic }>(`/api/agents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await refresh();
  }

  async function runEndpointTest(id: string) {
    setError(null);
    setTestingByEndpointId((m) => ({ ...m, [id]: true }));
    setTestResultByEndpointId((m) => ({ ...m, [id]: undefined }));
    setStatusByEndpointId((m) => ({ ...m, [id]: "unknown" }));
    try {
      const data = await api<{ ok: boolean; modelCount: number }>(
        `/api/endpoints/${id}/test`,
        { method: "POST" },
      );
      setTestResultByEndpointId((m) => ({
        ...m,
        [id]: `Models: ${data.modelCount}`,
      }));
      setStatusByEndpointId((m) => ({ ...m, [id]: "ok" }));
      setTestedAtByEndpointId((m) => ({ ...m, [id]: Date.now() }));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Test failed";
      setTestResultByEndpointId((m) => ({ ...m, [id]: message }));
      setStatusByEndpointId((m) => ({ ...m, [id]: "fail" }));
      setTestedAtByEndpointId((m) => ({ ...m, [id]: Date.now() }));
    } finally {
      setTestingByEndpointId((m) => ({ ...m, [id]: false }));
    }
  }

  async function deleteEndpoint(id: string) {
    if (!confirm("Delete this endpoint? This will also delete any agents that use it.")) return;
    setError(null);
    await fetch(`/api/endpoints/${id}`, { method: "DELETE" });
    await refresh();
  }

  async function deleteAgent(id: string) {
    if (!confirm("Delete this agent?")) return;
    setError(null);
    await fetch(`/api/agents/${id}`, { method: "DELETE" });
    await refresh();
  }

  async function moveEndpoint(id: string, dir: "up" | "down") {
    const idx = endpoints.findIndex((e) => e.id === id);
    const nextIdx = dir === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || nextIdx < 0 || nextIdx >= endpoints.length) return;

    const reordered = endpoints.slice();
    const [item] = reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, item);

    setEndpoints(reordered.map((e, i) => ({ ...e, sortOrder: i })));
    await Promise.all(
      reordered.map((e, i) =>
        fetch(`/api/endpoints/${e.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: i }),
        }),
      ),
    );
    await refresh();
  }

  async function moveAgent(id: string, dir: "up" | "down") {
    const idx = agents.findIndex((a) => a.id === id);
    const nextIdx = dir === "up" ? idx - 1 : idx + 1;
    if (idx < 0 || nextIdx < 0 || nextIdx >= agents.length) return;

    const reordered = agents.slice();
    const [item] = reordered.splice(idx, 1);
    reordered.splice(nextIdx, 0, item);

    setAgents(reordered.map((a, i) => ({ ...a, sortOrder: i })));
    await Promise.all(
      reordered.map((a, i) =>
        fetch(`/api/agents/${a.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sortOrder: i }),
        }),
      ),
    );
    await refresh();
  }

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Your name</h2>
        <p className="mt-1 text-sm text-white/70">
          This name is shown in the chat and used in prompt attribution.
        </p>
        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
          <label className="grid flex-1 gap-1 text-sm">
            <span className="text-white/80">Display name</span>
            <input
              className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              placeholder="e.g. Ryan"
            />
          </label>
          <Button
            variant="secondary"
            disabled={userNameSaving || !userNameDirty}
            onClick={async () => {
              setUserNameSaving(true);
              setError(null);
              try {
                const res = await api<{ userName: string }>("/api/settings", {
                  method: "PATCH",
                  body: JSON.stringify({ userName }),
                });
                setUserName(res.userName);
                setUserNameSaved(res.userName);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Failed to save name");
              } finally {
                setUserNameSaving(false);
              }
            }}
          >
            {userNameSaving ? "Saving…" : "Save"}
          </Button>
        </div>
      </section>

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Endpoints (connection configs)</h2>
        <p className="mt-1 text-sm text-white/70">
          Configure host/port/credentials once, then reuse the endpoint across many agents.
        </p>

        <form
          className="mt-4 grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await api<{ endpoint: EndpointPublic }>("/api/endpoints", {
                method: "POST",
                body: JSON.stringify({
                  name: endpointDraft.name,
                  providerType: endpointDraft.providerType,
                  baseUrl: endpointDraft.baseUrl || null,
                  apiKey: endpointDraft.apiKey || null,
                  enabled: endpointDraft.enabled,
                  sortOrder: endpoints.length,
                }),
              });
              setEndpointDraft((d) => ({ ...d, name: "", apiKey: "" }));
              await refresh();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Failed to create endpoint");
            }
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint label</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={endpointDraft.name}
                onChange={(e) =>
                  setEndpointDraft((d) => ({ ...d, name: e.target.value }))
                }
                placeholder="e.g. My vLLM box"
                required
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint type</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={endpointDraft.providerType}
                onChange={(e) =>
                  setEndpointDraft((d) => ({
                    ...d,
                    providerType: e.target.value as ProviderType,
                  }))
                }
              >
                <option value="OPENAI_COMPATIBLE">
                  {providerLabel("OPENAI_COMPATIBLE")}
                </option>
                <option value="OPENAI">{providerLabel("OPENAI")}</option>
                <option value="ANTHROPIC">{providerLabel("ANTHROPIC")}</option>
                <option value="OLLAMA">{providerLabel("OLLAMA")}</option>
              </select>
            </label>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Base URL (if applicable)</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={endpointDraft.baseUrl}
                onChange={(e) =>
                  setEndpointDraft((d) => ({ ...d, baseUrl: e.target.value }))
                }
                placeholder="http://host:port"
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">API key (if required)</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                type="password"
                value={endpointDraft.apiKey}
                onChange={(e) =>
                  setEndpointDraft((d) => ({ ...d, apiKey: e.target.value }))
                }
                placeholder="Stored encrypted"
              />
            </label>
          </div>

          <label className="flex items-center gap-2 text-sm text-white/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-white"
              checked={endpointDraft.enabled}
              onChange={(e) =>
                setEndpointDraft((d) => ({ ...d, enabled: e.target.checked }))
              }
            />
            Enabled
          </label>

          <div className="flex items-center justify-end">
            <Button type="submit" variant="default">
              Add endpoint
            </Button>
          </div>
        </form>

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured endpoints</h3>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refresh()}
              disabled={loading}
            >
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="text-sm text-white/60">Loading…</div>
          ) : endpoints.length === 0 ? (
            <div className="text-sm text-white/60">No endpoints yet.</div>
          ) : (
            <div className="grid gap-4">
              {endpoints.map((ep, idx) => (
                <EndpointCard
                  key={ep.id}
                  endpoint={ep}
                  index={idx}
                  total={endpoints.length}
                  expanded={Boolean(expandedEndpointsById[ep.id])}
                  onToggleExpanded={() => toggleEndpointExpanded(ep.id)}
                  models={modelsByEndpointId[ep.id]}
                  testing={Boolean(testingByEndpointId[ep.id])}
                  testResult={testResultByEndpointId[ep.id]}
                  status={statusByEndpointId[ep.id]}
                  testedAt={testedAtByEndpointId[ep.id]}
                  onMove={(dir) => void moveEndpoint(ep.id, dir)}
                  onLoadModels={() => void loadModels(ep.id)}
                  onTest={() => void runEndpointTest(ep.id)}
                  onPatch={(patch) => void patchEndpoint(ep.id, patch)}
                  onDelete={() => void deleteEndpoint(ep.id)}
                />
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Agents (characters)</h2>
        <p className="mt-1 text-sm text-white/70">
          Agents define the character/persona, model selection, and prompt. Many agents can reuse the same endpoint.
        </p>

        <form
          className="mt-4 grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              await api<{ agent: AgentPublic }>("/api/agents", {
                method: "POST",
                body: JSON.stringify({
                  name: agentDraft.name,
                  endpointId: agentDraft.endpointId,
                  selectedModel: agentDraft.selectedModel || null,
                  contextWindowTokens: agentDraft.contextWindowTokens
                    ? Number(agentDraft.contextWindowTokens)
                    : null,
                  systemPrompt: agentDraft.systemPrompt,
                  characterDescription: agentDraft.characterDescription,
                  enabled: agentDraft.enabled,
                  sortOrder: agents.length,
                }),
              });
              setAgentDraft((d) => ({
                ...d,
                name: "",
                selectedModel: "",
                systemPrompt: "",
                characterDescription: "",
                contextWindowTokens: "",
              }));
              await refresh();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Failed to create agent");
            }
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Agent name</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={agentDraft.name}
                onChange={(e) =>
                  setAgentDraft((d) => ({ ...d, name: e.target.value }))
                }
                placeholder="e.g. Jeff (astrophysicist)"
                required
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={agentDraft.endpointId}
                onChange={(e) =>
                  setAgentDraft((d) => ({
                    ...d,
                    endpointId: e.target.value,
                    selectedModel: "",
                  }))
                }
                required
              >
                <option value="" disabled>
                  Select endpoint…
                </option>
                {endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name} ({providerLabel(ep.providerType)})
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Model</span>
              {agentDraft.endpointId && modelsByEndpointId[agentDraft.endpointId] ? (
                <select
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={agentDraft.selectedModel}
                  onChange={(e) =>
                    setAgentDraft((d) => ({ ...d, selectedModel: e.target.value }))
                  }
                >
                  <option value="">(none)</option>
                  {modelsByEndpointId[agentDraft.endpointId]!.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label ? `${m.label} (${m.id})` : m.id}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex h-10 items-center justify-between gap-3 rounded-md border border-white/10 bg-black/20 px-3 text-sm">
                  <span className="text-white/50">
                    {agentDraft.endpointId ? "Load models to select" : "Select endpoint first"}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    disabled={!agentDraft.endpointId}
                    onClick={() => void loadModels(agentDraft.endpointId)}
                  >
                    Load models
                  </Button>
                </div>
              )}
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Context window (tokens)</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={agentDraft.contextWindowTokens}
                onChange={(e) =>
                  setAgentDraft((d) => ({ ...d, contextWindowTokens: e.target.value }))
                }
                placeholder="(optional)"
                inputMode="numeric"
              />
            </label>
          </div>

          <label className="grid gap-1 text-sm">
            <span className="text-white/80">System prompt</span>
            <textarea
              className="min-h-24 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
              value={agentDraft.systemPrompt}
              onChange={(e) =>
                setAgentDraft((d) => ({ ...d, systemPrompt: e.target.value }))
              }
              placeholder="You are…"
            />
          </label>

          <label className="grid gap-1 text-sm">
            <span className="text-white/80">Character description</span>
            <textarea
              className="min-h-20 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
              value={agentDraft.characterDescription}
              onChange={(e) =>
                setAgentDraft((d) => ({ ...d, characterDescription: e.target.value }))
              }
              placeholder="Short description used in participant lists"
            />
          </label>

          <label className="flex items-center gap-2 text-sm text-white/80">
            <input
              type="checkbox"
              className="h-4 w-4 accent-white"
              checked={agentDraft.enabled}
              onChange={(e) =>
                setAgentDraft((d) => ({ ...d, enabled: e.target.checked }))
              }
            />
            Enabled
          </label>

          <div className="flex items-center justify-end">
            <Button type="submit" variant="default" disabled={!endpoints.length}>
              Add agent
            </Button>
          </div>

          {!endpoints.length ? (
            <p className="text-xs text-white/50">
              Add an endpoint first, then create agents that reuse it.
            </p>
          ) : null}
        </form>

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured agents</h3>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void refresh()}
              disabled={loading}
            >
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="text-sm text-white/60">Loading…</div>
          ) : agents.length === 0 ? (
            <div className="text-sm text-white/60">No agents yet.</div>
          ) : (
            <div className="grid gap-4">
              {agents.map((a, idx) => (
                <AgentCard
                  key={a.id}
                  agent={a}
                  index={idx}
                  total={agents.length}
                  expanded={Boolean(expandedAgentsById[a.id])}
                  onToggleExpanded={() => toggleAgentExpanded(a.id)}
                  endpoints={endpoints}
                  modelsByEndpointId={modelsByEndpointId}
                  onLoadModels={(endpointId) => void loadModels(endpointId)}
                  onMove={(dir) => void moveAgent(a.id, dir)}
                  onPatch={(patch) => void patchAgent(a.id, patch)}
                  onDelete={() => void deleteAgent(a.id)}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function EndpointCard(props: {
  endpoint: EndpointPublic;
  index: number;
  total: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  models: ModelInfo[] | undefined;
  testing: boolean;
  testResult: string | undefined;
  status: ConnectionStatus | undefined;
  testedAt: number | undefined;
  onMove: (dir: "up" | "down") => void;
  onLoadModels: () => void;
  onTest: () => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const ep = props.endpoint;
  const [apiKeyDraft, setApiKeyDraft] = React.useState("");
  const apiKeyActionLabel = ep.hasApiKey ? "Update key" : "Save key";

  const statusLabel = props.testing
    ? "Testing…"
    : props.status === "ok"
      ? "OK"
      : props.status === "fail"
        ? "Failed"
        : "Not tested";

  const statusClasses = props.testing
    ? "border-yellow-500/30 bg-yellow-500/10 text-yellow-200"
    : props.status === "ok"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
      : props.status === "fail"
        ? "border-red-500/30 bg-red-500/10 text-red-200"
        : "border-white/10 bg-black/20 text-white/70";

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-base font-semibold">{ep.name}</h4>
            <span className={`rounded-full border px-2 py-0.5 text-xs ${statusClasses}`}>
              {statusLabel}
            </span>
            {props.expanded ? (
              <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                {providerLabel(ep.providerType)}
              </span>
            ) : null}
            {props.expanded && ep.hasApiKey ? (
              <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                API key stored
              </span>
            ) : null}
          </div>

          {!props.expanded && ep.baseUrl ? (
            <div className="truncate text-xs text-white/50">{ep.baseUrl}</div>
          ) : null}

          {props.expanded ? (
            <p className="text-xs text-white/50">
              Order: {ep.sortOrder} · ID: {ep.id}
              {props.testedAt ? (
                <span> · Last tested: {new Date(props.testedAt).toLocaleString()}</span>
              ) : null}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          aria-label={props.expanded ? "Collapse details" : "Expand details"}
          aria-expanded={props.expanded}
          onClick={props.onToggleExpanded}
        >
          <span className="text-sm leading-none">{props.expanded ? "▾" : "▸"}</span>
        </button>
      </div>

      {props.expanded ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => props.onMove("up")}
              disabled={props.index === 0}
            >
              Up
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => props.onMove("down")}
              disabled={props.index === props.total - 1}
            >
              Down
            </Button>
            <Button variant="secondary" size="sm" onClick={props.onLoadModels}>
              Load models
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={props.onTest}
              disabled={props.testing}
            >
              {props.testing ? "Testing…" : "Test"}
            </Button>
            <Button variant="danger" size="sm" onClick={props.onDelete}>
              Delete
            </Button>
          </div>

          {props.testResult ? (
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/80">
              {props.testResult}
            </div>
          ) : props.testing ? (
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/70">
              Testing connection…
            </div>
          ) : null}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint label</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={ep.name}
                onBlur={(e) => props.onPatch({ name: e.target.value })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint type</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={ep.providerType}
                onChange={(e) =>
                  props.onPatch({ providerType: e.target.value as ProviderType })
                }
              >
                <option value="OPENAI_COMPATIBLE">
                  {providerLabel("OPENAI_COMPATIBLE")}
                </option>
                <option value="OPENAI">{providerLabel("OPENAI")}</option>
                <option value="ANTHROPIC">{providerLabel("ANTHROPIC")}</option>
                <option value="OLLAMA">{providerLabel("OLLAMA")}</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Base URL</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={ep.baseUrl ?? ""}
                placeholder="(optional)"
                onBlur={(e) => props.onPatch({ baseUrl: e.target.value || null })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Enabled</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={ep.enabled ? "true" : "false"}
                onChange={(e) =>
                  props.onPatch({ enabled: e.target.value === "true" })
                }
              >
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </select>
            </label>
          </div>

          <div className="mt-4 grid gap-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">API key</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                type="password"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder={
                  ep.hasApiKey ? "Enter new key to update" : "Enter key to save"
                }
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  props.onPatch({ apiKey: apiKeyDraft.trim() });
                  setApiKeyDraft("");
                }}
                disabled={!apiKeyDraft.trim()}
              >
                {apiKeyActionLabel}
              </Button>
              {ep.hasApiKey ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => {
                    if (!confirm("Clear the stored API key for this endpoint?"))
                      return;
                    props.onPatch({ apiKey: null });
                    setApiKeyDraft("");
                  }}
                >
                  Clear key
                </Button>
              ) : null}
              <p className="text-xs text-white/50">
                Stored encrypted; not displayed after save.
              </p>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function AgentCard(props: {
  agent: AgentPublic;
  index: number;
  total: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  endpoints: EndpointPublic[];
  modelsByEndpointId: Record<string, ModelInfo[] | undefined>;
  onLoadModels: (endpointId: string) => void;
  onMove: (dir: "up" | "down") => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const a = props.agent;
  const models = props.modelsByEndpointId[a.endpointId];
  const desc = a.characterDescription?.trim();

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="truncate text-base font-semibold">
            {a.name}
            {!props.expanded && desc ? (
              <span className="ml-2 font-normal text-white/60">— {desc}</span>
            ) : null}
          </h4>
          {props.expanded ? (
            <p className="mt-1 text-xs text-white/50">
              Order: {a.sortOrder} · ID: {a.id}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-white/60 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
          aria-label={props.expanded ? "Collapse details" : "Expand details"}
          aria-expanded={props.expanded}
          onClick={props.onToggleExpanded}
        >
          <span className="text-sm leading-none">{props.expanded ? "▾" : "▸"}</span>
        </button>
      </div>

      {props.expanded ? (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
              {a.endpoint.name} ({providerLabel(a.endpoint.providerType)})
            </span>
            {a.selectedModel ? (
              <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                {a.selectedModel}
              </span>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => props.onMove("up")}
              disabled={props.index === 0}
            >
              Up
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => props.onMove("down")}
              disabled={props.index === props.total - 1}
            >
              Down
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => props.onLoadModels(a.endpointId)}
            >
              Load models
            </Button>
            <Button variant="danger" size="sm" onClick={props.onDelete}>
              Delete
            </Button>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Agent name</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={a.name}
                onBlur={(e) => props.onPatch({ name: e.target.value })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={a.endpointId}
                onChange={(e) =>
                  props.onPatch({ endpointId: e.target.value, selectedModel: null })
                }
              >
                {props.endpoints.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.name} ({providerLabel(ep.providerType)})
                  </option>
                ))}
              </select>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Model</span>
              {models ? (
                <select
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={a.selectedModel ?? ""}
                  onChange={(e) =>
                    props.onPatch({ selectedModel: e.target.value || null })
                  }
                >
                  <option value="">(none)</option>
                  {models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label ? `${m.label} (${m.id})` : m.id}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex h-10 items-center justify-between gap-3 rounded-md border border-white/10 bg-black/20 px-3 text-sm">
                  <span className={a.selectedModel ? "text-white/80" : "text-white/50"}>
                    {a.selectedModel ?? "(none selected)"}
                  </span>
                  <span className="text-xs text-white/40">Load models to change</span>
                </div>
              )}
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Enabled</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={a.enabled ? "true" : "false"}
                onChange={(e) =>
                  props.onPatch({ enabled: e.target.value === "true" })
                }
              >
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Context window (tokens)</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={a.contextWindowTokens ?? ""}
                placeholder="(optional)"
                inputMode="numeric"
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  props.onPatch({ contextWindowTokens: raw ? Number(raw) : null });
                }}
              />
            </label>
          </div>

          <div className="mt-4 grid gap-4">
            <label className="grid gap-1 text-sm">
              <span className="text-white/80">System prompt</span>
              <textarea
                className="min-h-24 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                defaultValue={a.systemPrompt}
                onBlur={(e) => props.onPatch({ systemPrompt: e.target.value })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Character description</span>
              <textarea
                className="min-h-20 rounded-md border border-white/10 bg-black/20 px-3 py-2 text-sm outline-none focus:border-white/30"
                defaultValue={a.characterDescription}
                onBlur={(e) =>
                  props.onPatch({ characterDescription: e.target.value })
                }
              />
            </label>
          </div>
        </>
      ) : null}
    </div>
  );
}


