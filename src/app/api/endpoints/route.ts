import { createEndpoint, listEndpointsPublic } from "@/lib/repos/endpoints";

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

export async function GET() {
  const endpoints = await listEndpointsPublic();
  return Response.json({ endpoints });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name) return Response.json({ error: "name is required" }, { status: 400 });

  const providerType = body.providerType as ProviderType;
  if (!PROVIDERS.includes(providerType)) {
    return Response.json(
      { error: `providerType must be one of: ${PROVIDERS.join(", ")}` },
      { status: 400 },
    );
  }

  const baseUrl = body.baseUrl ? String(body.baseUrl).trim() : "";
  const apiKey = body.apiKey ? String(body.apiKey).trim() : "";

  if (
    providerType === "OPENAI_COMPATIBLE" ||
    providerType === "LM_STUDIO" ||
    providerType === "VLLM" ||
    providerType === "OLLAMA"
  ) {
    if (!baseUrl) {
      return Response.json(
        { error: "baseUrl is required for this providerType" },
        { status: 400 },
      );
    }
  }

  if (providerType === "OPENAI" || providerType === "ANTHROPIC") {
    if (!apiKey) {
      return Response.json(
        { error: "apiKey is required for this providerType" },
        { status: 400 },
      );
    }
  }

  const endpoint = await createEndpoint({
    name,
    providerType: providerType as any,
    baseUrl: baseUrl || null,
    enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    sortOrder:
      typeof body.sortOrder === "number"
        ? body.sortOrder
        : body.sortOrder
          ? Number(body.sortOrder)
          : 0,
    apiKey: apiKey || null,
  });

  return Response.json({ endpoint }, { status: 201 });
}


