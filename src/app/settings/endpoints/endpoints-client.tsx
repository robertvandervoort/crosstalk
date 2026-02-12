"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";

import { api } from "../_shared/api";
import { compareByFirstWord, providerLabel } from "../_shared/format";
import type {
  ConnectionStatus,
  ConnectModelInfo,
  ConnectResult,
  EndpointPublic,
  ProviderType,
} from "../_shared/types";

function formatModelOptionLabel(m: ConnectModelInfo): string {
  const base = m.label ? `${m.label} (${m.id})` : m.id;
  const parts: string[] = [];
  if (typeof m.loadedContextTokens === "number" && m.loadedContextTokens > 0)
    parts.push(`loaded ${m.loadedContextTokens}`);
  if (typeof m.maxContextTokens === "number" && m.maxContextTokens > 0)
    parts.push(`max ${m.maxContextTokens}`);
  const ctx = parts.length ? ` · ctx ${parts.join(" / ")}` : "";
  return base + ctx;
}

function isDraftBaseUrlApplicable(providerType: ProviderType | ""): boolean {
  return (
    providerType === "LM_STUDIO" ||
    providerType === "VLLM" ||
    providerType === "OPENAI_COMPATIBLE" ||
    providerType === "OLLAMA"
  );
}

function defaultBaseUrlForDraft(providerType: ProviderType): string {
  switch (providerType) {
    case "LM_STUDIO":
      // User-friendly default (local server port 1234).
      return "http://localhost:1234/api/v1";
    case "VLLM":
      return "http://localhost:1234/v1";
    case "OPENAI_COMPATIBLE":
      return "http://localhost:1234/v1";
    case "OLLAMA":
      return "http://localhost:11434";
    case "OPENAI":
    case "ANTHROPIC":
    default:
      return "";
  }
}

function isValidBaseUrlForProviderConnect(providerType: ProviderType, rawBaseUrl: string): boolean {
  if (!isDraftBaseUrlApplicable(providerType)) return true;

  const trimmed = rawBaseUrl.trim();
  if (!trimmed) return false;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return false;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (!url.hostname) return false;
  if (!url.port) return false;

  // Require a non-root path for OpenAI-compatible style servers.
  // (Ollama's base URL is typically just http://host:port.)
  if (providerType !== "OLLAMA") {
    if (!url.pathname || url.pathname === "/") return false;
  }

  return true;
}

export function EndpointsClient() {
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [endpoints, setEndpoints] = React.useState<EndpointPublic[]>([]);
  const [systemEndpoint, setSystemEndpoint] = React.useState<{
    endpointId: string | null;
    selectedModel: string | null;
    maxContextTokens: number | null;
    loadedContextTokens: number | null;
  }>({ endpointId: null, selectedModel: null, maxContextTokens: null, loadedContextTokens: null });

  const [expandedEndpointsById, setExpandedEndpointsById] = React.useState<
    Record<string, boolean>
  >({});

  const [modelsByEndpointId, setModelsByEndpointId] = React.useState<
    Record<string, ConnectModelInfo[] | undefined>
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

  const [connectFailureByEndpointId, setConnectFailureByEndpointId] = React.useState<
    Record<
      string,
      | undefined
      | {
          endpointId: string;
          endpointName: string;
          status: number;
          message: string;
          details?: unknown;
          testedAt: number;
        }
    >
  >({});

  const [endpointTestFailureModal, setEndpointTestFailureModal] = React.useState<null | {
    endpointId: string;
    endpointName: string;
    status: number;
    message: string;
    details?: unknown;
    testedAt: number;
  }>(null);

  const [endpointModelsModal, setEndpointModelsModal] = React.useState<null | {
    endpointId: string;
    endpointName: string;
    models: ConnectModelInfo[];
    connectedAt: number | null;
  }>(null);

  React.useEffect(() => {
    if (!endpointTestFailureModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEndpointTestFailureModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [endpointTestFailureModal]);

  React.useEffect(() => {
    if (!endpointModelsModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEndpointModelsModal(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [endpointModelsModal]);

  const [showCreateEndpoint, setShowCreateEndpoint] = React.useState(false);
  const [endpointDraft, setEndpointDraft] = React.useState<{
    name: string;
    providerType: ProviderType | "";
    baseUrl: string;
    apiKey: string;
    enabled: boolean;
  }>({
    name: "",
    providerType: "",
    baseUrl: "",
    apiKey: "",
    enabled: true,
  });
  const [endpointDraftConnectResult, setEndpointDraftConnectResult] =
    React.useState<ConnectResult | null>(null);
  const [endpointDraftConnecting, setEndpointDraftConnecting] = React.useState(false);

  const endpointDraftCanConnect =
    endpointDraft.providerType !== "" &&
    isValidBaseUrlForProviderConnect(endpointDraft.providerType, endpointDraft.baseUrl);

  const resetEndpointDraft = React.useCallback(() => {
    setEndpointDraft({
      name: "",
      providerType: "",
      baseUrl: "",
      apiKey: "",
      enabled: true,
    });
    setEndpointDraftConnectResult(null);
    setEndpointDraftConnecting(false);
  }, []);

  const [showSystemEndpointSetup, setShowSystemEndpointSetup] = React.useState(false);
  const [systemEndpointDraft, setSystemEndpointDraft] = React.useState<{
    providerType: ProviderType;
    baseUrl: string;
    apiKey: string;
  }>({
    providerType: "OPENAI_COMPATIBLE",
    baseUrl: "",
    apiKey: "",
  });
  const [systemEndpointDraftModels, setSystemEndpointDraftModels] = React.useState<
    ConnectModelInfo[] | null
  >(null);
  const [systemEndpointDraftModelsLoading, setSystemEndpointDraftModelsLoading] =
    React.useState(false);
  const [systemEndpointDraftSelectedModel, setSystemEndpointDraftSelectedModel] =
    React.useState("");

  const resetSystemEndpointDraft = React.useCallback(() => {
    setSystemEndpointDraft({
      providerType: "OPENAI_COMPATIBLE",
      baseUrl: "",
      apiKey: "",
    });
    setSystemEndpointDraftModels(null);
    setSystemEndpointDraftModelsLoading(false);
    setSystemEndpointDraftSelectedModel("");
  }, []);

  const systemEndpointDraftCanConnect = isValidBaseUrlForProviderConnect(
    systemEndpointDraft.providerType,
    systemEndpointDraft.baseUrl,
  );

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [eps, settings] = await Promise.all([
        api<{ endpoints: EndpointPublic[] }>("/api/endpoints"),
        api<{
          systemEndpoint?: {
            endpointId: string | null;
            selectedModel: string | null;
            maxContextTokens: number | null;
            loadedContextTokens: number | null;
          };
        }>("/api/settings"),
      ]);
      setEndpoints(eps.endpoints);
      setSystemEndpoint({
        endpointId: settings.systemEndpoint?.endpointId ?? null,
        selectedModel: settings.systemEndpoint?.selectedModel ?? null,
        maxContextTokens: settings.systemEndpoint?.maxContextTokens ?? null,
        loadedContextTokens: settings.systemEndpoint?.loadedContextTokens ?? null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load endpoints");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Auto-connect endpoints on load/refresh to surface issues early.
  React.useEffect(() => {
    if (loading) return;
    let cancelled = false;
    const run = async () => {
      for (const ep of endpoints) {
        if (cancelled) return;
        // Best-effort: don't spam modals during background connects.
        await runEndpointConnect(ep.id, ep.name, { openModalOnFail: false });
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [endpoints, loading]);

  const toggleEndpointExpanded = React.useCallback((endpointId: string) => {
    setExpandedEndpointsById((prev) => ({
      ...prev,
      [endpointId]: !prev[endpointId],
    }));
  }, []);

  async function connectSystemEndpointDraft() {
    setError(null);
    if (
      !isValidBaseUrlForProviderConnect(systemEndpointDraft.providerType, systemEndpointDraft.baseUrl)
    ) {
      setError(
        "Enter a valid Base URL (protocol, host, and port; plus a path like /v1 if applicable) before connecting.",
      );
      return;
    }
    setSystemEndpointDraftModelsLoading(true);
    try {
      const data = await api<ConnectResult>("/api/endpoints/preview/connect", {
        method: "POST",
        body: JSON.stringify({
          providerType: systemEndpointDraft.providerType,
          baseUrl: systemEndpointDraft.baseUrl || null,
          apiKey: systemEndpointDraft.apiKey || null,
        }),
      });
      if (!data.ok) throw new Error(data.message || "Connect failed");
      setSystemEndpointDraftModels(data.models ?? []);
    } catch (e) {
      setSystemEndpointDraftModels(null);
      setError(e instanceof Error ? e.message : "Failed to load models");
    } finally {
      setSystemEndpointDraftModelsLoading(false);
    }
  }

  async function connectEndpointDraft() {
    setError(null);
    const providerType = endpointDraft.providerType;
    if (!providerType) {
      setError("Select an endpoint type before connecting.");
      return;
    }
    if (!isValidBaseUrlForProviderConnect(providerType, endpointDraft.baseUrl)) {
      setError(
        "Enter a valid Base URL (protocol, host, and port; plus a path like /v1 if applicable) before connecting.",
      );
      return;
    }
    setEndpointDraftConnecting(true);
    try {
      const data = await api<ConnectResult>("/api/endpoints/preview/connect", {
        method: "POST",
        body: JSON.stringify({
          providerType,
          baseUrl: endpointDraft.baseUrl || null,
          apiKey: endpointDraft.apiKey || null,
        }),
      });
      setEndpointDraftConnectResult(data);
      if (!data.ok) {
        setError(data.message || "Connect failed");
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Connect failed";
      setEndpointDraftConnectResult({
        ok: false,
        providerType,
        models: [],
        message,
      });
      setError(message);
    } finally {
      setEndpointDraftConnecting(false);
    }
  }

  function shouldAutoTestAfterEndpointSave(patch: Record<string, unknown>): boolean {
    // Only auto-test when connection details change.
    if (Object.prototype.hasOwnProperty.call(patch, "providerType")) return true;
    if (Object.prototype.hasOwnProperty.call(patch, "baseUrl")) return true;
    if (Object.prototype.hasOwnProperty.call(patch, "apiKey")) return true;
    if (Object.prototype.hasOwnProperty.call(patch, "enabled")) return patch.enabled === true;
    return false;
  }

  async function patchEndpoint(id: string, patch: Record<string, unknown>) {
    const shouldTest = shouldAutoTestAfterEndpointSave(patch);
    await api<{ endpoint: EndpointPublic }>(`/api/endpoints/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
    await refresh();
    if (shouldTest) await runEndpointConnect(id, undefined, { openModalOnFail: true });
  }

  async function patchSystemEndpointSettings(patch: {
    endpointId?: string | null;
    selectedModel?: string | null;
    maxContextTokens?: number | null;
    loadedContextTokens?: number | null;
  }) {
    const res = await api<{
      systemEndpoint: {
        endpointId: string | null;
        selectedModel: string | null;
        maxContextTokens: number | null;
        loadedContextTokens: number | null;
      };
    }>("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({ systemEndpoint: patch }),
    });
    setSystemEndpoint({
      endpointId: res.systemEndpoint.endpointId,
      selectedModel: res.systemEndpoint.selectedModel,
      maxContextTokens: res.systemEndpoint.maxContextTokens ?? null,
      loadedContextTokens: res.systemEndpoint.loadedContextTokens ?? null,
    });
  }

  async function runEndpointConnect(
    id: string,
    endpointNameHint?: string,
    opts?: { openModalOnFail?: boolean },
  ) {
    const openModalOnFail = opts?.openModalOnFail ?? true;
    setError(null);
    setTestingByEndpointId((m) => ({ ...m, [id]: true }));
    setTestResultByEndpointId((m) => ({ ...m, [id]: undefined }));
    setStatusByEndpointId((m) => ({ ...m, [id]: "unknown" }));
    try {
      const res = await fetch(`/api/endpoints/${id}/connect`, { method: "POST" });
      const raw = await res.text().catch(() => "");
      let data: any = null;
      try {
        data = raw ? JSON.parse(raw) : null;
      } catch {
        data = null;
      }

      const now = Date.now();
      if (!res.ok || data?.ok === false) {
        const message =
          typeof data?.message === "string"
            ? data.message
            : raw || `Connect failed (${res.status})`;
        setTestResultByEndpointId((m) => ({ ...m, [id]: message }));
        setStatusByEndpointId((m) => ({ ...m, [id]: "fail" }));
        setTestedAtByEndpointId((m) => ({ ...m, [id]: now }));

        const endpointName =
          String(endpointNameHint || "").trim() ||
          endpoints.find((e) => e.id === id)?.name ||
          "Endpoint";
        const failure = {
          endpointId: id,
          endpointName,
          status: res.status,
          message,
          details: data?.details ?? (raw ? { raw } : undefined),
          testedAt: now,
        };
        setConnectFailureByEndpointId((m) => ({ ...m, [id]: failure }));
        if (openModalOnFail) setEndpointTestFailureModal(failure);
        return;
      }

      const models = Array.isArray(data?.models) ? (data.models as ConnectModelInfo[]) : [];
      setModelsByEndpointId((m) => ({ ...m, [id]: models }));
      setConnectFailureByEndpointId((m) => ({ ...m, [id]: undefined }));
      setTestResultByEndpointId((m) => ({ ...m, [id]: `Models: ${models.length}` }));
      setStatusByEndpointId((m) => ({ ...m, [id]: "ok" }));
      setTestedAtByEndpointId((m) => ({ ...m, [id]: now }));

      // Best-effort: keep System Endpoint context metadata in sync with discovery.
      if (systemEndpoint.endpointId === id && systemEndpoint.selectedModel) {
        const meta = models.find((m) => m.id === systemEndpoint.selectedModel) ?? null;
        const nextMax = meta?.maxContextTokens ?? null;
        const nextLoaded = meta?.loadedContextTokens ?? null;
        if (
          nextMax !== (systemEndpoint.maxContextTokens ?? null) ||
          nextLoaded !== (systemEndpoint.loadedContextTokens ?? null)
        ) {
          try {
            await patchSystemEndpointSettings({
              maxContextTokens: nextMax,
              loadedContextTokens: nextLoaded,
            });
          } catch {
            // ignore (display-only metadata)
          }
        }
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : "Connect failed";
      setTestResultByEndpointId((m) => ({ ...m, [id]: message }));
      setStatusByEndpointId((m) => ({ ...m, [id]: "fail" }));
      const now = Date.now();
      setTestedAtByEndpointId((m) => ({ ...m, [id]: now }));
      const endpointName =
        String(endpointNameHint || "").trim() ||
        endpoints.find((e) => e.id === id)?.name ||
        "Endpoint";
      const failure = {
        endpointId: id,
        endpointName,
        status: 0,
        message,
        details: e instanceof Error ? { name: e.name, message: e.message } : undefined,
        testedAt: now,
      };
      setConnectFailureByEndpointId((m) => ({ ...m, [id]: failure }));
      if (openModalOnFail) setEndpointTestFailureModal(failure);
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

  const systemEndpointId = systemEndpoint.endpointId;
  const systemEndpointPublic = React.useMemo(() => {
    if (!systemEndpointId) return null;
    return endpoints.find((e) => e.id === systemEndpointId) ?? null;
  }, [endpoints, systemEndpointId]);

  const agentEndpointsSorted = React.useMemo(() => {
    return endpoints
      .slice()
      .filter((e) => !systemEndpointId || e.id !== systemEndpointId)
      .sort((a, b) => compareByFirstWord(a.name, b.name) || a.id.localeCompare(b.id));
  }, [endpoints, systemEndpointId]);

  return (
    <div className="space-y-6">
      {endpointTestFailureModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Endpoint connection failed"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Close"
            onClick={() => setEndpointTestFailureModal(null)}
          />
          <div className="relative w-full max-w-2xl rounded-xl border border-white/10 bg-neutral-950 p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Endpoint connection failed</h3>
                <p className="mt-1 text-sm text-white/70">
                  {endpointTestFailureModal.endpointName}
                  {endpointTestFailureModal.status ? ` (HTTP ${endpointTestFailureModal.status})` : ""}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => setEndpointTestFailureModal(null)}
              >
                Close
              </Button>
            </div>

            <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
              <pre className="whitespace-pre-wrap break-words">
                {endpointTestFailureModal.message}
              </pre>
            </div>

            {endpointTestFailureModal.details ? (
              <details className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
                <summary className="cursor-pointer text-sm text-white/80">
                  Technical details
                </summary>
                <pre className="mt-2 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words text-xs text-white/70">
                  {JSON.stringify(endpointTestFailureModal.details, null, 2)}
                </pre>
              </details>
            ) : null}
          </div>
        </div>
      ) : null}

      {endpointModelsModal ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Endpoint models"
        >
          <button
            type="button"
            className="absolute inset-0 bg-black/70"
            aria-label="Close"
            onClick={() => setEndpointModelsModal(null)}
          />
          <div className="relative w-full max-w-2xl rounded-xl border border-white/10 bg-neutral-950 p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-base font-semibold">Models</h3>
                <p className="mt-1 text-sm text-white/70">
                  {endpointModelsModal.endpointName} · {endpointModelsModal.models.length} model
                  {endpointModelsModal.models.length === 1 ? "" : "s"}
                  {endpointModelsModal.connectedAt ? (
                    <span>
                      {" "}
                      · Connected:{" "}
                      {new Date(endpointModelsModal.connectedAt).toLocaleString()}
                    </span>
                  ) : null}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                type="button"
                onClick={() => setEndpointModelsModal(null)}
              >
                Close
              </Button>
            </div>

            <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="max-h-[55vh] overflow-auto">
                {endpointModelsModal.models.length ? (
                  <ul className="space-y-1 text-xs text-white/80">
                    {endpointModelsModal.models
                      .slice()
                      .sort((a, b) => a.id.localeCompare(b.id))
                      .map((m) => (
                        <li key={m.id} className="break-words">
                          <code className="text-white/90">{formatModelOptionLabel(m)}</code>
                        </li>
                      ))}
                  </ul>
                ) : (
                  <div className="text-xs text-white/70">No models reported by this endpoint.</div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">System Endpoint</h2>
        <p className="mt-1 text-sm text-white/70">
          Used for platform utilities like summarization and background tasks. This endpoint has a
          single model selection that applies to all system utilities.
        </p>

        {systemEndpointPublic ? (
          <div className="mt-4">
            <SystemEndpointCard
              endpoint={systemEndpointPublic}
              selectedModel={systemEndpoint.selectedModel}
              maxContextTokens={systemEndpoint.maxContextTokens}
              loadedContextTokens={systemEndpoint.loadedContextTokens}
              expanded={Boolean(expandedEndpointsById[systemEndpointPublic.id])}
              onToggleExpanded={() => toggleEndpointExpanded(systemEndpointPublic.id)}
              models={modelsByEndpointId[systemEndpointPublic.id]}
              testing={Boolean(testingByEndpointId[systemEndpointPublic.id])}
              testResult={testResultByEndpointId[systemEndpointPublic.id]}
              status={statusByEndpointId[systemEndpointPublic.id]}
              testedAt={testedAtByEndpointId[systemEndpointPublic.id]}
              onConnect={() =>
                void runEndpointConnect(systemEndpointPublic.id, "System Endpoint", {
                  openModalOnFail: true,
                })
              }
              onOpenModels={
                modelsByEndpointId[systemEndpointPublic.id] !== undefined
                  ? () =>
                      setEndpointModelsModal({
                        endpointId: systemEndpointPublic.id,
                        endpointName: "System Endpoint",
                        models: modelsByEndpointId[systemEndpointPublic.id] ?? [],
                        connectedAt: testedAtByEndpointId[systemEndpointPublic.id] ?? null,
                      })
                  : undefined
              }
              onOpenFailureDetails={
                connectFailureByEndpointId[systemEndpointPublic.id]
                  ? () =>
                      setEndpointTestFailureModal(
                        connectFailureByEndpointId[systemEndpointPublic.id] ?? null,
                      )
                  : undefined
              }
              onPatch={(patch) => void patchEndpoint(systemEndpointPublic.id, patch)}
              onSelectModel={async (modelId) => {
                setError(null);
                try {
                  const meta =
                    (modelsByEndpointId[systemEndpointPublic.id] ?? []).find((m) => m.id === modelId) ??
                    null;
                  await patchSystemEndpointSettings({
                    selectedModel: modelId,
                    maxContextTokens: meta?.maxContextTokens ?? null,
                    loadedContextTokens: meta?.loadedContextTokens ?? null,
                  });
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed to save system model");
                }
              }}
              onDelete={async () => {
                if (
                  !confirm(
                    "Delete the System Endpoint? This may break system utilities that rely on it.",
                  )
                )
                  return;
                setError(null);
                try {
                  await fetch(`/api/endpoints/${systemEndpointPublic.id}`, { method: "DELETE" });
                  await patchSystemEndpointSettings({
                    endpointId: null,
                    selectedModel: null,
                  });
                  setShowSystemEndpointSetup(false);
                  resetSystemEndpointDraft();
                  await refresh();
                } catch (e) {
                  setError(e instanceof Error ? e.message : "Failed to delete system endpoint");
                }
              }}
            />
          </div>
        ) : (
          <>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button
                variant="secondary"
                size="sm"
                type="button"
                className={showSystemEndpointSetup ? undefined : "addNewButton"}
                onClick={() => {
                  if (showSystemEndpointSetup) resetSystemEndpointDraft();
                  setShowSystemEndpointSetup((v) => !v);
                }}
              >
                {showSystemEndpointSetup ? "Cancel" : "Set up system endpoint"}
              </Button>
            </div>

            {showSystemEndpointSetup ? (
              <form
                className="mt-4 grid gap-4"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setError(null);
                  const modelId = systemEndpointDraftSelectedModel.trim();
                  if (!modelId) {
                    setError("Select a system model before saving.");
                    return;
                  }
                  try {
                    const created = await api<{ endpoint: EndpointPublic }>("/api/endpoints", {
                      method: "POST",
                      body: JSON.stringify({
                        name: "System Endpoint",
                        providerType: systemEndpointDraft.providerType,
                        baseUrl: systemEndpointDraft.baseUrl || null,
                        apiKey: systemEndpointDraft.apiKey || null,
                        sortOrder: endpoints.length,
                      }),
                    });
                    try {
                      const meta =
                        (systemEndpointDraftModels ?? []).find((m) => m.id === modelId) ?? null;
                      await patchSystemEndpointSettings({
                        endpointId: created.endpoint.id,
                        selectedModel: modelId,
                        maxContextTokens: meta?.maxContextTokens ?? null,
                        loadedContextTokens: meta?.loadedContextTokens ?? null,
                      });
                    } catch (err) {
                      // Avoid leaving an orphaned endpoint if system settings save fails.
                      try {
                        await fetch(`/api/endpoints/${created.endpoint.id}`, { method: "DELETE" });
                      } catch {
                        // ignore
                      }
                      throw err;
                    }
                    resetSystemEndpointDraft();
                    setShowSystemEndpointSetup(false);
                    await refresh();
                    await runEndpointConnect(created.endpoint.id, "System Endpoint", {
                      openModalOnFail: true,
                    });
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Failed to create system endpoint");
                  }
                }}
              >
                <div className="grid gap-2">
                  <label className="grid gap-1 text-sm">
                    <span className="text-white/80">Endpoint type</span>
                    <select
                      className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                      value={systemEndpointDraft.providerType}
                      onChange={(e) => {
                        const next = e.target.value as ProviderType;
                        setSystemEndpointDraft((d) => {
                          const prevType = d.providerType;
                          const prevDefault = defaultBaseUrlForDraft(prevType);
                          const nextDefault = defaultBaseUrlForDraft(next);
                          const shouldReplace =
                            !d.baseUrl.trim() || (prevDefault && d.baseUrl.trim() === prevDefault);
                          return {
                            ...d,
                            providerType: next,
                            baseUrl: isDraftBaseUrlApplicable(next)
                              ? shouldReplace
                                ? nextDefault
                                : d.baseUrl
                              : "",
                          };
                        });
                        setSystemEndpointDraftModels(null);
                        setSystemEndpointDraftSelectedModel("");
                      }}
                    >
                      <option value="LM_STUDIO">{providerLabel("LM_STUDIO")}</option>
                      <option value="VLLM">{providerLabel("VLLM")}</option>
                      <option value="OPENAI_COMPATIBLE">{providerLabel("OPENAI_COMPATIBLE")}</option>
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
                      value={systemEndpointDraft.baseUrl}
                      onChange={(e) => {
                        const next = e.target.value;
                        setSystemEndpointDraft((d) => ({ ...d, baseUrl: next }));
                        setSystemEndpointDraftModels(null);
                        setSystemEndpointDraftSelectedModel("");
                      }}
                      disabled={!isDraftBaseUrlApplicable(systemEndpointDraft.providerType)}
                      placeholder={
                        isDraftBaseUrlApplicable(systemEndpointDraft.providerType)
                          ? defaultBaseUrlForDraft(systemEndpointDraft.providerType)
                          : "(not applicable)"
                      }
                    />
                  </label>

                  <label className="grid gap-1 text-sm">
                    <span className="text-white/80">API key (if required)</span>
                    <input
                      className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                      type="password"
                      value={systemEndpointDraft.apiKey}
                      onChange={(e) => {
                        const next = e.target.value;
                        setSystemEndpointDraft((d) => ({ ...d, apiKey: next }));
                        setSystemEndpointDraftModels(null);
                        setSystemEndpointDraftSelectedModel("");
                      }}
                      placeholder="Stored encrypted"
                    />
                  </label>
                </div>

                <div className="flex justify-center">
                  <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    className={`w-full max-w-lg ${systemEndpointDraftCanConnect ? "addNewButton" : ""}`}
                    onClick={() => void connectSystemEndpointDraft()}
                    disabled={!systemEndpointDraftCanConnect || systemEndpointDraftModelsLoading}
                  >
                    {systemEndpointDraftModelsLoading
                      ? "Connecting…"
                      : systemEndpointDraftModels
                        ? "Reconnect"
                        : "Connect"}
                  </Button>
                </div>

                <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                  <div className="grid gap-0.5">
                    <div className="text-sm font-medium text-white/80">
                      System model (required)
                    </div>
                    <div className="text-xs text-white/60">
                      This model is used for system utilities like summarization.
                    </div>
                  </div>

                  <div className="mt-3 grid gap-2">
                    <label className="grid gap-1 text-sm">
                      <span className="text-white/80">Model</span>
                      <select
                        className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30 disabled:opacity-60"
                        value={systemEndpointDraftSelectedModel}
                        disabled={!systemEndpointDraftModels || systemEndpointDraftModelsLoading}
                        onChange={(e) => setSystemEndpointDraftSelectedModel(e.target.value)}
                      >
                        <option value="" disabled>
                          {systemEndpointDraftModels
                            ? "(select a model)"
                            : "Connect to select"}
                        </option>
                        {(systemEndpointDraftModels ?? []).map((m) => (
                          <option key={m.id} value={m.id}>
                            {formatModelOptionLabel(m)}
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-white/50">
                        You won’t be able to save the System Endpoint until a model is selected.
                      </p>
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      resetSystemEndpointDraft();
                      setShowSystemEndpointSetup(false);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="default"
                    className="addNewButton"
                    disabled={!systemEndpointDraftSelectedModel.trim()}
                  >
                    Save system endpoint
                  </Button>
                </div>
              </form>
            ) : (
              <div className="mt-4 rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/70">
                Not configured yet.
              </div>
            )}
          </>
        )}
      </section>

      <section className="rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="text-base font-semibold">Agent endpoints (connection configs)</h2>
        <p className="mt-1 text-sm text-white/70">
          Configure host/port/credentials once, then reuse the endpoint across many agents.
        </p>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="secondary"
            size="sm"
            type="button"
            className={showCreateEndpoint ? undefined : "addNewButton"}
            onClick={() => {
              if (showCreateEndpoint) resetEndpointDraft();
              setShowCreateEndpoint((v) => !v);
            }}
          >
            {showCreateEndpoint ? "Cancel" : "Add new endpoint"}
          </Button>
        </div>

        {showCreateEndpoint ? (
          <form
            className="mt-4 grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              if (!endpointDraft.providerType) {
                setError("Select an endpoint type before saving.");
                return;
              }
              if (!endpointDraftConnectResult || !endpointDraftConnectResult.ok) {
                setError("Please Connect successfully before saving this endpoint.");
                return;
              }
              try {
                const created = await api<{ endpoint: EndpointPublic }>("/api/endpoints", {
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
                resetEndpointDraft();
                setShowCreateEndpoint(false);
                await refresh();
                await runEndpointConnect(created.endpoint.id, created.endpoint.name, {
                  openModalOnFail: true,
                });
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
                  onChange={(e) => setEndpointDraft((d) => ({ ...d, name: e.target.value }))}
                  placeholder="e.g. My vLLM box"
                  required
                />
              </label>

              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Endpoint type</span>
                <select
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={endpointDraft.providerType}
                  onChange={(e) => {
                    const next = e.target.value as ProviderType;
                    setEndpointDraft((d) => {
                      const prevType = d.providerType;
                      const prevDefault = prevType ? defaultBaseUrlForDraft(prevType) : "";
                      const nextDefault = defaultBaseUrlForDraft(next);
                      const shouldReplace =
                        !d.baseUrl.trim() || (prevDefault && d.baseUrl.trim() === prevDefault);
                      return {
                        ...d,
                        providerType: next,
                        baseUrl: isDraftBaseUrlApplicable(next)
                          ? shouldReplace
                            ? nextDefault
                            : d.baseUrl
                          : "",
                      };
                    });
                    setEndpointDraftConnectResult(null);
                  }}
                >
                  <option value="" disabled>
                    (select a type)
                  </option>
                  <option value="LM_STUDIO">{providerLabel("LM_STUDIO")}</option>
                  <option value="VLLM">{providerLabel("VLLM")}</option>
                  <option value="OPENAI_COMPATIBLE">
                    {providerLabel("OPENAI_COMPATIBLE")}
                  </option>
                  <option value="OPENAI">{providerLabel("OPENAI")}</option>
                  <option value="ANTHROPIC">{providerLabel("ANTHROPIC")}</option>
                  <option value="OLLAMA">{providerLabel("OLLAMA")}</option>
                </select>
              </label>
            </div>

            <div className="grid items-start gap-2 sm:grid-cols-2">
              <label className="grid gap-1 text-sm">
                <span className="text-white/80">Base URL (if applicable)</span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  value={endpointDraft.baseUrl}
                  onChange={(e) => {
                    setEndpointDraft((d) => ({ ...d, baseUrl: e.target.value }));
                    setEndpointDraftConnectResult(null);
                  }}
                  disabled={
                    !endpointDraft.providerType || !isDraftBaseUrlApplicable(endpointDraft.providerType)
                  }
                  placeholder={
                    !endpointDraft.providerType
                      ? "Select endpoint type first"
                      : isDraftBaseUrlApplicable(endpointDraft.providerType)
                        ? defaultBaseUrlForDraft(endpointDraft.providerType as ProviderType)
                        : "(not applicable)"
                  }
                />
                {!endpointDraft.providerType ? (
                  <span className="text-xs text-white/50">
                    Choose an endpoint type to see a suggested base URL.
                  </span>
                ) : null}
              </label>

              <label className="grid gap-1 text-sm">
                <span className="text-white/80">API key (if required)</span>
                <input
                  className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                  type="password"
                  value={endpointDraft.apiKey}
                  onChange={(e) => {
                    setEndpointDraft((d) => ({ ...d, apiKey: e.target.value }));
                    setEndpointDraftConnectResult(null);
                  }}
                  placeholder="Stored encrypted"
                />
              </label>
            </div>

            <div className="flex justify-center">
              <Button
                type="button"
                variant="secondary"
                size="lg"
                className={`w-full max-w-lg ${endpointDraftCanConnect ? "addNewButton" : ""}`}
                onClick={() => void connectEndpointDraft()}
                disabled={!endpointDraftCanConnect || endpointDraftConnecting}
              >
                {endpointDraftConnecting
                  ? "Connecting…"
                  : endpointDraftConnectResult?.ok
                    ? "Reconnect"
                    : "Connect"}
              </Button>
            </div>

            <div className="rounded-lg border border-white/10 bg-black/20 p-3">
              <div className="grid gap-0.5">
                <div className="text-sm font-medium text-white/80">Connection</div>
                <div className="text-xs text-white/60">
                  Connect must succeed before you can save this endpoint.
                </div>
              </div>
              <div className="mt-2 text-xs text-white/70">
                {endpointDraftConnectResult?.ok
                  ? `Connected · Models: ${endpointDraftConnectResult.models.length}`
                  : endpointDraftConnectResult
                    ? `Failed: ${endpointDraftConnectResult.message}`
                    : "Not connected"}
              </div>
            </div>

            <label className="flex items-center gap-2 text-sm text-white/80">
              <input
                type="checkbox"
                className="h-4 w-4 accent-white"
                checked={endpointDraft.enabled}
                onChange={(e) => setEndpointDraft((d) => ({ ...d, enabled: e.target.checked }))}
              />
              Enabled
            </label>

            <div className="flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  resetEndpointDraft();
                  setShowCreateEndpoint(false);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                className="addNewButton"
                disabled={
                  endpointDraftConnecting ||
                  !endpointDraftConnectResult?.ok ||
                  !endpointDraft.name.trim() ||
                  !endpointDraft.providerType
                }
              >
                Save endpoint
              </Button>
            </div>
          </form>
        ) : null}

        <div className="mt-6 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">Configured agent endpoints</h3>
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
          ) : agentEndpointsSorted.length === 0 ? (
            <div className="text-sm text-white/60">No agent endpoints yet.</div>
          ) : (
            <div className="grid gap-4">
              {agentEndpointsSorted.map((ep) => (
                <EndpointCard
                  key={ep.id}
                  endpoint={ep}
                  expanded={Boolean(expandedEndpointsById[ep.id])}
                  onToggleExpanded={() => toggleEndpointExpanded(ep.id)}
                  models={modelsByEndpointId[ep.id]}
                  testing={Boolean(testingByEndpointId[ep.id])}
                  testResult={testResultByEndpointId[ep.id]}
                  status={statusByEndpointId[ep.id]}
                  testedAt={testedAtByEndpointId[ep.id]}
                  onConnect={() =>
                    void runEndpointConnect(ep.id, ep.name, { openModalOnFail: true })
                  }
                  onOpenModels={
                    modelsByEndpointId[ep.id] !== undefined
                      ? () =>
                          setEndpointModelsModal({
                            endpointId: ep.id,
                            endpointName: ep.name,
                            models: modelsByEndpointId[ep.id] ?? [],
                            connectedAt: testedAtByEndpointId[ep.id] ?? null,
                          })
                      : undefined
                  }
                  onOpenFailureDetails={
                    connectFailureByEndpointId[ep.id]
                      ? () =>
                          setEndpointTestFailureModal(connectFailureByEndpointId[ep.id] ?? null)
                      : undefined
                  }
                  onPatch={(patch) => void patchEndpoint(ep.id, patch)}
                  onDelete={() => void deleteEndpoint(ep.id)}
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
  expanded: boolean;
  onToggleExpanded: () => void;
  models: ConnectModelInfo[] | undefined;
  testing: boolean;
  testResult: string | undefined;
  status: ConnectionStatus | undefined;
  testedAt: number | undefined;
  onConnect: () => void;
  onOpenModels?: () => void;
  onOpenFailureDetails?: () => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const ep = props.endpoint;
  const [apiKeyDraft, setApiKeyDraft] = React.useState("");
  const apiKeyActionLabel = ep.hasApiKey ? "Update key" : "Save key";
  const baseUrlKey = `${ep.providerType}|${ep.baseUrl ?? ""}`;

  const statusLabel = props.testing
    ? "Connecting…"
    : props.status === "ok"
      ? "Connected"
      : props.status === "fail"
        ? "Failed"
        : "Not connected";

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
            {props.status === "fail" && props.onOpenFailureDetails ? (
              <button
                type="button"
                className={`cursor-pointer rounded-full border px-2 py-0.5 text-xs ${statusClasses}`}
                onClick={props.onOpenFailureDetails}
                aria-label="View connection error details"
              >
                {statusLabel}
              </button>
            ) : (
              <span className={`rounded-full border px-2 py-0.5 text-xs ${statusClasses}`}>
                {statusLabel}
              </span>
            )}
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
              ID: {ep.id}
              {props.testedAt ? (
                <span> · Last connected: {new Date(props.testedAt).toLocaleString()}</span>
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
              variant="secondary"
              size="sm"
              onClick={props.onConnect}
              disabled={props.testing}
            >
              Connect
            </Button>
            <Button variant="danger" size="sm" onClick={props.onDelete}>
              Delete
            </Button>
          </div>

          {props.testResult ? (
            props.status === "ok" && props.models !== undefined && props.onOpenModels ? (
              <button
                type="button"
                className="mt-3 w-full rounded-lg border border-white/10 bg-black/20 p-3 text-left text-xs text-white/80 hover:border-white/20 hover:bg-black/30"
                onClick={props.onOpenModels}
                aria-label="View models"
              >
                {props.testResult}
              </button>
            ) : (
              <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/80">
                {props.testResult}
              </div>
            )
          ) : props.testing ? (
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/70">
              Connecting…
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
                onChange={(e) => {
                  const nextType = e.target.value as ProviderType;
                  const current = String(ep.baseUrl ?? "").trim();
                  const prevDefault = defaultBaseUrlForDraft(ep.providerType);
                  const nextDefault = defaultBaseUrlForDraft(nextType);
                  const shouldReplace =
                    !current || (prevDefault && current === prevDefault);

                  const patch: Record<string, unknown> = { providerType: nextType };
                  if (isDraftBaseUrlApplicable(nextType)) {
                    if (shouldReplace) patch.baseUrl = nextDefault;
                  } else if (shouldReplace) {
                    patch.baseUrl = null;
                  }
                  props.onPatch(patch);
                }}
              >
                <option value="LM_STUDIO">{providerLabel("LM_STUDIO")}</option>
                <option value="VLLM">{providerLabel("VLLM")}</option>
                <option value="OPENAI_COMPATIBLE">{providerLabel("OPENAI_COMPATIBLE")}</option>
                <option value="OPENAI">{providerLabel("OPENAI")}</option>
                <option value="ANTHROPIC">{providerLabel("ANTHROPIC")}</option>
                <option value="OLLAMA">{providerLabel("OLLAMA")}</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Base URL</span>
              <input
                key={baseUrlKey}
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
                onChange={(e) => props.onPatch({ enabled: e.target.value === "true" })}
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
                placeholder={ep.hasApiKey ? "Enter new key to update" : "Enter key to save"}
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
                    if (!confirm("Clear the stored API key for this endpoint?")) return;
                    props.onPatch({ apiKey: null });
                    setApiKeyDraft("");
                  }}
                >
                  Clear key
                </Button>
              ) : null}
              <p className="text-xs text-white/50">Stored encrypted; not displayed after save.</p>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function SystemEndpointCard(props: {
  endpoint: EndpointPublic;
  selectedModel: string | null;
  maxContextTokens: number | null;
  loadedContextTokens: number | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  models: ConnectModelInfo[] | undefined;
  testing: boolean;
  testResult: string | undefined;
  status: ConnectionStatus | undefined;
  testedAt: number | undefined;
  onConnect: () => void;
  onOpenModels?: () => void;
  onOpenFailureDetails?: () => void;
  onPatch: (patch: Record<string, unknown>) => void;
  onSelectModel: (modelId: string) => void;
  onDelete: () => void;
}) {
  const ep = props.endpoint;
  const [apiKeyDraft, setApiKeyDraft] = React.useState("");
  const apiKeyActionLabel = ep.hasApiKey ? "Update key" : "Save key";
  const baseUrlKey = `${ep.providerType}|${ep.baseUrl ?? ""}`;

  const statusLabel = props.testing
    ? "Connecting…"
    : props.status === "ok"
      ? "Connected"
      : props.status === "fail"
        ? "Failed"
        : "Not connected";

  const statusClasses = props.testing
    ? "border-yellow-500/30 bg-yellow-500/10 text-yellow-200"
    : props.status === "ok"
      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
      : props.status === "fail"
        ? "border-red-500/30 bg-red-500/10 text-red-200"
        : "border-white/10 bg-black/20 text-white/70";

  const selectedMeta =
    props.selectedModel && props.models
      ? props.models.find((m) => m.id === props.selectedModel) ?? null
      : null;
  const loadedCtx = selectedMeta?.loadedContextTokens ?? props.loadedContextTokens ?? null;
  const maxCtx = selectedMeta?.maxContextTokens ?? props.maxContextTokens ?? null;

  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-base font-semibold">System Endpoint</h4>
            {props.status === "fail" && props.onOpenFailureDetails ? (
              <button
                type="button"
                className={`cursor-pointer rounded-full border px-2 py-0.5 text-xs ${statusClasses}`}
                onClick={props.onOpenFailureDetails}
                aria-label="View connection error details"
              >
                {statusLabel}
              </button>
            ) : (
              <span className={`rounded-full border px-2 py-0.5 text-xs ${statusClasses}`}>
                {statusLabel}
              </span>
            )}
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
            {props.expanded ? (
              props.selectedModel ? (
                <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                  Model: {props.selectedModel}
                </span>
              ) : (
                <span className="rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-xs text-red-200">
                  Model not selected
                </span>
              )
            ) : null}
            {props.expanded && props.selectedModel && (loadedCtx || maxCtx) ? (
              <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 text-xs text-white/70">
                Ctx: {loadedCtx ? `loaded ${loadedCtx}` : "loaded ?"}
                {maxCtx ? ` / max ${maxCtx}` : ""}
              </span>
            ) : null}
          </div>

          {!props.expanded && ep.baseUrl ? (
            <div className="truncate text-xs text-white/50">{ep.baseUrl}</div>
          ) : null}

          {props.expanded ? (
            <p className="text-xs text-white/50">
              Endpoint ID: {ep.id}
              {props.testedAt ? (
                <span> · Last connected: {new Date(props.testedAt).toLocaleString()}</span>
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
              variant="secondary"
              size="sm"
              onClick={props.onConnect}
              disabled={props.testing}
            >
              Connect
            </Button>
            <Button variant="danger" size="sm" onClick={props.onDelete}>
              Delete
            </Button>
          </div>

          {props.testResult ? (
            props.status === "ok" && props.models !== undefined && props.onOpenModels ? (
              <button
                type="button"
                className="mt-3 w-full rounded-lg border border-white/10 bg-black/20 p-3 text-left text-xs text-white/80 hover:border-white/20 hover:bg-black/30"
                onClick={props.onOpenModels}
                aria-label="View models"
              >
                {props.testResult}
              </button>
            ) : (
              <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/80">
                {props.testResult}
              </div>
            )
          ) : props.testing ? (
            <div className="mt-3 rounded-lg border border-white/10 bg-black/20 p-3 text-xs text-white/70">
              Connecting…
            </div>
          ) : null}

          {!props.selectedModel ? (
            <div className="mt-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
              System utilities require a model selection. Connect and choose one to use the System
              Endpoint.
            </div>
          ) : null}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="text-white/80">Model (used by system utilities)</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30 disabled:opacity-60"
                value={props.selectedModel ?? ""}
                disabled={!props.models}
                onChange={(e) => {
                  const next = e.target.value;
                  if (!next) return;
                  props.onSelectModel(next);
                }}
              >
                <option value="" disabled>
                  {props.models ? "(select a model)" : "Connect to select"}
                </option>
                {(props.models ?? []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {formatModelOptionLabel(m)}
                  </option>
                ))}
              </select>
              <p className="text-xs text-white/50">
                This selection is global and applies to all system utilities.
              </p>
            </label>

            <label className="grid gap-1 text-sm">
              <span className="text-white/80">Endpoint type</span>
              <select
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                value={ep.providerType}
                onChange={(e) => {
                  const nextType = e.target.value as ProviderType;
                  const current = String(ep.baseUrl ?? "").trim();
                  const prevDefault = defaultBaseUrlForDraft(ep.providerType);
                  const nextDefault = defaultBaseUrlForDraft(nextType);
                  const shouldReplace =
                    !current || (prevDefault && current === prevDefault);

                  const patch: Record<string, unknown> = { providerType: nextType };
                  if (isDraftBaseUrlApplicable(nextType)) {
                    if (shouldReplace) patch.baseUrl = nextDefault;
                  } else if (shouldReplace) {
                    patch.baseUrl = null;
                  }
                  props.onPatch(patch);
                }}
              >
                <option value="LM_STUDIO">{providerLabel("LM_STUDIO")}</option>
                <option value="VLLM">{providerLabel("VLLM")}</option>
                <option value="OPENAI_COMPATIBLE">{providerLabel("OPENAI_COMPATIBLE")}</option>
                <option value="OPENAI">{providerLabel("OPENAI")}</option>
                <option value="ANTHROPIC">{providerLabel("ANTHROPIC")}</option>
                <option value="OLLAMA">{providerLabel("OLLAMA")}</option>
              </select>
            </label>

            <label className="grid gap-1 text-sm sm:col-span-2">
              <span className="text-white/80">Base URL</span>
              <input
                key={baseUrlKey}
                className="h-10 rounded-md border border-white/10 bg-black/20 px-3 text-sm outline-none focus:border-white/30"
                defaultValue={ep.baseUrl ?? ""}
                placeholder="(optional)"
                onBlur={(e) => props.onPatch({ baseUrl: e.target.value || null })}
              />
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
                placeholder={ep.hasApiKey ? "Enter new key to update" : "Enter key to save"}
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
                    if (!confirm("Clear the stored API key for this endpoint?")) return;
                    props.onPatch({ apiKey: null });
                    setApiKeyDraft("");
                  }}
                >
                  Clear key
                </Button>
              ) : null}
              <p className="text-xs text-white/50">Stored encrypted; not displayed after save.</p>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

