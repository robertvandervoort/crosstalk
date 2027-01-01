import type { Message as DbMessage, Prisma } from "@prisma/client";
import { SpanStatusCode, trace } from "@opentelemetry/api";

import { buildCharacterPrompt } from "@/lib/characters/characterPrompt";
import { prisma } from "@/lib/db";
import { loadCharacters } from "@/lib/repos/characters";
import { activeRuns } from "@/lib/orchestrator/activeRuns";
import { buildProviderMessagesForAgentTurn } from "@/lib/orchestrator/prompting";
import {
  computeSystemSummaryBudgets,
  generateConversationSummary,
  generateConversationTitleFromFirstRound,
  selectAutoSummaryCutoffMessageId,
} from "@/lib/orchestrator/summarization";
import {
  getAboutMe,
  getAutopilotSettings,
  getResponseGuidelines,
  getSystemEndpointSettings,
  getUserName,
} from "@/lib/repos/appSettings";
import {
  createConversationSummaryIfMissing,
  getLatestConversationSummary,
} from "@/lib/repos/conversationSummaries";
import { getEndpointForUse } from "@/lib/repos/endpoints";
import { getConversationParticipants } from "@/lib/repos/conversationParticipants";
import { createAdapterForEndpoint } from "@/lib/providers";
import { trimMessagesToContextWindow } from "@/lib/llm/context";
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
import { createSpeechPacer } from "@/lib/voice/pacing";
import { readVoice, SPOKEN_REPLY_INSTRUCTIONS } from "@/lib/voice/voices";

export const runtime = "nodejs";

type TurnRequestBody = {
  userText?: string;
  autopilot?: boolean;
  /** Characters that have a voice also speak their replies. */
  speak?: boolean;
  /** The user's IANA time zone, for the time and date tools. */
  timeZone?: string;
};

// How much speech may still be waiting to be heard when the next character starts.
const SPEECH_LEAD_MS = 4000;

function isTruthyEnv(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

const STOP_AUTOPILOT_TOOL_INSTRUCTIONS = `
If autopilot is enabled and you believe the conversation is complete, you may stop autopilot by appending a FINAL line exactly:
{"crosstalk_tool":"stop_autopilot","message":"<short reason>"}
That JSON line must be the last line. Do not wrap it in backticks.
`.trim();

function extractStopAutopilotToolCall(output: string): {
  cleaned: string;
  toolCall: null | { message: string };
} {
  const trimmedEnd = output.replace(/\s+$/, "");
  const lines = trimmedEnd.split(/\r?\n/);
  const lastLine = (lines[lines.length - 1] ?? "").trim();
  if (!lastLine.startsWith("{") || !lastLine.endsWith("}")) {
    return { cleaned: output, toolCall: null };
  }

  try {
    const obj = JSON.parse(lastLine) as any;
    if (obj?.crosstalk_tool !== "stop_autopilot") return { cleaned: output, toolCall: null };
    const message = typeof obj?.message === "string" ? obj.message.trim() : "";
    const cleaned = lines.slice(0, -1).join("\n").replace(/\s+$/, "");
    return { cleaned, toolCall: { message } };
  } catch {
    return { cleaned: output, toolCall: null };
  }
}

function sseEncode(event: string, data: unknown): Uint8Array {
  const encoder = new TextEncoder();
  return encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: conversationId } = await params;

  if (activeRuns.has(conversationId)) {
    return new Response("Conversation already running", { status: 409 });
  }

  const abortController = new AbortController();
  activeRuns.set(conversationId, {
    conversationId,
    abortController,
    startedAt: Date.now(),
  });

  // If the client disconnects, abort the run to avoid orphaned infinite autopilot loops.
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
        // Ensure conversation exists.
        const convo = await prisma.conversation.findUnique({
          where: { id: conversationId },
          include: {
            scenario: { select: { id: true, scenarioText: true, enabled: true } },
          },
        });
        if (!convo) {
          send("error", { message: "Conversation not found" });
          return;
        }

        const initialTitleRaw = convo.title;
        const initialTitle = String(convo.title || "").trim();
        const shouldAutoTitle = !initialTitle || initialTitle.toLowerCase() === "untitled";
        const autoTitleDebug = isTruthyEnv(process.env.CROSSTALK_SUMMARY_DEBUG);

        const scenarioText =
          convo.scenario && convo.scenario.enabled
            ? String(convo.scenario.scenarioText || "").trim()
            : "";

        const body = (await request.json().catch(() => ({}))) as TurnRequestBody;
        const userText = (body.userText ?? "").trim();
        const autopilot = Boolean(body.autopilot);
        const speak = Boolean(body.speak);
        const pacer = createSpeechPacer();

        const userName = await getUserName();
        const aboutMe = await getAboutMe();
        const aboutMeText = String(aboutMe || "").trim();
        const aboutMeBlock = aboutMeText ? `About the user:\n${aboutMeText}` : "";
        const responseGuidelines = await getResponseGuidelines();
        const responseGuidelinesText = String(responseGuidelines || "").trim();
        const responseGuidelinesBlock = responseGuidelinesText
          ? `Response guidelines:\n${responseGuidelinesText}`
          : "";
        const autopilotSettings = await getAutopilotSettings();
        const stopToolEnabled = autopilot && autopilotSettings.toolEnabled;

        const enabledAgents = await prisma.agent.findMany({
          where: { enabled: true, endpoint: { enabled: true } },
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          include: { endpoint: true }, omit: { sourceCard: true },
        });

        if (enabledAgents.length === 0) {
          send("error", { message: "No enabled agents configured" });
          return;
        }

        // Use per-conversation active participants + ordering. If none are configured yet,
        // fallback to enabled endpoints (legacy behavior).
        const participants = await getConversationParticipants(conversationId);
        const activeAgentIds = participants.active.map((p) => p.agentId);

        // Important: `getConversationParticipants()` returns a UI-focused shape and
        // does NOT include agent fields like `systemPrompt` or `contextWindowTokens`.
        // Load full Agent records (and their Endpoint connection) for generation.
        const agentsInOrder =
          activeAgentIds.length > 0
            ? await (async () => {
                const rows = await prisma.agent.findMany({
                  where: { id: { in: activeAgentIds }, enabled: true, endpoint: { enabled: true } },
                  include: { endpoint: true }, omit: { sourceCard: true },
                });
                const byId = new Map(rows.map((a) => [a.id, a]));
                return activeAgentIds
                  .map((id) => byId.get(id))
                  .filter(Boolean) as any[];
              })()
            : (enabledAgents as any[]);

        if (agentsInOrder.length === 0) {
          send("error", { message: "No active participants configured" });
          return;
        }

        const characterById = await loadCharacters(agentsInOrder.map((a) => String(a.id)));
        const groupNames = agentsInOrder.map((a) => String(a.name || "").trim() || "AI");

        const lastAgentIdInOrder =
          (agentsInOrder as Array<{ id: string }>)[agentsInOrder.length - 1]?.id ?? "";

        // If we know the System Endpoint's effective context, we can clamp agent outputs to a
        // "summarizable maximum" so a single-message fallback is always safe.
        const minAgentContextWindowTokens = agentsInOrder.reduce((min: number | null, a: any) => {
          const v = a?.contextWindowTokens;
          if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return min;
          return min === null ? v : Math.min(min, v);
        }, null);
        const systemEndpointSettings = await getSystemEndpointSettings();
        const systemContextTokens =
          systemEndpointSettings.loadedContextTokens ??
          systemEndpointSettings.maxContextTokens ??
          null;
        const safeAgentOutputTokensCap = systemContextTokens
          ? Math.max(
              256,
              computeSystemSummaryBudgets({
                systemContextTokens,
                minAgentContextWindowTokens,
              }).safeSingleMessageTranscriptTokens - 128,
            )
          : null;

        const allAgents = await prisma.agent.findMany({
          select: { id: true, name: true },
        });
        const agentNameById = Object.fromEntries(
          allAgents.map((a) => [a.id, String(a.name || "").trim() || "AI"]),
        ) as Record<string, string>;

        const lastRound = await prisma.message.findFirst({
          where: { conversationId, roundIndex: { not: null } },
          orderBy: [{ roundIndex: "desc" }, { createdAt: "desc" }, { id: "desc" }],
          select: { roundIndex: true },
        });
        let currentRoundIndex =
          typeof lastRound?.roundIndex === "number" ? lastRound.roundIndex + 1 : 0;

        const turnRun = await prisma.run.create({
          data: {
            conversationId,
            status: "RUNNING",
            userMessageId: null,
          },
        });

        send("run_started", { runId: turnRun.id, conversationId });

        let userMessageId: string | null = null;
        if (userText) {
          const userMsg = await prisma.message.create({
            data: {
              conversationId,
              role: "USER",
              content: userText,
              roundIndex: currentRoundIndex,
            },
          });
          // Keep conversation list ordering accurate.
          await prisma.conversation.update({
            where: { id: conversationId },
            data: { updatedAt: new Date() },
          });
          userMessageId = userMsg.id;
          await prisma.run.update({
            where: { id: turnRun.id },
            data: { userMessageId },
          });

          emitChatMessageLog({
            conversationId,
            messageId: userMsg.id,
            role: "USER",
            content: userMsg.content,
            roundIndex: userMsg.roundIndex,
            runId: turnRun.id,
            operation: "turn",
          });

          send("user_message", { id: userMsg.id, content: userMsg.content });
        } else if (!autopilot) {
          send("user_skipped", {});
        }

        const history = await prisma.message.findMany({
          where: { conversationId },
          orderBy: { createdAt: "asc" },
        });
        let historyMessages: DbMessage[] = history.slice();

        let latestSummary = await getLatestConversationSummary(conversationId);

        // In autopilot mode the run can be effectively infinite. Bound in-memory history;
        // the full history is always in Postgres.
        const HISTORY_BUFFER_LIMIT = 2000;
        const AUTO_SUMMARY_KEEP_LAST_MESSAGES = 120;
        const AUTO_SUMMARY_TRIGGER_NEW_MESSAGES = 240;

        let stopAutopilotNotice:
          | null
          | { agentId: string; agentName: string; message: string } = null;

        let autoTitleAttempted = false;
        async function maybeAutoTitleAfterFirstRound() {
          if (!shouldAutoTitle) return;
          if (autoTitleAttempted) return;
          autoTitleAttempted = true;

          try {
            // Re-check current title so a user rename during the first turn suppresses auto-titling.
            const current = await prisma.conversation.findUnique({
              where: { id: conversationId },
              select: { title: true },
            });
            const currentTitle = String(current?.title || "").trim();
            if (currentTitle && currentTitle.toLowerCase() !== "untitled") return;

            if (autoTitleDebug) {
              console.log(
                JSON.stringify({
                  scope: "auto_title",
                  event: "start",
                  conversationId,
                  initialTitle: initialTitleRaw,
                  currentTitle: current?.title ?? null,
                  timestamp: Date.now(),
                }),
              );
            }

            const gen = await generateConversationTitleFromFirstRound({
              conversationId,
              signal: abortController.signal,
            });
            const title = String(gen?.title ?? "").trim();
            if (!title) return;

            const updated = await prisma.conversation.updateMany({
              where: {
                id: conversationId,
                OR: [
                  { title: null },
                  { title: "" },
                  { title: { equals: "Untitled", mode: "insensitive" } },
                  ...(typeof initialTitleRaw === "string" ? [{ title: initialTitleRaw }] : []),
                ],
              },
              data: { title },
            });
            if (updated.count > 0) {
              if (autoTitleDebug) {
                console.log(
                  JSON.stringify({
                    scope: "auto_title",
                    event: "success",
                    conversationId,
                    title,
                    timestamp: Date.now(),
                  }),
                );
              }
              send("conversation_titled", { conversationId, title });
            }
          } catch (err) {
            if (autoTitleDebug) {
              console.log(
                JSON.stringify({
                  scope: "auto_title",
                  event: "error",
                  conversationId,
                  message: err instanceof Error ? err.message : String(err ?? "Unknown error"),
                  timestamp: Date.now(),
                }),
              );
            }
            try {
              send("conversation_title_error", {
                conversationId,
                message: err instanceof Error ? err.message : String(err ?? "Auto-title failed"),
              });
            } catch {
              // ignore
            }
            // Best-effort; never fail the run.
          }
        }

        async function maybeAutoSummarize() {
          const cutoffId = selectAutoSummaryCutoffMessageId({
            messages: historyMessages as any,
            latestSummaryUpToMessageId: latestSummary?.upToMessageId ?? null,
            keepLastMessages: AUTO_SUMMARY_KEEP_LAST_MESSAGES,
            triggerNewMessages: AUTO_SUMMARY_TRIGGER_NEW_MESSAGES,
          });
          if (!cutoffId) return;

          try {
            const gen = await generateConversationSummary({
              conversationId,
              upToMessageId: cutoffId,
              trigger: "AUTO",
              signal: abortController.signal,
            });
            const saved = await createConversationSummaryIfMissing({
              conversationId,
              upToMessageId: cutoffId,
              trigger: "AUTO" as any,
              content: gen.content.trim(),
              systemEndpointId: gen.systemEndpointId,
              systemModel: gen.systemModel,
            });
            latestSummary = saved;
          } catch (err) {
            if (autoTitleDebug) {
              try {
                console.log(
                  JSON.stringify({
                    scope: "auto_summary",
                    event: "error",
                    conversationId,
                    upToMessageId: cutoffId,
                    message: err instanceof Error ? err.message : String(err ?? "Unknown error"),
                    timestamp: Date.now(),
                  }),
                );
              } catch {
                // ignore
              }
            }
            // Auto summaries are best-effort; never fail the run.
          }
        }

        outer: while (true) {
          for (const agent of agentsInOrder as any[]) {
            await pacer.waitUntilLeft(SPEECH_LEAD_MS, abortController.signal);
            if (abortController.signal.aborted) {
              send("stopped", {});
              await prisma.run.update({
                where: { id: turnRun.id },
                data: { status: "STOPPED", finishedAt: new Date() },
              });
              return;
            }

            if (!agent.selectedModel) {
              send("agent_error", {
                agentId: agent.id,
                message: "Agent has no selected model",
              });
              continue;
            }

            // Best-effort: keep long-term memory up to date before prompts grow too large.
            await maybeAutoSummarize();

            let adapter:
              | ReturnType<typeof createAdapterForEndpoint>
              | null = null;
            let endpointMeta:
              | null
              | {
                  id: string;
                  name: string;
                  providerType: string;
                } = null;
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
              send("agent_error", { agentId: agent.id, message });
              continue;
            }

            const agentName = String(agent.name || "").trim() || "AI";
            const voice = speak ? readVoice(agent.voice) : null;
            const memorySummaryBlock = latestSummary?.content?.trim()
              ? `Conversation summary so far:\n${latestSummary.content.trim()}`
              : "";

            // If we have a summary cutoff within our current in-memory buffer, drop messages up to it.
            let slicedHistory = historyMessages;
            if (latestSummary?.upToMessageId) {
              const idx = historyMessages.findIndex((m) => m.id === latestSummary!.upToMessageId);
              if (idx >= 0) slicedHistory = historyMessages.slice(idx + 1);
            }
            const character = characterById.get(agent.id);
            if (!character) {
              send("agent_error", { agentId: agent.id, message: "Agent no longer exists" });
              continue;
            }
            const characterPrompt = buildCharacterPrompt({
              character,
              conversationId,
              conversationScenarioText: scenarioText,
              historyMessages: slicedHistory,
              replyCount: historyMessages.filter((m) => m.role === "ASSISTANT").length,
              userName,
              aboutMeText,
              groupNames,
            });
            const agentTools = await loadAgentTools(agent, body.timeZone);
            const built = buildProviderMessagesForAgentTurn({
              historyMessages: slicedHistory,
              agentNameById,
              userName,
              agentName,
              ...characterPrompt,
              aboutMeBlock,
              memorySummaryBlock,
              responseGuidelinesBlock,
              // The tool call is a line of JSON in the reply, which would be read out.
              stopToolEnabled: stopToolEnabled && !voice,
              stopToolInstructions: STOP_AUTOPILOT_TOOL_INSTRUCTIONS,
              tools: agentTools.tools.length
                ? { agentId: agent.id, instructions: agentTools.instructions }
                : undefined,
              spokenReplyInstructions: voice ? SPOKEN_REPLY_INSTRUCTIONS : undefined,
            });
            const trimmed = trimMessagesToContextWindow({
              messages: built.messages,
              contextWindowTokens:
                agent.contextWindowTokens &&
                Math.max(1, agent.contextWindowTokens - agentTools.estimatedTokens),
            });

            send("agent_started", {
              agentId: agent.id,
              agentName,
              model: agent.selectedModel,
              estimatedInputTokens: trimmed.estimatedInputTokens,
              trimmed: trimmed.wasTrimmed,
            });

            const tracer = trace.getTracer("crosstalk.llm", "1");
            const identity = {
              operation: "turn" as const,
              conversationId,
              runId: turnRun.id,
              agentId: agent.id,
              agentName,
              endpointId: endpointMeta?.id ?? agent.endpointId,
              endpointName: endpointMeta?.name ?? endpointMeta?.id ?? agent.endpointId,
              endpointProviderType: endpointMeta?.providerType ?? "",
              model: agent.selectedModel,
            };

            const outcome = await tracer.startActiveSpan(
              "crosstalk.llm.chat",
              {
                attributes: {
                  "crosstalk.operation": "turn",
                  "crosstalk.conversation.id": conversationId,
                  "crosstalk.run.id": turnRun.id,
                  "crosstalk.endpoint.id": identity.endpointId,
                  "crosstalk.endpoint.name": identity.endpointName,
                  "crosstalk.endpoint.provider_type": identity.endpointProviderType ?? "",
                  "crosstalk.agent.id": agent.id,
                  "crosstalk.agent.name": agentName,
                  "gen_ai.request.model": agent.selectedModel,
                  "crosstalk.estimated_input_tokens": trimmed.estimatedInputTokens,
                  "crosstalk.prompt.trimmed": Boolean(trimmed.wasTrimmed),
                },
              },
              async (span) => {
                try {
                  // Optional small previews in span events (full bodies go to OTEL logs).
                  const mode = includeChatInSpanEventsMode();
                  if (mode !== "off") {
                    const maxChars =
                      mode === "preview" ? Math.min(512, chatPayloadMaxChars()) : chatPayloadMaxChars();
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

                  const agentMaxTokensRaw =
                    typeof agent.maxResponseTokens === "number" ? agent.maxResponseTokens : undefined;
                  const maxTokens =
                    safeAgentOutputTokensCap !== null
                      ? agentMaxTokensRaw === undefined
                        ? safeAgentOutputTokensCap
                        : Math.min(agentMaxTokensRaw, safeAgentOutputTokensCap)
                      : agentMaxTokensRaw;

                  const used: ToolRecord[] = [];
                  let consumed;
                  try {
                    consumed = await consumeStreamChat(
                      streamChatWithTools(adapter!, {
                        tools: agentTools.tools,
                        maxResultChars: agentTools.maxResultChars,
                        used,
                        onTool: (tool) => send("agent_tool", { agentId: agent.id, tool }),
                        model: agent.selectedModel,
                        messages: trimmed.messages,
                        temperature: typeof agent.temperature === "number" ? agent.temperature : undefined,
                        maxTokens,
                        signal: abortController.signal,
                        ...(voice
                          ? {
                              voice,
                              onAudio: (chunk) => {
                                pacer.add(chunk);
                                send("agent_audio", {
                                  agentId: agent.id,
                                  sampleRate: chunk.sampleRate,
                                  pcm: chunk.pcm.toString("base64"),
                                });
                              },
                            }
                          : {}),
                      }),
                      {
                        onDelta: (delta) => send("agent_delta", { agentId: agent.id, delta }),
                        signal: abortController.signal,
                      },
                    );
                  } catch (err) {
                    if (abortController.signal.aborted) {
                      span.setAttribute("crosstalk.run.stopped", true);
                      span.setStatus({ code: SpanStatusCode.ERROR, message: "aborted" });
                      return { aborted: true as const };
                    }
                    const message =
                      err instanceof Error ? err.message : "Unknown provider error";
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

                  let output = consumed.output;
                  let toolCall: null | { message: string } = null;
                  if (stopToolEnabled) {
                    const extracted = extractStopAutopilotToolCall(output);
                    output = extracted.cleaned;
                    toolCall = extracted.toolCall;
                  }

                  const finalText = output.trim();
                  const tokens = computeTokenCounts({
                    estimatedInputTokens: trimmed.estimatedInputTokens,
                    outputText: finalText,
                    reportedUsage: consumed.result.usage,
                  });

                  // Span summary attrs (queryable in Tempo / Splunk, etc.)
                  span.setAttribute("crosstalk.llm.delta_count", consumed.deltaCount);
                  span.setAttribute("crosstalk.llm.duration_ms", consumed.durationMs);
                  if (typeof consumed.timeToFirstTokenMs === "number") {
                    span.setAttribute(
                      "crosstalk.llm.time_to_first_token_ms",
                      consumed.timeToFirstTokenMs,
                    );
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

                  // Optional response preview on the span itself.
                  {
                    const mode = includeChatInSpanEventsMode();
                    if (mode !== "off") {
                      const maxChars =
                        mode === "preview" ? Math.min(512, chatPayloadMaxChars()) : chatPayloadMaxChars();
                      const tr = truncateText(finalText, maxChars);
                      span.addEvent("crosstalk.llm.response_preview", {
                        "crosstalk.preview.truncated": tr.truncated,
                        "crosstalk.preview.text": tr.text,
                        "crosstalk.response.sha256": sha256Hex(finalText),
                      });
                    }
                  }

                  // Persist assistant message (if any), then emit logs/metrics correlated to this span.
                  let msg: DbMessage | null = null;
                  if (finalText) {
                    try {
                      msg = await prisma.message.create({
                        data: {
                          conversationId,
                          role: "ASSISTANT",
                          endpointId: agent.endpointId,
                          agentId: agent.id,
                          content: finalText,
                          toolCalls: used.length ? (used as Prisma.InputJsonValue[]) : undefined,
                          roundIndex: currentRoundIndex,
                        },
                      });
                      // Keep conversation list ordering accurate.
                      await prisma.conversation.update({
                        where: { id: conversationId },
                        data: { updatedAt: new Date() },
                      });
                    } catch (err) {
                      const message =
                        err instanceof Error ? err.message : "Failed to persist assistant message";
                      try {
                        span.recordException(err as any);
                      } catch {
                        // ignore
                      }
                      span.setStatus({ code: SpanStatusCode.ERROR, message });
                      throw err;
                    }

                    span.setAttribute("crosstalk.message.id", msg.id);

                    emitChatMessageLog({
                      conversationId,
                      messageId: msg.id,
                      role: "ASSISTANT",
                      content: msg.content,
                      roundIndex: msg.roundIndex,
                      agentId: msg.agentId ?? agent.id,
                      agentName,
                      endpointId: identity.endpointId,
                      endpointName: identity.endpointName,
                      endpointProviderType: identity.endpointProviderType,
                      runId: turnRun.id,
                      operation: "turn",
                    });
                  }

                  recordLlmMetrics({
                    identity,
                    inputTokens: tokens.inputTokens,
                    outputTokens: tokens.outputTokens,
                    totalTokens: tokens.totalTokens,
                    durationMs: consumed.durationMs,
                    timeToFirstTokenMs: consumed.timeToFirstTokenMs,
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
                    messageId: msg?.id,
                  });

                  span.setStatus({ code: SpanStatusCode.OK });
                  return { aborted: false as const, toolCall, finalText, msg };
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
              // Discard partial output per requirements.
              send("stopped", {});
              await prisma.run.update({
                where: { id: turnRun.id },
                data: { status: "STOPPED", finishedAt: new Date() },
              });
              return;
            }

            if ("error" in outcome) {
              send("agent_error", { agentId: agent.id, message: (outcome as any).error });
              continue;
            }

            const toolCall =
              typeof (outcome as any)?.toolCall === "object" ? (outcome as any).toolCall : null;
            const finalText = String((outcome as any)?.finalText ?? "").trim();
            const msg = ((outcome as any)?.msg ?? null) as DbMessage | null;

            if (!finalText) {
              send("agent_finished", { agentId: agent.id, empty: true });
              if (toolCall) {
                stopAutopilotNotice = {
                  agentId: agent.id,
                  agentName: String(agent.name || "").trim() || "AI",
                  message: toolCall.message || "Conversation complete",
                };
                send("autopilot_stopped", stopAutopilotNotice);
                if (agent.id === lastAgentIdInOrder) {
                  await maybeAutoTitleAfterFirstRound();
                }
                break outer;
              }
              continue;
            }

            if (msg) {
              historyMessages.push(msg);
              send("agent_finished", { agentId: agent.id, messageId: msg.id });
            } else {
              // Should not happen: non-empty output should be persisted.
              send("agent_finished", { agentId: agent.id, empty: true });
              continue;
            }

            if (toolCall) {
              stopAutopilotNotice = {
                agentId: agent.id,
                agentName: String(agent.name || "").trim() || "AI",
                message: toolCall.message || "Conversation complete",
              };
              send("autopilot_stopped", stopAutopilotNotice);
              if (agent.id === lastAgentIdInOrder) {
                await maybeAutoTitleAfterFirstRound();
              }
              break outer;
            }

            if (autopilot && historyMessages.length > HISTORY_BUFFER_LIMIT) {
              const recent = await prisma.message.findMany({
                where: { conversationId },
                orderBy: { createdAt: "desc" },
                take: HISTORY_BUFFER_LIMIT,
              });
              historyMessages = recent.slice().reverse();
            }
          }

          await maybeAutoTitleAfterFirstRound();
          if (!autopilot) break;
          currentRoundIndex += 1;
        }

        // Final best-effort attempt (covers early `break outer` cases).
        await maybeAutoTitleAfterFirstRound();

        await prisma.run.update({
          where: { id: turnRun.id },
          data: { status: "COMPLETED", finishedAt: new Date() },
        });

        send("run_finished", { runId: turnRun.id, conversationId, userMessageId });
      })()
        .catch(async (err) => {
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


