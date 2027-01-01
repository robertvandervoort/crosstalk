import { createAgent, listAgentsPublic, readCharacterFields } from "@/lib/repos/agents";
import { readVoice } from "@/lib/voice/voices";

export const runtime = "nodejs";

export async function GET() {
  const agents = await listAgentsPublic();
  return Response.json({ agents });
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const endpointId = typeof body.endpointId === "string" ? body.endpointId : "";
  const name = typeof body.name === "string" ? body.name : "";

  const agent = await createAgent({
    ...readCharacterFields(body),
    endpointId,
    name,
    characterDescription:
      body.characterDescription !== undefined ? String(body.characterDescription ?? "") : null,
    systemPrompt: body.systemPrompt !== undefined ? String(body.systemPrompt ?? "") : null,
    selectedModel: body.selectedModel ? String(body.selectedModel) : null,
    contextWindowTokens:
      body.contextWindowTokens === undefined
        ? null
        : body.contextWindowTokens === null
          ? null
          : Number(body.contextWindowTokens),
    temperature:
      body.temperature === undefined
        ? null
        : body.temperature === null
          ? null
          : Number(body.temperature),
    maxResponseTokens:
      body.maxResponseTokens === undefined
        ? null
        : body.maxResponseTokens === null
          ? null
          : Number(body.maxResponseTokens),
    voice: readVoice(body.voice),
    clock: Boolean(body.clock),
    mcpServerIds: Array.isArray(body.mcpServerIds) ? body.mcpServerIds.map(String) : [],
    enabled: body.enabled === undefined ? true : Boolean(body.enabled),
    sortOrder: typeof body.sortOrder === "number" ? body.sortOrder : Number(body.sortOrder ?? 0),
  });

  return Response.json({ agent }, { status: 201 });
}


