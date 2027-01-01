import { Prisma } from "@prisma/client";
import { SpanStatusCode, trace } from "@opentelemetry/api";

import { buildCharacterPrompt } from "@/lib/characters/characterPrompt";
import { prisma } from "@/lib/db";
import { loadCharacters, loadGroupNames } from "@/lib/repos/characters";
import { activeRuns } from "@/lib/orchestrator/activeRuns";
import {
  buildProviderMessagesForAgentTurn,
  sliceHistoryBeforeMessageId,
} from "@/lib/orchestrator/prompting";
import { trimMessagesToContextWindow } from "@/lib/llm/context";
import { getAboutMe, getResponseGuidelines, getUserName } from "@/lib/repos/appSettings";
import { getLatestConversationSummaryAtOrBeforeMessage } from "@/lib/repos/conversationSummaries";
import { getEndpointForUse } from "@/lib/repos/endpoints";
import { createAdapterForEndpoint } from "@/lib/providers";
import {
  chatPayloadMaxChars,
  computeTokenCounts,
  consumeStreamChat,
  emitLlmPromptLog,
  emitLlmResponseLog,
  includeChatInSpanEventsMode,
  recordLlmMetrics,
  sha256Hex,
  truncateText,
} from "@/lib/observability/llm";
import { emitChatMessageLog } from "@/lib/observability/chat";
import { streamChatWithTools } from "@/lib/tools/run";
import { loadAgentTools } from "@/lib/tools/load";
import type { ToolRecord } from "@/lib/tools/types";

export const runtime = "nodejs";

type MessagesPostBody = {
  action?: string;
  messageId?: string;
  /** The user's IANA time zone, for the time and date tools. */
  timeZone?: string;
};

function sseEncode(event: string, data: unknown): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const messages = await prisma.message.findMany({
    where: { conversationId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: { agent: { select: { name: true, avatar: { select: { updatedAt: true } } } } },
  });

  return Response.json({ messages });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  const body = (await request.json().catch(() => ({}))) as MessagesPostBody;
  const action = String(body.action || "").trim();

  if (action !== "regenerate") {
    return new Response("Unsupported action", { status: 400 });
  }

  const messageId = String(body.messageId || "").trim();
  if (!messageId) return new Response("messageId is required", { status: 400 });

  if (activeRuns.has(conversationId)) {
    return new Response("Conversation already running", { status: 409 });
  }

  const abortController = new AbortController();
  activeRuns.set(conversationId, {
    conversationId,
    abortController,
    startedAt: Date.now(),
  });

  // If the client disconnects, abort regeneration to avoid orphaned streams.
  try {
    request.signal.addEventListener("abort", () => {
      abortController.abort("client_disconnected");
    });
  } catch {
    // ignore
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) =>
        controller.enqueue(sseEncode(event, data));

      const cleanup = () => {
        activeRuns.delete(conversationId);
      };

      const run = (async () => {
        const convo = await prisma.conversation.findUnique({
          where: { id: conversationId },
          include: {
            scenario: { select: { scenarioText: true, enabled: true } },
          },
        });
        if (!convo) {
          send("error", { message: "Conversation not found" });
          return;
        }

        const scenarioText =
          convo.scenario && convo.scenario.enabled
            ? String(convo.scenario.scenarioText || "").trim()
            : "";

        const messages = await prisma.message.findMany({
          where: { conversationId },
          orderBy: { createdAt: "asc" },
        });
        const sliced = sliceHistoryBeforeMessageId({ messages, messageId });
        if (sliced.index < 0 || !sliced.targetMessage) {
          send("error", { message: "Message not found" });
          return;
        }

        const target = sliced.targetMessage;
        if (target.role !== "ASSISTANT") {
          send("error", { message: "Only assistant messages can be regenerated" });
          return;
        }

        const agentId = String((target as any).agentId || "").trim();
        if (!agentId) {
          send("error", { message: "Message has no agentId; cannot regenerate" });
          return;
        }

        const agent = await prisma.agent.findUnique({
          where: { id: agentId },
          include: { endpoint: true },
        });
        if (!agent) {
          send("error", { message: "Agent not found" });
          return;
        }
        if (!agent.selectedModel) {
          send("error", { message: "Agent has no selected model" });
          return;
        }
        const model = agent.selectedModel;

        let adapter: ReturnType<typeof createAdapterForEndpoint>;
        let endpointMeta: { id: string; name: string; providerType: string } | null = null;
        try {
          const { endpoint, apiKey } = await getEndpointForUse(agent.endpointId);
          adapter = createAdapterForEndpoint({ endpoint, apiKey });
          endpointMeta = {
            id: endpoint.id,
            name: String(endpoint.name || "").trim() || endpoint.id,
            providerType: String(endpoint.providerType),
          };
        } catch (err) {
          const message =
            err instanceof Error ? err.message : "Failed to initialize endpoint";
          send("error", { message });
          return;
        }

        const [userName, aboutMe, responseGuidelines] = await Promise.all([
          getUserName(),
          getAboutMe(),
          getResponseGuidelines(),
        ]);
        const aboutMeText = String(aboutMe || "").trim();
        const aboutMeBlock = aboutMeText ? `About the user:\n${aboutMeText}` : "";
        const responseGuidelinesText = String(responseGuidelines || "").trim();
        const responseGuidelinesBlock = responseGuidelinesText
          ? `Response guidelines:\n${responseGuidelinesText}`
          : "";

        const allAgents = await prisma.agent.findMany({
          select: { id: true, name: true },
        });
        const agentNameById = Object.fromEntries(
          allAgents.map((a) => [a.id, String(a.name || "").trim() || "AI"]),
        ) as Record<string, string>;

        const historyMessages = sliced.historyMessages;
        const agentName = String(agent.name || "").trim() || "AI";
        const character = (await loadCharacters([agent.id])).get(agent.id);
        if (!character) {
          send("error", { message: "Agent not found" });
          return;
        }
        const characterPrompt = buildCharacterPrompt({
          character,
          conversationId,
          conversationScenarioText: scenarioText,
          historyMessages,
          userName,
          aboutMeText,
          groupNames: await loadGroupNames(conversationId),
        });
        const latestSummary = await getLatestConversationSummaryAtOrBeforeMessage(
          conversationId,
          messageId,
        );
        const memorySummaryBlock = latestSummary?.content?.trim()
          ? `Conversation summary so far:\n${latestSummary.content.trim()}`
          : "";

        const agentTools = await loadAgentTools(agent, body.timeZone);
        const built = buildProviderMessagesForAgentTurn({
          historyMessages,
          agentNameById,
          userName,
          agentName,
          ...characterPrompt,
          aboutMeBlock,
          memorySummaryBlock,
          responseGuidelinesBlock,
          stopToolEnabled: false,
          stopToolInstructions: "",
          tools: agentTools.tools.length
            ? { agentId: agent.id, instructions: agentTools.instructions }
            : undefined,
        });

        const trimmed = trimMessagesToContextWindow({
          messages: built.messages,
          contextWindowTokens:
            agent.contextWindowTokens &&
            Math.max(1, agent.contextWindowTokens - agentTools.estimatedTokens),
        });

        send("message_regen_started", {
          messageId,
          agentId: agent.id,
          agentName,
          model,
          estimatedInputTokens: trimmed.estimatedInputTokens,
          trimmed: trimmed.wasTrimmed,
        });

        const tracer = trace.getTracer("crosstalk.llm", "1");
        const identity = {
          operation: "regenerate" as const,
          conversationId,
          agentId: agent.id,
          agentName,
          endpointId: endpointMeta?.id ?? agent.endpointId,
          endpointName: endpointMeta?.name ?? endpointMeta?.id ?? agent.endpointId,
          endpointProviderType: endpointMeta?.providerType ?? "",
          model,
        };

        const outcome = await tracer.startActiveSpan(
          "crosstalk.llm.chat",
          {
            attributes: {
              "crosstalk.operation": "regenerate",
              "crosstalk.conversation.id": conversationId,
              "crosstalk.endpoint.id": identity.endpointId,
              "crosstalk.endpoint.name": identity.endpointName,
              "crosstalk.endpoint.provider_type": identity.endpointProviderType ?? "",
              "crosstalk.agent.id": agent.id,
              "crosstalk.agent.name": agentName,
              "gen_ai.request.model": agent.selectedModel,
              "crosstalk.target_message.id": messageId,
              "crosstalk.estimated_input_tokens": trimmed.estimatedInputTokens,
              "crosstalk.prompt.trimmed": Boolean(trimmed.wasTrimmed),
            },
          },
          async (span) => {
            try {
              const mode = includeChatInSpanEventsMode();
              if (mode !== "off") {
                const maxChars =
                  mode === "preview"
                    ? Math.min(512, chatPayloadMaxChars())
                    : chatPayloadMaxChars();
                const promptJson = JSON.stringify(trimmed.messages);
                const tp = truncateText(promptJson, maxChars);
                span.addEvent("crosstalk.llm.prompt_preview", {
                  "crosstalk.preview.truncated": tp.truncated,
                  "crosstalk.preview.text": tp.text,
                  "crosstalk.prompt.sha256": sha256Hex(promptJson),
                });
              }

              emitLlmPromptLog({
                identity,
                messages: trimmed.messages,
                estimatedInputTokens: trimmed.estimatedInputTokens,
                trimmed: trimmed.wasTrimmed,
              });

              const used: ToolRecord[] = [];
              let consumed;
              try {
                consumed = await consumeStreamChat(
                  streamChatWithTools(adapter, {
                    tools: agentTools.tools,
                    maxResultChars: agentTools.maxResultChars,
                    used,
                    onTool: (tool) => send("message_regen_tool", { messageId, tool }),
                    model,
                    messages: trimmed.messages,
                    temperature: typeof agent.temperature === "number" ? agent.temperature : undefined,
                    maxTokens:
                      typeof agent.maxResponseTokens === "number" ? agent.maxResponseTokens : undefined,
                    signal: abortController.signal,
                  }),
                  {
                    onDelta: (delta) => send("message_regen_delta", { messageId, delta }),
                    signal: abortController.signal,
                  },
                );
              } catch (err) {
                if (abortController.signal.aborted) {
                  span.setAttribute("crosstalk.run.stopped", true);
                  span.setStatus({ code: SpanStatusCode.ERROR, message: "aborted" });
                  return { aborted: true as const };
                }
                const message = err instanceof Error ? err.message : "Unknown provider error";
                try {
                  span.recordException(err as any);
                } catch {
                  // ignore
                }
                span.setStatus({ code: SpanStatusCode.ERROR, message });
                return { aborted: false as const, error: message };
              }

              if (abortController.signal.aborted) {
                span.setAttribute("crosstalk.run.stopped", true);
                span.setStatus({ code: SpanStatusCode.ERROR, message: "aborted" });
                return { aborted: true as const };
              }

              const finalText = String(consumed.output ?? "").trim();
              const tokens = computeTokenCounts({
                estimatedInputTokens: trimmed.estimatedInputTokens,
                outputText: finalText,
                reportedUsage: consumed.result.usage,
              });

              span.setAttribute("crosstalk.llm.delta_count", consumed.deltaCount);
              span.setAttribute("crosstalk.llm.duration_ms", consumed.durationMs);
              if (typeof consumed.timeToFirstTokenMs === "number") {
                span.setAttribute("crosstalk.llm.time_to_first_token_ms", consumed.timeToFirstTokenMs);
              }
              if (consumed.result.finishReason) {
                span.setAttribute("gen_ai.response.finish_reason", consumed.result.finishReason);
              }
              if (consumed.result.providerRequestId) {
                span.setAttribute("crosstalk.provider.request_id", consumed.result.providerRequestId);
              }
              span.setAttribute("crosstalk.response.sha256", sha256Hex(finalText));

              if (tokens.inputTokens) {
                span.setAttribute("gen_ai.usage.input_tokens", tokens.inputTokens.value);
                span.setAttribute("crosstalk.token_source.input", tokens.inputTokens.source);
              }
              if (tokens.outputTokens) {
                span.setAttribute("gen_ai.usage.output_tokens", tokens.outputTokens.value);
                span.setAttribute("crosstalk.token_source.output", tokens.outputTokens.source);
              }
              if (tokens.totalTokens) {
                span.setAttribute("gen_ai.usage.total_tokens", tokens.totalTokens.value);
                span.setAttribute("crosstalk.token_source.total", tokens.totalTokens.source);
              }

              {
                const mode = includeChatInSpanEventsMode();
                if (mode !== "off") {
                  const maxChars =
                    mode === "preview"
                      ? Math.min(512, chatPayloadMaxChars())
                      : chatPayloadMaxChars();
                  const tr = truncateText(finalText, maxChars);
                  span.addEvent("crosstalk.llm.response_preview", {
                    "crosstalk.preview.truncated": tr.truncated,
                    "crosstalk.preview.text": tr.text,
                    "crosstalk.response.sha256": sha256Hex(finalText),
                  });
                }
              }

              // Emit metrics/logs even on empty output; DB update only on non-empty.
              recordLlmMetrics({
                identity,
                inputTokens: tokens.inputTokens,
                outputTokens: tokens.outputTokens,
                totalTokens: tokens.totalTokens,
                durationMs: consumed.durationMs,
                timeToFirstTokenMs: consumed.timeToFirstTokenMs,
              });

              if (!finalText) {
                emitLlmResponseLog({
                  identity,
                  responseText: finalText,
                  tokens,
                  timeToFirstTokenMs: consumed.timeToFirstTokenMs,
                  durationMs: consumed.durationMs,
                  deltaCount: consumed.deltaCount,
                  finishReason: consumed.result.finishReason,
                  providerRequestId: consumed.result.providerRequestId,
                  messageId,
                });
                span.setStatus({ code: SpanStatusCode.OK });
                return { aborted: false as const, empty: true as const };
              }

              try {
                await prisma.$transaction([
                  prisma.message.update({
                    where: { id: messageId },
                    data: {
                      content: finalText,
                      toolCalls: used.length ? (used as Prisma.InputJsonValue[]) : Prisma.DbNull,
                      role: "ASSISTANT",
                      agentId: agent.id,
                      endpointId: agent.endpointId,
                    },
                  }),
                  prisma.conversation.update({
                    where: { id: conversationId },
                    data: { updatedAt: new Date() },
                  }),
                ]);
              } catch (err) {
                const message =
                  err instanceof Error ? err.message : "Failed to persist regenerated message";
                try {
                  span.recordException(err as any);
                } catch {
                  // ignore
                }
                span.setStatus({ code: SpanStatusCode.ERROR, message });
                throw err;
              }

              emitChatMessageLog({
                conversationId,
                messageId,
                role: "ASSISTANT",
                content: finalText,
                roundIndex: null,
                agentId: agent.id,
                agentName,
                endpointId: identity.endpointId,
                endpointName: identity.endpointName,
                endpointProviderType: identity.endpointProviderType,
                operation: "regenerate",
              });

              emitLlmResponseLog({
                identity,
                responseText: finalText,
                tokens,
                timeToFirstTokenMs: consumed.timeToFirstTokenMs,
                durationMs: consumed.durationMs,
                deltaCount: consumed.deltaCount,
                finishReason: consumed.result.finishReason,
                providerRequestId: consumed.result.providerRequestId,
                messageId,
              });

              span.setAttribute("crosstalk.message.id", messageId);
              span.setStatus({ code: SpanStatusCode.OK });
              return { aborted: false as const, empty: false as const };
            } finally {
              try {
                span.end();
              } catch {
                // ignore
              }
            }
          },
        );

        if (outcome.aborted) {
          send("stopped", {});
          return;
        }

        if ("error" in outcome) {
          send("message_regen_error", {
            messageId,
            message: (outcome as any).error ?? "Unknown provider error",
          });
          return;
        }

        if ((outcome as any).empty) {
          send("message_regen_error", { messageId, message: "Model returned empty output" });
          return;
        }

        send("message_regen_finished", { messageId });
      })()
        .catch((err) => {
          const message = err instanceof Error ? err.message : "Unknown error";
          try {
            controller.enqueue(sseEncode("error", { message }));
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
      activeRuns.delete(conversationId);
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


