"use client";

import * as React from "react";

import { VOICES, voiceLabel } from "@/lib/voice/voices";
import { AgentAvatar, agentAvatarUrl } from "@/components/agent-avatar";
import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import {
  clampNumber,
  compareByFirstWord,
  formatTemperature,
  providerLabel,
  temperaturePersona,
} from "../_shared/format";
import type {
  AgentPublic,
  EndpointPublic,
  LorebookPublic,
  McpServerPublic,
  ModelInfo,
  ScenarioPublic,
} from "../_shared/types";
import { CharacterFields } from "./character-fields";
import { ImportPanel } from "./import-panel";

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

  const [scenarios, setScenarios] = React.useState<ScenarioPublic[]>([]);
  const [lorebooks, setLorebooks] = React.useState<LorebookPublic[]>([]);
  const [mcpServers, setMcpServers] = React.useState<McpServerPublic[]>([]);

  const [showImport, setShowImport] = React.useState(false);
  const [showCreateAgent, setShowCreateAgent] = React.useState(false);
  const [agentDraft, setAgentDraft] = React.useState<{
    name: string;
    endpointId: string;
    selectedModel: string;
    contextWindowTokens: string;
    temperature: string;
    maxResponseTokens: string;
    voice: string;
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
    voice: "",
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
      voice: "",
      systemPrompt: "",
      characterDescription: "",
      enabled: true,
    });
  }, []);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eps, ags, settings, scs, books, tools] = await Promise.all([
        api<{ endpoints: EndpointPublic[] }>("/api/endpoints"),
        api<{ agents: AgentPublic[] }>("/api/agents"),
        api<{ systemEndpoint?: { endpointId: string | null } }>("/api/settings"),
        api<{ scenarios: ScenarioPublic[] }>("/api/scenarios"),
        api<{ lorebooks: LorebookPublic[] }>("/api/lorebooks"),
        api<{ servers: McpServerPublic[] }>("/api/mcp-servers"),
      ]);
      setScenarios(scs.scenarios);
      setLorebooks(books.lorebooks);
      setMcpServers(tools.servers);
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

  const lastSave = React.useRef<Promise<unknown>>(Promise.resolve());

  async function patchAgent(id: string, patch: Record<string, unknown>) {
    const save = api<{ agent: AgentPublic }>(`/api/agents/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    lastSave.current = save;
    await save;
    await refresh();
  }

  async function exportAgent(id: string, format: "png" | "json") {
    setError(null);
    try {
      // Clicking Export also saves the field being edited; the file should include that edit.
      await lastSave.current;
      window.location.assign(`/api/agents/${id}/export?format=${format}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save the last change");
    }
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
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-danger">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-ink/10 bg-ink/5 p-5">
        <h2 className="text-base font-semibold">Agents (characters)</h2>
        <p className="mt-1 text-sm text-ink/70">
          Agents define the character/persona, model selection, and prompt. Many agents can reuse
          the same endpoint.
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={!endpoints.length}
            onClick={() => {
              setShowCreateAgent(false);
              setShowImport((v) => !v);
            }}
          >
            Import character
          </Button>
          <Button
            variant="secondary"
            size="sm"
            type="button"
            disabled={!endpoints.length}
            className={showCreateAgent ? undefined : "addNewButton"}
            onClick={() => {
              if (showCreateAgent) resetAgentDraft();
              setShowImport(false);
              setShowCreateAgent((v) => !v);
            }}
          >
            {showCreateAgent ? "Cancel" : "Add new agent"}
          </Button>
        </div>

        {!endpoints.length ? (
          <p className="mt-2 text-xs text-ink-faint">
            {systemEndpointId
              ? "No agent endpoints yet. Add one in Settings → Endpoints (below the System Endpoint), then create agents that reuse it."
              : "Add an endpoint first, then create agents that reuse it."}
          </p>
        ) : null}

        {showImport ? (
          <ImportPanel
            endpoints={endpointsSorted}
            modelsByEndpointId={modelsByEndpointId}
            onLoadModels={(endpointId) => void loadModels(endpointId)}
            onImported={() => {
              setShowImport(false);
              void refresh();
            }}
            onCancel={() => setShowImport(false)}
          />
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
                    voice: agentDraft.voice || null,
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
                <span className="text-ink/80">Agent name</span>
                <input
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                  value={agentDraft.name}
                  onChange={(e) => setAgentDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. Jeff"
                  required
                />
              </label>

              <label className="grid gap-1 text-sm">
                <span className="text-ink/80">Endpoint</span>
                <select
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
                <span className="text-ink/80">Model</span>
                {agentDraft.endpointId && modelsByEndpointId[agentDraft.endpointId] ? (
                  <select
                    className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
                  <div className="flex h-10 items-center justify-between gap-3 rounded-md border border-ink/10 bg-well px-3 text-sm">
                    <span className="text-ink-faint">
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
                <span className="text-ink/80">Context window (tokens)</span>
                <input
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
                  <span className="text-ink/80">Temperature</span>
                  {(() => {
                    const temp = clampNumber(Number(agentDraft.temperature || 0.7), 0, 2);
                    return (
                      <span className="text-xs text-ink/60">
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
                    className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
                <span className="text-ink/80">Response limit (tokens)</span>
                <input
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                  value={agentDraft.maxResponseTokens}
                  onChange={(e) => setAgentDraft((d) => ({ ...d, maxResponseTokens: e.target.value }))}
                  placeholder="(optional)"
                  inputMode="numeric"
                />
              </label>

              <label className="grid gap-1 text-sm sm:max-w-[320px]">
                <span className="text-ink/80">Voice</span>
                <select
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                  value={agentDraft.voice}
                  onChange={(e) => setAgentDraft((d) => ({ ...d, voice: e.target.value }))}
                >
                  <option value="">Text only</option>
                  {VOICES.map((v) => (
                    <option key={v} value={v}>
                      {voiceLabel(v)}
                    </option>
                  ))}
                </select>
                <span className="text-xs text-ink-faint">Needs a Qwen3-Omni model.</span>
              </label>
            </div>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">System prompt</span>
              <textarea
                className="min-h-24 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
                value={agentDraft.systemPrompt}
                onChange={(e) => setAgentDraft((d) => ({ ...d, systemPrompt: e.target.value }))}
                placeholder="You are…"
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Character description</span>
              <textarea
                className="min-h-20 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
                value={agentDraft.characterDescription}
                onChange={(e) =>
                  setAgentDraft((d) => ({ ...d, characterDescription: e.target.value }))
                }
                placeholder="Short description used in participant lists"
              />
            </label>

            <label className="flex items-center gap-2 text-sm text-ink/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-ink"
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
            <div className="text-sm text-ink/60">Loading…</div>
          ) : agents.length === 0 ? (
            <div className="text-sm text-ink/60">No agents yet.</div>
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
                  scenarios={scenarios}
                  lorebooks={lorebooks}
                  mcpServers={mcpServers}
                  onRefresh={() => void refresh()}
                  onPatch={(patch) => void patchAgent(a.id, patch)}
                  onExport={(format) => void exportAgent(a.id, format)}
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
  scenarios: ScenarioPublic[];
  lorebooks: LorebookPublic[];
  mcpServers: McpServerPublic[];
  onRefresh: () => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onExport: (format: "png" | "json") => void;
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
    <div className="min-w-0 rounded-xl border border-ink/10 bg-ink/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <AgentAvatar name={a.name} src={agentAvatarUrl(a.id, a.avatarVersion)} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-base font-semibold">
            {a.name}
            {!props.expanded && desc ? (
              <span className="ml-2 font-normal text-ink/60">— {desc}</span>
            ) : null}
          </h4>
          {props.expanded ? (
            <p className="mt-1 text-xs text-ink-faint">
              ID: {a.id}
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink/60 hover:bg-ink/10 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/40"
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
            <span className="rounded-full border border-ink/10 bg-well px-2 py-0.5 text-xs text-ink/70">
              {a.endpoint.name} ({providerLabel(a.endpoint.providerType)})
            </span>
            {a.selectedModel ? (
              <span className="rounded-full border border-ink/10 bg-well px-2 py-0.5 text-xs text-ink/70">
                {a.selectedModel}
              </span>
            ) : null}
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => props.onLoadModels(a.endpointId)}>
              Load models
            </Button>
            <Button
              variant="secondary"
              size="sm"
              title="Character card image, for Crosstalk, SillyTavern and similar apps"
              onClick={() => props.onExport("png")}
            >
              Export PNG card
            </Button>
            <Button
              variant="secondary"
              size="sm"
              title="Character card as text, without the portrait"
              onClick={() => props.onExport("json")}
            >
              Export JSON
            </Button>
            <Button variant="danger" size="sm" onClick={props.onDelete}>
              Delete
            </Button>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Agent name</span>
              <input
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                defaultValue={a.name}
                onBlur={(e) => props.onPatch({ name: e.target.value })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Endpoint</span>
              <select
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
              <span className="text-ink/80">Model</span>
              {models ? (
                <select
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
                <div className="flex h-10 items-center justify-between gap-3 rounded-md border border-ink/10 bg-well px-3 text-sm">
                  <span className={a.selectedModel ? "text-ink/80" : "text-ink-faint"}>
                    {a.selectedModel ?? "(none selected)"}
                  </span>
                  <span className="text-xs text-ink-fainter">Load models to change</span>
                </div>
              )}
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Enabled</span>
              <select
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                value={a.enabled ? "true" : "false"}
                onChange={(e) => props.onPatch({ enabled: e.target.value === "true" })}
              >
                <option value="true">Enabled</option>
                <option value="false">Disabled</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Context window (tokens)</span>
              <input
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
              <span className="text-ink/80">Response limit (tokens)</span>
              <input
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                defaultValue={a.maxResponseTokens ?? ""}
                placeholder="(optional)"
                inputMode="numeric"
                onBlur={(e) => {
                  const raw = e.target.value.trim();
                  props.onPatch({ maxResponseTokens: raw ? Number(raw) : null });
                }}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Voice</span>
              <select
                className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
                value={a.voice ?? ""}
                onChange={(e) => props.onPatch({ voice: e.target.value || null })}
              >
                <option value="">Text only</option>
                {VOICES.map((v) => (
                  <option key={v} value={v}>
                    {voiceLabel(v)}
                  </option>
                ))}
              </select>
              <span className="text-xs text-ink-faint">Needs a Qwen3-Omni model.</span>
            </label>

            <div className="grid gap-1 text-sm sm:col-span-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-ink/80">Temperature</span>
                {(() => {
                  const temp = tempDraft.trim() ? clampNumber(Number(tempDraft), 0, 2) : 0.7;
                  return (
                    <span className="text-xs text-ink/60">
                      {formatTemperature(temp)} — {temperaturePersona(temp)}
                      {!tempDraft.trim() ? <span className="text-ink-fainter"> (unset)</span> : null}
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
                  className="h-10 rounded-md border border-ink/10 bg-well px-3 text-sm outline-none focus:border-ink/30"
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
              <span className="text-ink/80">System prompt</span>
              <textarea
                className="min-h-24 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
                defaultValue={a.systemPrompt}
                onBlur={(e) => props.onPatch({ systemPrompt: e.target.value })}
              />
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-ink/80">Character description</span>
              <textarea
                className="min-h-20 rounded-md border border-ink/10 bg-well px-3 py-2 text-sm outline-none focus:border-ink/30"
                defaultValue={a.characterDescription}
                onBlur={(e) => props.onPatch({ characterDescription: e.target.value })}
              />
            </label>
          </div>

          <CharacterFields
            agent={a}
            scenarios={props.scenarios}
            lorebooks={props.lorebooks}
            mcpServers={props.mcpServers}
            onPatch={props.onPatch}
            onAvatarChanged={props.onRefresh}
          />
        </>
      ) : null}
    </div>
  );
}

