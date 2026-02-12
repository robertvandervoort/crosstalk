import type { EndpointProviderType } from "@prisma/client";

import { connectToEngine } from "@/lib/providers/connect";

export const runtime = "nodejs";

const PROVIDERS = [
  "OPENAI",
  "ANTHROPIC",
  "LM_STUDIO",
  "VLLM",
  "OPENAI_COMPATIBLE",
  "OLLAMA",
] as const;
type ProviderType = (typeof PROVIDERS)[number];

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const providerType = body.providerType as ProviderType;
  if (!PROVIDERS.includes(providerType)) {
    return Response.json(
      { ok: false, message: `providerType must be one of: ${PROVIDERS.join(", ")}` },
      { status: 400 },
    );
  }

  const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : "";
  const apiKey = body.apiKey ? String(body.apiKey).trim() : "";

  const result = await connectToEngine({
    providerType: providerType as EndpointProviderType,
    baseUrl: baseUrl || null,
    apiKey: apiKey || null,
    signal: request.signal,
  });

  return Response.json(result, { status: result.ok ? 200 : 502 });
}

