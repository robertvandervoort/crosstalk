import {
  deleteAgent,
  getAgentPublic,
  readCharacterFields,
  updateAgent,
} from "@/lib/repos/agents";
import { readVoice } from "@/lib/voice/voices";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const agent = await getAgentPublic(id);
  if (!agent) return new Response("Not found", { status: 404 });
  return Response.json({ agent });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

  const patch: Record<string, unknown> = readCharacterFields(body);
  if (body.endpointId !== undefined) patch.endpointId = String(body.endpointId);
  if (body.name !== undefined) patch.name = String(body.name);
  if (body.characterDescription !== undefined)
    patch.characterDescription = String(body.characterDescription ?? "");
  if (body.systemPrompt !== undefined) patch.systemPrompt = String(body.systemPrompt ?? "");
  if (body.selectedModel !== undefined)
    patch.selectedModel = body.selectedModel ? String(body.selectedModel) : null;
  if (body.contextWindowTokens !== undefined)
    patch.contextWindowTokens =
      body.contextWindowTokens === null ? null : Number(body.contextWindowTokens);
  if (body.temperature !== undefined)
    patch.temperature = body.temperature === null ? null : Number(body.temperature);
  if (body.maxResponseTokens !== undefined)
    patch.maxResponseTokens =
      body.maxResponseTokens === null ? null : Number(body.maxResponseTokens);
  if (body.voice !== undefined) patch.voice = readVoice(body.voice);
  if (body.clock !== undefined) patch.clock = Boolean(body.clock);
  if (Array.isArray(body.mcpServerIds)) patch.mcpServerIds = body.mcpServerIds.map(String);
  if (body.enabled !== undefined) patch.enabled = Boolean(body.enabled);
  if (body.sortOrder !== undefined) patch.sortOrder = Number(body.sortOrder);

  const agent = await updateAgent(id, patch as any);
  return Response.json({ agent });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  await deleteAgent(id);
  return new Response(null, { status: 204 });
}


