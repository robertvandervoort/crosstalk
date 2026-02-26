import { prisma } from "@/lib/db";
import { activeSummaries } from "@/lib/orchestrator/activeSummaries";
import {
  generateConversationSummary,
  normalizeSummaryMarkdown,
  rewriteSummaryToMarkdown,
} from "@/lib/orchestrator/summarization";
import { activeRuns } from "@/lib/orchestrator/activeRuns";
import {
  createConversationSummaryIfMissing,
  getConversationSummaryByUpToMessageId,
  listConversationSummaries,
} from "@/lib/repos/conversationSummaries";

export const runtime = "nodejs";

function isTruthyEnv(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

const SUMMARY_DEBUG_STDOUT = isTruthyEnv(process.env.CROSSTALK_SUMMARY_DEBUG);

function looksLikeHtml(content: string): boolean {
  const s = String(content ?? "");
  // A small allow-list of tags we never want to render in markdown output.
  return /<\/?(table|thead|tbody|tr|td|th|p|ul|ol|li|details|summary)\b/i.test(s);
}

function formatPlanOnlyMarkdown(params: {
  conversationId: string;
  upToMessageId: string;
  meta: any | null;
  chunkPlan: any | null;
}): string {
  const { conversationId, upToMessageId, meta, chunkPlan } = params;
  const lines: string[] = [];
  lines.push("### Plan-only output");
  lines.push("");
  lines.push("- **Mode**: plan-only (no provider calls)");
  lines.push(`- **Conversation**: \`${conversationId}\``);
  lines.push(`- **Up to message**: \`${upToMessageId}\``);
  lines.push("");

  if (meta) {
    lines.push("#### Meta");
    lines.push(`- **System endpoint**: \`${String(meta.systemEndpointId ?? "")}\``);
    lines.push(`- **System model**: \`${String(meta.systemModel ?? "")}\``);
    lines.push(`- **maxOutputTokens**: \`${String(meta.maxOutputTokens ?? "")}\``);
    lines.push(`- **chunkTokenLimit**: \`${String(meta.chunkTokenLimit ?? "")}\``);
    lines.push(`- **usedPreviousSummary**: \`${String(meta.usedPreviousSummary ?? "")}\``);
    lines.push(`- **previousSummaryId**: \`${String(meta.previousSummaryId ?? "")}\``);
    lines.push(
      `- **previousSummaryUpToMessageId**: \`${String(meta.previousSummaryUpToMessageId ?? "")}\``,
    );
    lines.push(`- **uaMessagesTotal**: \`${String(meta.uaMessagesTotal ?? "")}\``);
    lines.push(`- **uaMessagesNew**: \`${String(meta.uaMessagesNew ?? "")}\``);
    lines.push("");
  }

  if (chunkPlan) {
    lines.push("#### Chunk plan");
    lines.push(`- **chunkCount**: \`${String(chunkPlan.chunkCount ?? "")}\``);
    lines.push(`- **maxChunkTokenEstimate**: \`${String(chunkPlan.maxChunkTokenEstimate ?? "")}\``);
    lines.push(`- **maxChunkIndex**: \`${String(chunkPlan.maxChunkIndex ?? "")}\``);
    lines.push(`- **maxChunkChars**: \`${String(chunkPlan.maxChunkChars ?? "")}\``);
    lines.push(`- **maxChunkCharsIndex**: \`${String(chunkPlan.maxChunkCharsIndex ?? "")}\``);
    lines.push("");
  }

  return lines.join("\n");
}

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
      const send = (event: string, data: unknown) => {
        if (SUMMARY_DEBUG_STDOUT && event !== "summary_delta" && event !== "summary_replace") {
          try {
            console.log(
              JSON.stringify({
                scope: "summary_sse",
                conversationId,
                planOnly,
                event,
                data,
                timestamp: Date.now(),
              }),
            );
          } catch {
            // ignore
          }
        }
        controller.enqueue(sseEncode(event, data));
      };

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
        if (existing && !planOnly) {
          send("summary_started", {
            conversationId,
            upToMessageId,
            existing: true,
            createdAt: existing.createdAt,
            trigger: existing.trigger,
          });
          let content = existing.content;
          let updatedMeta: null | { systemEndpointId: string; systemModel: string } = null;

          // Only rewrite if the content includes disallowed HTML tags (NOT just <br>).
          if (looksLikeHtml(content)) {
            const rewritten = await rewriteSummaryToMarkdown({
              text: content,
              signal: abortController.signal,
            });
            content = rewritten.content.trim();
            updatedMeta = { systemEndpointId: rewritten.systemEndpointId, systemModel: rewritten.systemModel };
          }

          const normalized = normalizeSummaryMarkdown(content).trim();
          if (normalized) content = normalized;

          if (content !== existing.content || updatedMeta) {
            await prisma.conversationSummary.update({
              where: { id: existing.id },
              data: {
                content,
                ...(updatedMeta ? updatedMeta : {}),
              },
            });
          }

          send("summary_replace", { content });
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

        let debugMeta: any | null = null;
        let debugChunkPlan: any | null = null;

        let lastReplace = "";
        const result = await generateConversationSummary({
          conversationId,
          upToMessageId,
          trigger: "MANUAL",
          signal: abortController.signal,
          planOnly,
          onReplace: (content) => {
            const next = String(content ?? "");
            if (!next) return;
            if (next === lastReplace) return;
            lastReplace = next;
            send("summary_replace", { content: next });
          },
          onDebugEvent: (evt) => {
            if (evt && typeof evt === "object" && "event" in evt) {
              const name = (evt as any).event;
              if (name === "meta") debugMeta = evt;
              if (name === "chunk_plan") debugChunkPlan = evt;
            }
            send("summary_debug", { ...evt, timestamp: Date.now() });
          },
        });

        let finalText = result.content.trim();
        let systemEndpointId = result.systemEndpointId;
        let systemModel = result.systemModel;
        if (!planOnly && !finalText) {
          send("summary_error", { message: "Summary returned empty output" });
          return;
        }

        if (planOnly) {
          const planMd = formatPlanOnlyMarkdown({
            conversationId,
            upToMessageId,
            meta: debugMeta,
            chunkPlan: debugChunkPlan,
          });
          send("summary_delta", { delta: planMd });
          if (SUMMARY_DEBUG_STDOUT) {
            try {
              console.log(
                JSON.stringify({
                  scope: "summary_plan_only",
                  conversationId,
                  upToMessageId,
                  meta: debugMeta,
                  chunkPlan: debugChunkPlan,
                  timestamp: Date.now(),
                }),
              );
            } catch {
              // ignore
            }
          }
          send("summary_finished", {
            conversationId,
            upToMessageId,
            planOnly: true,
          });
          return;
        }

        // If the model returned HTML-ish output, rewrite it to GFM so the UI renders cleanly.
        if (!planOnly && looksLikeHtml(finalText)) {
          try {
            const rewritten = await rewriteSummaryToMarkdown({
              text: finalText,
              signal: abortController.signal,
            });
            const rewrittenText = rewritten.content.trim();
            if (rewrittenText) {
              finalText = rewrittenText;
              systemEndpointId = rewritten.systemEndpointId;
              systemModel = rewritten.systemModel;
              send("summary_replace", { content: finalText });
            }
          } catch {
            // Best-effort; fall back to original output.
          }
        }

        const saved = await createConversationSummaryIfMissing({
          conversationId,
          upToMessageId,
          trigger: "MANUAL" as any,
          content: finalText,
          systemEndpointId,
          systemModel,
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
          if (SUMMARY_DEBUG_STDOUT) {
            try {
              console.log(
                JSON.stringify({
                  scope: "summary_sse",
                  conversationId,
                  planOnly,
                  event: "exception",
                  message,
                  timestamp: Date.now(),
                }),
              );
            } catch {
              // ignore
            }
          }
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

