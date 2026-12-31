import { createAdapterForEndpoint } from "@/lib/providers";
import { getConversationParticipants } from "@/lib/repos/conversationParticipants";
import { getEndpointForUse } from "@/lib/repos/endpoints";
import { readVoice } from "@/lib/voice/voices";

export const runtime = "nodejs";

// About five minutes of 16 kHz mono sound.
const MAX_BYTES = 10 * 1024 * 1024;

/** Turns a WAV recording into text with the model of the first active character that speaks. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const wav = Buffer.from(await request.arrayBuffer());
  if (wav.length === 0) return new Response("The recording is empty", { status: 400 });
  if (wav.length > MAX_BYTES) return new Response("The recording is too long", { status: 413 });

  const { active } = await getConversationParticipants(conversationId);
  const listener = active.find((p) => readVoice(p.agent.voice) && p.agent.selectedModel);
  if (!listener) {
    return new Response("No active character in this chat has a voice", { status: 409 });
  }

  try {
    const { endpoint, apiKey } = await getEndpointForUse(listener.agent.endpoint.id);
    const adapter = createAdapterForEndpoint({ endpoint, apiKey });
    if (!adapter.transcribe) {
      return new Response("This endpoint cannot listen to speech", { status: 409 });
    }
    const text = await adapter.transcribe({
      model: listener.agent.selectedModel!,
      wav,
      signal: request.signal,
    });
    return Response.json({ text });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Transcription failed", {
      status: 502,
    });
  }
}
