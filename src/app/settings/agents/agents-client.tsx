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
import type { AgentPublic, EndpointPublic, ModelInfo } from "../_shared/types";

export function AgentsClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [endpoints, setEndpoints] = React.useState<EndpointPublic[]>([]);
  const [agents, setAgents] = React.useState<AgentPublic[]>([]);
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
      const [eps, ags, settings] = await Promise.all([
        api<{ endpoints: EndpointPublic[] }>("/api/endpoints"),
        api<{ agents: AgentPublic[] }>("/api/agents"),
        api<{ systemEndpoint?: { endpointId: string | null } }>("/api/settings"),
      ]);
      const sysId = settings.systemEndpoint?.endpointId ?? null;
      setSystemEndpointId(sysId);
      setEndpoints(sysId ? eps.endpoints.filter((e) => e.id !== sysId) : eps.endpoints);
      setAgents(ags.agents);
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
}) {
  const a = props.agent;
  const models = props.modelsByEndpointId[a.endpointId];
  const desc = a.characterDescription?.trim();
  const [tempDraft, setTempDraft] = React.useState<string>(
    typeof a.temperature === "number" && Number.isFinite(a.temperature) ? formatTemperature(a.temperature) : "",
  );

  React.useEffect(() => {
    setTempDraft(
      typeof a.temperature === "number" && Number.isFinite(a.temperature) ? formatTemperature(a.temperature) : "",
    );
  }, [a.id, a.temperature]);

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
        </>
      ) : null}
    </div>
  );
}

