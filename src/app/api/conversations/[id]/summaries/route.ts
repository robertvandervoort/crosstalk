import { prisma } from "@/lib/db";
import { activeSummaries } from "@/lib/orchestrator/activeSummaries";
import { generateConversationSummary } from "@/lib/orchestrator/summarization";
import { activeRuns } from "@/lib/orchestrator/activeRuns";
import {
  createConversationSummaryIfMissing,
  getConversationSummaryByUpToMessageId,
  listConversationSummaries,
} from "@/lib/repos/conversationSummaries";

export const runtime = "nodejs";

function sseEncode(event: string, data: unknown): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;
  const summaries = await listConversationSummaries(conversationId);
  return Response.json({ summaries });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;
  const url = new URL(request.url);
  const planOnlyRaw = String(url.searchParams.get("planOnly") ?? "").trim().toLowerCase();
  const planOnly = planOnlyRaw === "1" || planOnlyRaw === "true" || planOnlyRaw === "yes";

  if (activeSummaries.has(conversationId)) {
    return new Response("Summary already running", { status: 409 });
  }

  const abortController = new AbortController();
  activeSummaries.set(conversationId, {
    conversationId,
    abortController,
    startedAt: Date.now(),
  });

  try {
    request.signal.addEventListener("abort", () => abortController.abort("client_disconnected"));
  } catch {
    // ignore
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => controller.enqueue(sseEncode(event, data));

      const cleanup = () => {
        activeSummaries.delete(conversationId);
      };

      const run = (async () => {
        send("summary_debug", {
          event: "post_enter",
          conversationId,
          hadActiveTurn: activeRuns.has(conversationId),
          planOnly,
          timestamp: Date.now(),
        });

        const convo = await prisma.conversation.findUnique({
          where: { id: conversationId },
          select: { id: true },
        });
        if (!convo) {
          send("error", { message: "Conversation not found" });
          return;
        }

        const latest = await prisma.message.findFirst({
          where: { conversationId, role: { in: ["USER", "ASSISTANT"] } },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, createdAt: true },
        });
        if (!latest) {
          send("error", { message: "No messages to summarize yet" });
          return;
        }

        const upToMessageId = latest.id;
        send("summary_debug", {
          event: "boundary",
          conversationId,
          upToMessageId,
          boundaryCreatedAt: latest.createdAt,
          timestamp: Date.now(),
        });
        const existing = await getConversationSummaryByUpToMessageId({
          conversationId,
          upToMessageId,
        });
        if (existing) {
          send("summary_started", {
            conversationId,
            upToMessageId,
            existing: true,
            createdAt: existing.createdAt,
            trigger: existing.trigger,
          });
          send("summary_delta", { delta: existing.content });
          send("summary_finished", { conversationId, upToMessageId, summaryId: existing.id });
          return;
        }

        send("summary_started", {
          conversationId,
          upToMessageId,
          existing: false,
          trigger: "MANUAL",
          planOnly,
        });

        let streamed = "";
        const result = await generateConversationSummary({
          conversationId,
          upToMessageId,
          trigger: "MANUAL",
          signal: abortController.signal,
          planOnly,
          onDelta: (d) => {
            streamed += d;
            send("summary_delta", { delta: d });
          },
          onDebugEvent: (evt) => {
            send("summary_debug", { ...evt, timestamp: Date.now() });
          },
        });

        const finalText = result.content.trim();
        if (!planOnly && !finalText) {
          send("summary_error", { message: "Summary returned empty output" });
          return;
        }

        if (planOnly) {
          send("summary_finished", {
            conversationId,
            upToMessageId,
            planOnly: true,
          });
          return;
        }

        const saved = await createConversationSummaryIfMissing({
          conversationId,
          upToMessageId,
          trigger: "MANUAL" as any,
          content: finalText,
          systemEndpointId: result.systemEndpointId,
          systemModel: result.systemModel,
        });

        send("summary_finished", {
          conversationId,
          upToMessageId,
          summaryId: saved.id,
          createdAt: saved.createdAt,
        });
      })()
        .catch((err) => {
          const message = err instanceof Error ? err.message : "Unknown error";
          try {
            controller.enqueue(sseEncode("summary_error", { message }));
          } catch {
            // ignore
          }
        })
        .finally(() => {
          cleanup();
          try {
            controller.close();
          } catch {
            // ignore
          }
        });

      void run;
    },
    cancel() {
      abortController.abort("client_disconnected");
      activeSummaries.delete(conversationId);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

