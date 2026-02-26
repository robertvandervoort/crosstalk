"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import {
  clampNumber,
  compareByFirstWord,
  formatTemperature,
  providerLabel,
  temperaturePersona,
} from "../_shared/format";
import type { AgentPublic, EndpointPublic, McpServerPublic, ModelInfo } from "../_shared/types";

export function AgentsClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [endpoints, setEndpoints] = React.useState<EndpointPublic[]>([]);
  const [agents, setAgents] = React.useState<AgentPublic[]>([]);
  const [mcpServers, setMcpServers] = React.useState<McpServerPublic[]>([]);
  const [mcpStdioEnabled, setMcpStdioEnabled] = React.useState(false);
  const [systemEndpointId, setSystemEndpointId] = React.useState<string | null>(null);

  const [expandedAgentsById, setExpandedAgentsById] = React.useState<Record<string, boolean>>({});

  const [modelsByEndpointId, setModelsByEndpointId] = React.useState<
    Record<string, ModelInfo[] | undefined>
  >({});

  const [showCreateAgent, setShowCreateAgent] = React.useState(false);
  const [agentDraft, setAgentDraft] = React.useState<{
    name: string;
    endpointId: string;
    selectedModel: string;
    contextWindowTokens: string;
    temperature: string;
    maxResponseTokens: string;
    systemPrompt: string;
    characterDescription: string;
    enabled: boolean;
  }>({
    name: "",
    endpointId: "",
    selectedModel: "",
    contextWindowTokens: "",
    temperature: "0.70",
    maxResponseTokens: "",
    systemPrompt: "",
    characterDescription: "",
    enabled: true,
  });

  const resetAgentDraft = React.useCallback(() => {
    setAgentDraft({
      name: "",
      endpointId: "",
      selectedModel: "",
      contextWindowTokens: "",
      temperature: "0.70",
      maxResponseTokens: "",
      systemPrompt: "",
      characterDescription: "",
      enabled: true,
    });
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eps, ags, mcp, settings] = await Promise.all([
        api<{ endpoints: EndpointPublic[] }>("/api/endpoints"),
        api<{ agents: AgentPublic[] }>("/api/agents"),
        api<{ servers: McpServerPublic[]; stdioEnabled?: boolean }>("/api/mcp/servers"),
        api<{ systemEndpoint?: { endpointId: string | null } }>("/api/settings"),
      ]);
      const sysId = settings.systemEndpoint?.endpointId ?? null;
      setSystemEndpointId(sysId);
      setEndpoints(sysId ? eps.endpoints.filter((e) => e.id !== sysId) : eps.endpoints);
      setAgents(ags.agents);
      setMcpServers(Array.isArray(mcp.servers) ? mcp.servers : []);
      setMcpStdioEnabled(Boolean(mcp.stdioEnabled));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load agents");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleAgentExpanded = React.useCallback((agentId: string) => {
    setExpandedAgentsById((prev) => ({
      ...prev,
      [agentId]: !prev[agentId],
    }));
  }, []);

  async function loadModels(endpointId: string) {
    setError(null);
    try {
      const data = await api<{ models: ModelInfo[] }>(`/api/endpoints/${endpointId}/models`);
      setModelsByEndpointId((m) => ({ ...m, [endpointId]: data.models }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load models");
    }
  }

  async function patchAgent(id: string, patch: Record<string, unknown>) {
    await api<{ agent: AgentPublic }>(`/api/agents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await refresh();
  }

  async function deleteAgent(id: string) {
    if (!confirm("Delete this agent?")) return;
    setError(null);
    await fetch(`/api/agents/${id}`, { method: "DELETE" });
    await refresh();
  }

  async function attachMcp(agentId: string, mcpServerId: string) {
    setError(null);
    try {
      await api<{ link: any }>(`/api/agents/${agentId}/mcp/servers`, {
        method: "POST",
        body: JSON.stringify({ mcpServerId }),
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to attach MCP server");
    }
  }

  async function detachMcp(agentId: string, agentMcpServerId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/agents/${agentId}/mcp/servers/${agentMcpServerId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Failed (${res.status})`);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to detach MCP server");
    }
  }

  async function replaceMcpTools(agentId: string, agentMcpServerId: string, toolNames: string[]) {
    setError(null);
    try {
      await api<{ link: any }>(`/api/agents/${agentId}/mcp/servers/${agentMcpServerId}/tools`, {
        method: "PUT",
        body: JSON.stringify({ toolNames }),
      });
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to update MCP tools");
    }
  }

  async function refreshMcpServerTools(serverId: string) {
    setError(null);
    try {
      const res = await fetch(`/api/mcp/servers/${serverId}/connect`, { method: "POST" });
      const text = await res.text().catch(() => "");
      let data: any = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok || data?.ok === false) {
        const msg = typeof data?.message === "string" ? data.message : text || `Failed (${res.status})`;
        throw new Error(msg);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to refresh MCP tools");
    }
  }

  const endpointsSorted = React.useMemo(() => {
    return endpoints
      .slice()
      .sort((a, b) => compareByFirstWord(a.name, b.name) || a.id.localeCompare(b.id));
  }, [endpoints]);

  const agentsSorted = React.useMemo(() => {
    return agents
      .slice()
      .sort((a, b) => compareByFirstWord(a.name, b.name) || a.id.localeCompare(b.id));
  }, [agents]);

  return (
    <div className="space-y-6">
      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Agents (characters)</h2>
        <p className="mt-1 text-sm text-white/70">
          Agents define the character/persona, model selection, and prompt. Many agents can reuse
          the same endpoint.
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={!endpoints.length}
            className={showCreateAgent ? undefined : "addNewButton"}
            onClick={() => {
              if (showCreateAgent) resetAgentDraft();
              setShowCreateAgent((v) => !v);
            }}
          >
            {showCreateAgent ? "Cancel" : "Add new agent"}
          </Button>
        </div>

        {!endpoints.length ? (
          <p className="mt-2 text-xs text-white/50">
            {systemEndpointId
              ? "No agent endpoints yet. Add one in Settings → Endpoints (below the System Endpoint), then create agents that reuse it."
              : "Add an endpoint first, then create agents that reuse it."}
          </p>
        ) : null}

        {showCreateAgent ? (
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
                    temperature: agentDraft.temperature ? Number(agentDraft.temperature) : null,
                    maxResponseTokens: agentDraft.maxResponseTokens
                      ? Number(agentDraft.maxResponseTokens)
                      : null,
                    systemPrompt: agentDraft.systemPrompt,
                    characterDescription: agentDraft.characterDescription,
                    enabled: agentDraft.enabled,
                    sortOrder: agents.length,
                  }),
                });
                resetAgentDraft();
                setShowCreateAgent(false);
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
                  onChange={(e) => setAgentDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. Jeff"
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
                  {endpointsSorted.map((ep) => (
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
                    onChange={(e) => setAgentDraft((d) => ({ ...d, selectedModel: e.target.value }))}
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
                  onChange={(e) => setAgentDraft((d) => ({ ...d, contextWindowTokens: e.target.value }))}
                  placeholder="(optional)"
                  inputMode="numeric"
                />
              </label>
            </div>

            <div className="grid gap-4">
              <div className="grid gap-1 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-white/80">Temperature</span>
                  {(() => {
                    const temp = clampNumber(Number(agentDraft.temperature || 0.7), 0, 2);
                    return (
                      <span className="text-xs text-white/60">
                        {formatTemperature(temp)} — {temperaturePersona(temp)}
                      </span>
                    );
                  })()}
                </div>
                <div className="grid items-center gap-3 sm:grid-cols-[1fr_120px]">
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.01}
                    value={clampNumber(Number(agentDraft.temperature || 0.7), 0, 2)}
                    onChange={(e) => {
                      const next = formatTemperature(Number(e.target.value));
                      setAgentDraft((d) => ({ ...d, temperature: next }));
                    }}
                    className="w-full cursor-pointer accent-emerald-400"
                  />
                  <input
                    type="number"
                    min={0}
                    max={2}
                    step={0.01}
                    className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                    value={agentDraft.temperature}
                    onChange={(e) => setAgentDraft((d) => ({ ...d, temperature: e.target.value }))}
                    onBlur={() => {
                      const raw = agentDraft.temperature.trim();
                      const n = Number(raw);
                      if (!raw || !Number.isFinite(n)) return;
                      setAgentDraft((d) => ({ ...d, temperature: formatTemperature(n) }));
                    }}
                  />
                </div>
              </div>

              <label className="grid gap-1 text-sm sm:max-w-[320px]">
                <span className="text-white/80">Response limit (tokens)</span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={agentDraft.maxResponseTokens}
                  onChange={(e) => setAgentDraft((d) => ({ ...d, maxResponseTokens: e.target.value }))}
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
                onChange={(e) => setAgentDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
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
                onChange={(e) => setAgentDraft((d) => ({ ...d, enabled: e.target.checked }))}
              />
              Enabled
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  resetAgentDraft();
                  setShowCreateAgent(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                disabled={!endpoints.length}
                className="addNewButton"
              >
                Save agent
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured agents</h3>
            <Button variant="secondary" size="sm" onClick={() => void refresh()} disabled={loading}>
              Refresh
            </Button>
          </div>

          {loading ? (
            <div className="text-sm text-white/60">Loading…</div>
          ) : agents.length === 0 ? (
            <div className="text-sm text-white/60">No agents yet.</div>
          ) : (
            <div className="grid gap-4">
              {agentsSorted.map((a) => (
                <AgentCard
                  key={a.id}
                  agent={a}
                  expanded={Boolean(expandedAgentsById[a.id])}
                  onToggleExpanded={() => toggleAgentExpanded(a.id)}
                  endpoints={endpointsSorted}
                  modelsByEndpointId={modelsByEndpointId}
                  onLoadModels={(endpointId) => void loadModels(endpointId)}
                  onPatch={(patch) => void patchAgent(a.id, patch)}
                  onDelete={() => void deleteAgent(a.id)}
                  mcpServers={mcpServers}
                  mcpStdioEnabled={mcpStdioEnabled}
                  onAttachMcpServer={(mcpServerId) => void attachMcp(a.id, mcpServerId)}
                  onDetachMcpServer={(agentMcpServerId) => void detachMcp(a.id, agentMcpServerId)}
                  onReplaceMcpTools={(agentMcpServerId, toolNames) =>
                    void replaceMcpTools(a.id, agentMcpServerId, toolNames)
                  }
                  onRefreshMcpServerTools={(mcpServerId) => void refreshMcpServerTools(mcpServerId)}
                />
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function AgentCard(props: {
  agent: AgentPublic;
  expanded: boolean;
  onToggleExpanded: () => void;
  endpoints: EndpointPublic[];
  modelsByEndpointId: Record<string, ModelInfo[] | undefined>;
  onLoadModels: (endpointId: string) => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
  mcpServers: McpServerPublic[];
  mcpStdioEnabled: boolean;
  onAttachMcpServer: (mcpServerId: string) => void;
  onDetachMcpServer: (agentMcpServerId: string) => void;
  onReplaceMcpTools: (agentMcpServerId: string, toolNames: string[]) => void;
  onRefreshMcpServerTools: (mcpServerId: string) => void;
}) {
  const a = props.agent;
  const models = props.modelsByEndpointId[a.endpointId];
  const desc = a.characterDescription?.trim();
  const totalSelectedTools = (a.mcpServers ?? []).reduce((sum, s) => sum + (s.toolNames?.length ?? 0), 0);
  const [tempDraft, setTempDraft] = React.useState<string>(
    typeof a.temperature === "number" && Number.isFinite(a.temperature) ? formatTemperature(a.temperature) : "",
  );
  const [attachServerId, setAttachServerId] = React.useState<string>("");

  React.useEffect(() => {
    setTempDraft(
      typeof a.temperature === "number" && Number.isFinite(a.temperature) ? formatTemperature(a.temperature) : "",
    );
  }, [a.id, a.temperature]);

  const mcpServerById = React.useMemo(() => {
    return Object.fromEntries(props.mcpServers.map((s) => [s.id, s])) as Record<string, McpServerPublic>;
  }, [props.mcpServers]);

  const attachableServers = React.useMemo(() => {
    const attached = new Set((a.mcpServers ?? []).map((s) => s.mcpServerId));
    return props.mcpServers
      .filter((s) => s.enabled)
      .filter((s) => !attached.has(s.id))
      .slice()
      .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0) || x.name.localeCompare(y.name));
  }, [a.mcpServers, props.mcpServers]);

  return (
    <div className="min-w-0 rounded-xl border border-white/10 bg-white/5 p-5">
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
              ID: {a.id}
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
            <Button variant="secondary" size="sm" onClick={() => props.onLoadModels(a.endpointId)}>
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
                onChange={(e) => props.onPatch({ endpointId: e.target.value, selectedModel: null })}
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
                  onChange={(e) => props.onPatch({ selectedModel: e.target.value || null })}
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
                onChange={(e) => props.onPatch({ enabled: e.target.value === "true" })}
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

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Response limit (tokens)</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={a.maxResponseTokens ?? ""}
                placeholder="(optional)"
                inputMode="numeric"
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  props.onPatch({ maxResponseTokens: raw ? Number(raw) : null });
                }}
              />
            </label>

            <div className="grid gap-1 text-sm sm:col-span-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-white/80">Temperature</span>
                {(() => {
                  const temp = tempDraft.trim() ? clampNumber(Number(tempDraft), 0, 2) : 0.7;
                  return (
                    <span className="text-xs text-white/60">
                      {formatTemperature(temp)} — {temperaturePersona(temp)}
                      {!tempDraft.trim() ? <span className="text-white/40"> (unset)</span> : null}
                    </span>
                  );
                })()}
              </div>

              <div className="grid items-center gap-3 sm:grid-cols-[1fr_120px]">
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.01}
                  value={tempDraft.trim() ? clampNumber(Number(tempDraft), 0, 2) : 0.7}
                  onChange={(e) => {
                    setTempDraft(formatTemperature(Number(e.target.value)));
                  }}
                  onPointerUp={() => {
                    const raw = tempDraft.trim();
                    const n = raw ? Number(raw) : NaN;
                    props.onPatch({ temperature: Number.isFinite(n) ? clampNumber(n, 0, 2) : null });
                  }}
                  className="w-full cursor-pointer accent-emerald-400"
                />
                <input
                  type="number"
                  min={0}
                  max={2}
                  step={0.01}
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={tempDraft}
                  onChange={(e) => setTempDraft(e.target.value)}
                  placeholder="(optional)"
                  onBlur={(e) => {
                    const raw = e.target.value.trim();
                    const n = raw ? Number(raw) : NaN;
                    if (!raw) {
                      setTempDraft("");
                      props.onPatch({ temperature: null });
                      return;
                    }
                    if (!Number.isFinite(n)) return;
                    const clamped = clampNumber(n, 0, 2);
                    setTempDraft(formatTemperature(clamped));
                    props.onPatch({ temperature: clamped });
                  }}
                />
              </div>
            </div>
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
                onBlur={(e) => props.onPatch({ characterDescription: e.target.value })}
              />
            </label>
          </div>

          <div className="mt-6 rounded-xl border border-white/10 bg-black/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="text-sm font-semibold">MCP</div>
                <div className="text-xs text-white/60">
                  Attach MCP servers and choose which tools this agent is allowed to use.
                </div>
              </div>
              {totalSelectedTools >= 30 ? (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {totalSelectedTools} tools selected. Capability may degrade at 30+ tools.
                </div>
              ) : null}
            </div>

            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Attach server</span>
                <select
                  className="h-10 min-w-[240px] rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30 disabled:opacity-60"
                  value={attachServerId}
                  onChange={(e) => setAttachServerId(e.target.value)}
                  disabled={!attachableServers.length}
                >
                  <option value="">{attachableServers.length ? "(select)" : "(none available)"}</option>
                  {attachableServers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                size="sm"
                disabled={!attachServerId}
                onClick={() => {
                  if (!attachServerId) return;
                  props.onAttachMcpServer(attachServerId);
                  setAttachServerId("");
                }}
              >
                Attach
              </Button>
              {!props.mcpServers.length ? (
                <span className="text-xs text-white/50">
                  Add servers in Settings → MCP Servers.
                </span>
              ) : null}
              {!props.mcpStdioEnabled ? (
                <span className="text-xs text-white/50">
                  Local process MCP is disabled unless <code>CROSSTALK_ENABLE_MCP_STDIO=1</code> is set.
                </span>
              ) : null}
            </div>

            <div className="mt-4 grid gap-3">
              {(a.mcpServers ?? []).length ? (
                (a.mcpServers ?? [])
                  .slice()
                  .sort((x, y) => (x.sortOrder ?? 0) - (y.sortOrder ?? 0) || x.id.localeCompare(y.id))
                  .map((link) => (
                    <AgentMcpServerCard
                      key={link.id}
                      link={link}
                      server={mcpServerById[link.mcpServerId]}
                      onDetach={() => props.onDetachMcpServer(link.id)}
                      onRefreshServerTools={() => props.onRefreshMcpServerTools(link.mcpServerId)}
                      onReplaceTools={(toolNames) => props.onReplaceMcpTools(link.id, toolNames)}
                    />
                  ))
              ) : (
                <div className="text-xs text-white/60">No MCP servers attached to this agent.</div>
              )}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function AgentMcpServerCard(props: {
  link: AgentPublic["mcpServers"][number];
  server?: McpServerPublic;
  onDetach: () => void;
  onRefreshServerTools: () => void;
  onReplaceTools: (toolNames: string[]) => void;
}) {
  const { link, server } = props;
  const availableTools = server?.tools ?? [];
  const [search, setSearch] = React.useState("");
  const [draft, setDraft] = React.useState<string[]>(link.toolNames ?? []);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    setDraft(link.toolNames ?? []);
  }, [link.id, link.toolNames]);

  const filteredTools = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const tools = availableTools.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return tools;
    return tools.filter((t) => t.name.toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q));
  }, [availableTools, search]);

  const selectedSet = React.useMemo(() => new Set(draft), [draft]);
  const selectedCount = draft.length;
  const availableCount = availableTools.length;
  const canSave = (() => {
    const a = (link.toolNames ?? []).slice().sort().join("\n");
    const b = draft.slice().sort().join("\n");
    return a !== b;
  })();

  const showTools = availableCount > 0;

  async function save() {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      props.onReplaceTools(draft);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-lg border border-white/10 bg-white/5 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="truncate text-sm font-semibold">
              {server?.name ?? "Unknown server"}
            </div>
            {server ? (
              <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                {server.transport === "HTTP" ? "HTTP(S)" : "STDIO"}
              </span>
            ) : null}
            <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
              Selected: {selectedCount}
              {availableCount ? ` / ${availableCount}` : ""}
            </span>
            {selectedCount >= 30 ? (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs text-amber-200">
                30+ tools warning
              </span>
            ) : null}
          </div>
          {server?.baseUrl ? <div className="mt-1 truncate text-xs text-white/50">{server.baseUrl}</div> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={props.onRefreshServerTools} disabled={!server}>
            Refresh tools
          </Button>
          <Button variant="danger" size="sm" onClick={props.onDetach}>
            Detach
          </Button>
        </div>
      </div>

      {!server ? (
        <div className="mt-3 text-xs text-white/60">
          This server is missing (deleted?) or not loaded.
        </div>
      ) : !showTools ? (
        <div className="mt-3 text-xs text-white/60">
          No tools cached yet. Click “Refresh tools” to discover the tool list.
        </div>
      ) : (
        <details className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3">
          <summary className="cursor-pointer text-sm text-white/80">
            Tools ({selectedCount} selected)
          </summary>

          <div className="mt-3 grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="grid gap-1 text-sm">
              <span className="text-white/70">Search</span>
              <input
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter tools…"
              />
            </label>
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setDraft([])}
              >
                Clear
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setDraft(availableTools.map((t) => t.name))}
              >
                Select all
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                className="addNewButton"
                disabled={!canSave || saving}
                onClick={() => void save()}
              >
                Save
              </Button>
            </div>
          </div>

          <div className="mt-3 max-h-64 overflow-auto rounded-md border border-white/10 bg-black/20 p-2">
            <div className="grid gap-2">
              {filteredTools.map((t) => {
                const checked = selectedSet.has(t.name);
                return (
                  <label key={t.name} className="flex items-start gap-2 text-xs text-white/80">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 accent-white"
                      checked={checked}
                      onChange={(e) => {
                        const next = new Set(draft);
                        if (e.target.checked) next.add(t.name);
                        else next.delete(t.name);
                        setDraft(Array.from(next));
                      }}
                    />
                    <span className="min-w-0">
                      <code className="text-white/90">{t.name}</code>
                      {t.description ? (
                        <div className="mt-0.5 text-white/60">{t.description}</div>
                      ) : null}
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </details>
      )}
    </div>
  );
}

