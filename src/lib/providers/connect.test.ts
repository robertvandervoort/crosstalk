import { afterEach, describe, expect, it, vi } from "vitest";

import { connectToEngine } from "./connect";

type MockFetchResponse = {
  ok: boolean;
  status: number;
  statusText?: string;
  json: () => Promise<any>;
  text: () => Promise<string>;
};

function jsonResponse(status: number, body: unknown): MockFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: String(status),
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("connectToEngine", () => {
  it("parses LM Studio model context metadata", async () => {
    const fetchMock = vi.fn(async (url: any) => {
      const u = String(url);
      if (u.endsWith("/api/v0/models")) {
        return jsonResponse(200, {
          object: "list",
          data: [
            {
              id: "lmstudio-model",
              type: "llm",
              state: "loaded",
              max_context_length: 65535,
              loaded_context_length: 32768,
              capabilities: ["tool_use"],
            },
          ],
        });
      }
      return jsonResponse(404, { error: "not found" });
    });
    vi.stubGlobal("fetch", fetchMock as any);

    const res = await connectToEngine({
      providerType: "LM_STUDIO" as any,
      baseUrl: "http://localhost:1234",
      apiKey: null,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.models).toHaveLength(1);
    expect(res.models[0]).toMatchObject({
      id: "lmstudio-model",
      kind: "llm",
      state: "loaded",
      maxContextTokens: 65535,
      loadedContextTokens: 32768,
    });
    expect(res.models[0]?.capabilities ?? []).toContain("tool_use");
  });

  it("parses Ollama context_length and num_ctx from /api/show", async () => {
    const fetchMock = vi.fn(async (url: any, init?: any) => {
      const u = String(url);
      if (u.endsWith("/api/tags")) {
        return jsonResponse(200, { models: [{ name: "gemma3" }] });
      }
      if (u.endsWith("/api/ps")) {
        return jsonResponse(200, { models: [] });
      }
      if (u.endsWith("/api/show")) {
        const body = init?.body ? JSON.parse(String(init.body)) : {};
        if (body.model !== "gemma3") return jsonResponse(404, { error: "unknown model" });
        return jsonResponse(200, {
          parameters: "temperature 0.7\nnum_ctx 2048\n",
          capabilities: ["completion"],
          details: { family: "gemma3" },
          model_info: { "gemma3.context_length": 131072 },
        });
      }
      return jsonResponse(404, { error: "not found" });
    });
    vi.stubGlobal("fetch", fetchMock as any);

    const res = await connectToEngine({
      providerType: "OLLAMA" as any,
      baseUrl: "http://localhost:11434",
      apiKey: null,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.models).toHaveLength(1);
    expect(res.models[0]).toMatchObject({
      id: "gemma3",
      kind: "gemma3",
      state: "not-running",
      maxContextTokens: 131072,
      loadedContextTokens: 2048,
    });
    expect(res.models[0]?.capabilities ?? []).toContain("completion");
  });
});

