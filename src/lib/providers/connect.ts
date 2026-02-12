import type { EndpointProviderType } from "@prisma/client";

import { createAnthropicAdapter } from "@/lib/providers/anthropic";
import { createOpenAIAdapter } from "@/lib/providers/openai";
import { createOpenAICompatibleAdapter } from "@/lib/providers/openai_compatible";

export type ConnectModelInfo = {
  id: string;
  label?: string;
  kind?: string;
  state?: string;
  capabilities?: string[];
  maxContextTokens?: number | null;
  loadedContextTokens?: number | null;
};

export type ConnectWarning = {
  message: string;
  details?: unknown;
};

export type ConnectResult =
  | {
      ok: true;
      providerType: EndpointProviderType;
      models: ConnectModelInfo[];
      warnings?: ConnectWarning[];
    }
  | {
      ok: false;
      providerType: EndpointProviderType;
      models: ConnectModelInfo[];
      message: string;
      details?: unknown;
    };

function urlJoin(baseUrl: string, path: string): string {
  return new URL(path, baseUrl).toString();
}

function buildAuthHeaders(apiKey: string | null): HeadersInit {
  if (!apiKey) return {};
  return { Authorization: `Bearer ${apiKey}` };
}

async function fetchJsonOrThrow(params: {
  url: string;
  init: RequestInit;
  label: string;
}): Promise<unknown> {
  const res = await fetch(params.url, params.init);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${params.label} failed (${res.status}): ${body || res.statusText}`);
  }
  return await res.json();
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length) as any;
  let next = 0;
  const workers = new Array(Math.min(concurrency, items.length)).fill(0).map(async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) break;
      results[i] = await fn(items[i]!, i);
    }
  });
  await Promise.all(workers);
  return results;
}

// -------------------------
// LM Studio introspection
// -------------------------

type LMStudioModelsResponse = {
  data?: Array<{
    id?: string;
    type?: string;
    state?: string;
    max_context_length?: number;
    loaded_context_length?: number;
    capabilities?: string[];
  }>;
};

async function connectLmStudio(params: {
  providerType: EndpointProviderType;
  baseUrl: string;
  apiKey: string | null;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const { providerType, baseUrl, apiKey, signal } = params;
  try {
    const json = (await fetchJsonOrThrow({
      url: urlJoin(baseUrl, "/api/v0/models"),
      init: { method: "GET", headers: { ...buildAuthHeaders(apiKey) }, signal },
      label: "LM Studio model listing",
    })) as LMStudioModelsResponse;

    const models = (json.data ?? [])
      .map((m) => ({
        id: String(m.id || "").trim(),
        kind: m.type ? String(m.type) : undefined,
        state: m.state ? String(m.state) : undefined,
        capabilities: Array.isArray(m.capabilities)
          ? m.capabilities.map((c) => String(c)).filter(Boolean)
          : undefined,
        maxContextTokens:
          typeof m.max_context_length === "number" && Number.isFinite(m.max_context_length)
            ? m.max_context_length
            : null,
        loadedContextTokens:
          typeof m.loaded_context_length === "number" && Number.isFinite(m.loaded_context_length)
            ? m.loaded_context_length
            : null,
      }))
      .filter((m) => m.id)
      .sort((a, b) => a.id.localeCompare(b.id));

    return { ok: true, providerType, models };
  } catch (err) {
    const message = err instanceof Error ? err.message : "LM Studio connect failed";
    return { ok: false, providerType, models: [], message, details: err };
  }
}

// -------------------------
// Ollama introspection
// -------------------------

type OllamaTagsResponse = {
  models?: Array<{
    name?: string;
    model?: string;
  }>;
};

type OllamaPsResponse = {
  models?: Array<{
    name?: string;
    model?: string;
  }>;
};

type OllamaShowResponse = {
  parameters?: string;
  capabilities?: string[];
  details?: { family?: string; families?: string[] };
  model_info?: Record<string, unknown>;
};

function parseOllamaNumCtx(parametersText: string): number | null {
  const text = String(parametersText || "");
  // `parameters` is a text blob, often contains a line like: `num_ctx 2048`
  const m = text.match(/(?:^|\n)\s*num_ctx\s+(\d+)\s*(?:\n|$)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function extractOllamaMaxContext(modelInfo: Record<string, unknown> | undefined): number | null {
  if (!modelInfo) return null;
  let best: number | null = null;
  for (const [k, v] of Object.entries(modelInfo)) {
    if (!k.endsWith(".context_length")) continue;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isFinite(n) || n <= 0) continue;
    best = best === null ? n : Math.max(best, n);
  }
  return best;
}

async function connectOllama(params: {
  providerType: EndpointProviderType;
  baseUrl: string;
  apiKey: string | null;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const { providerType, baseUrl, apiKey, signal } = params;
  try {
    const tags = (await fetchJsonOrThrow({
      url: urlJoin(baseUrl, "/api/tags"),
      init: { method: "GET", headers: { ...buildAuthHeaders(apiKey) }, signal },
      label: "Ollama model listing",
    })) as OllamaTagsResponse;

    const running = (await fetchJsonOrThrow({
      url: urlJoin(baseUrl, "/api/ps"),
      init: { method: "GET", headers: { ...buildAuthHeaders(apiKey) }, signal },
      label: "Ollama running models",
    }).catch(() => ({ models: [] }))) as OllamaPsResponse;

    const runningNames = new Set(
      (running.models ?? [])
        .map((m) => String(m.name || m.model || "").trim())
        .filter(Boolean),
    );

    const modelIds = (tags.models ?? [])
      .map((m) => String(m.name || m.model || "").trim())
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    const warnings: ConnectWarning[] = [];

    const models = await mapWithConcurrency(modelIds, 4, async (id) => {
      try {
        const show = (await fetchJsonOrThrow({
          url: urlJoin(baseUrl, "/api/show"),
          init: {
            method: "POST",
            headers: { "Content-Type": "application/json", ...buildAuthHeaders(apiKey) },
            body: JSON.stringify({ model: id, verbose: false }),
            signal,
          },
          label: "Ollama model details",
        })) as OllamaShowResponse;

        const maxContextTokens = extractOllamaMaxContext(show.model_info);
        const loadedContextTokens = show.parameters ? parseOllamaNumCtx(show.parameters) : null;
        const kind = show.details?.family ? String(show.details.family) : undefined;
        const caps = Array.isArray(show.capabilities)
          ? show.capabilities.map((c) => String(c)).filter(Boolean)
          : undefined;

        return {
          id,
          kind,
          state: runningNames.has(id) ? "running" : "not-running",
          capabilities: caps,
          maxContextTokens,
          loadedContextTokens,
        } satisfies ConnectModelInfo;
      } catch (err) {
        warnings.push({
          message: `Failed to fetch model details for ${id}`,
          details: err instanceof Error ? { name: err.name, message: err.message } : err,
        });
        return {
          id,
          state: runningNames.has(id) ? "running" : "not-running",
          maxContextTokens: null,
          loadedContextTokens: null,
        } satisfies ConnectModelInfo;
      }
    });

    const result: ConnectResult = { ok: true, providerType, models };
    if (warnings.length) (result as any).warnings = warnings;
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Ollama connect failed";
    return { ok: false, providerType, models: [], message, details: err };
  }
}

// -------------------------
// OpenAI-compatible / vLLM introspection
// -------------------------

async function connectOpenAICompatible(params: {
  providerType: EndpointProviderType;
  baseUrl: string;
  apiKey: string | null;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const { providerType, baseUrl, apiKey, signal } = params;
  try {
    const models = await createOpenAICompatibleAdapter({ baseUrl, apiKey }).listModels(signal);
    const warnings: ConnectWarning[] = [];

    let vllmMaxModelLen: number | null = null;
    if (providerType === "VLLM") {
      try {
        const res = await fetch(urlJoin(baseUrl, "/metrics"), {
          method: "GET",
          headers: { ...buildAuthHeaders(apiKey) },
          signal,
        });
        if (res.ok) {
          const text = await res.text().catch(() => "");
          const candidates: number[] = [];
          for (const m of text.matchAll(
            /max_model_len(?:\s*[:=]\s*|="|=')?(\d{3,6})(?:\"|')?/g,
          )) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n > 0) candidates.push(n);
          }
          for (const m of text.matchAll(
            /max_model_length(?:\s*[:=]\s*|="|=')?(\d{3,6})(?:\"|')?/g,
          )) {
            const n = Number(m[1]);
            if (Number.isFinite(n) && n > 0) candidates.push(n);
          }
          if (candidates.length) vllmMaxModelLen = Math.max(...candidates);
        } else {
          warnings.push({
            message: `vLLM metrics not available (HTTP ${res.status})`,
          });
        }
      } catch (err) {
        warnings.push({
          message: "vLLM metrics request failed",
          details: err instanceof Error ? { name: err.name, message: err.message } : err,
        });
      }
    }

    return {
      ok: true,
      providerType,
      models: models.map((m) => ({
        id: m.id,
        label: m.label,
        maxContextTokens: vllmMaxModelLen,
        loadedContextTokens: vllmMaxModelLen,
      })),
      warnings: warnings.length ? warnings : undefined,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Connect failed";
    return { ok: false, providerType, models: [], message, details: err };
  }
}

// -------------------------
// OpenAI / Anthropic introspection
// -------------------------

async function connectOpenAI(params: {
  providerType: EndpointProviderType;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const { providerType, apiKey, signal } = params;
  try {
    const models = await createOpenAIAdapter({ apiKey }).listModels(signal);
    return {
      ok: true,
      providerType,
      models: models.map((m) => ({ id: m.id, label: m.label })),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "OpenAI connect failed";
    return { ok: false, providerType, models: [], message, details: err };
  }
}

async function connectAnthropic(params: {
  providerType: EndpointProviderType;
  apiKey: string;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const { providerType, apiKey, signal } = params;
  try {
    const models = await createAnthropicAdapter({ apiKey }).listModels(signal);
    return {
      ok: true,
      providerType,
      models: models.map((m) => ({ id: m.id, label: m.label })),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Anthropic connect failed";
    return { ok: false, providerType, models: [], message, details: err };
  }
}

// -------------------------
// Public entrypoint
// -------------------------

export async function connectToEngine(params: {
  providerType: EndpointProviderType;
  baseUrl: string | null;
  apiKey: string | null;
  signal?: AbortSignal;
}): Promise<ConnectResult> {
  const providerType = params.providerType;
  const baseUrl = params.baseUrl ? String(params.baseUrl).trim() : "";
  const apiKey = params.apiKey ? String(params.apiKey).trim() : "";

  switch (providerType) {
    case "LM_STUDIO": {
      if (!baseUrl) {
        return {
          ok: false,
          providerType,
          models: [],
          message: "baseUrl is required for LM Studio",
        };
      }
      return await connectLmStudio({
        providerType,
        baseUrl,
        apiKey: apiKey || null,
        signal: params.signal,
      });
    }
    case "OLLAMA": {
      if (!baseUrl) {
        return { ok: false, providerType, models: [], message: "baseUrl is required for Ollama" };
      }
      return await connectOllama({
        providerType,
        baseUrl,
        apiKey: apiKey || null,
        signal: params.signal,
      });
    }
    case "VLLM":
    case "OPENAI_COMPATIBLE": {
      if (!baseUrl) {
        return {
          ok: false,
          providerType,
          models: [],
          message: "baseUrl is required for this provider type",
        };
      }
      return await connectOpenAICompatible({
        providerType,
        baseUrl,
        apiKey: apiKey || null,
        signal: params.signal,
      });
    }
    case "OPENAI": {
      if (!apiKey) {
        return { ok: false, providerType, models: [], message: "apiKey is required for OpenAI" };
      }
      return await connectOpenAI({ providerType, apiKey, signal: params.signal });
    }
    case "ANTHROPIC": {
      if (!apiKey) {
        return {
          ok: false,
          providerType,
          models: [],
          message: "apiKey is required for Anthropic",
        };
      }
      return await connectAnthropic({ providerType, apiKey, signal: params.signal });
    }
    default: {
      const exhaustive: never = providerType;
      return {
        ok: false,
        providerType: exhaustive as any,
        models: [],
        message: `Unsupported providerType: ${String(exhaustive)}`,
      };
    }
  }
}

