import { prisma } from "@/lib/db";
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

export const runtime = "nodejs";

type MessagesPostBody = {
  action?: string;
  messageId?: string;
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
    include: { agent: { select: { name: true } } },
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

        let adapter: ReturnType<typeof createAdapterForEndpoint>;
        try {
          const { endpoint, apiKey } = await getEndpointForUse(agent.endpointId);
          adapter = createAdapterForEndpoint({ endpoint, apiKey });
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
        const agentPrompt = String(agent.systemPrompt || "").trim();
        const latestSummary = await getLatestConversationSummaryAtOrBeforeMessage(
          conversationId,
          messageId,
        );
        const memorySummaryBlock = latestSummary?.content?.trim()
          ? `Conversation summary so far:\n${latestSummary.content.trim()}`
          : "";

        const built = buildProviderMessagesForAgentTurn({
          historyMessages,
          agentNameById,
          userName,
          agentName,
          scenarioText,
          aboutMeBlock,
          memorySummaryBlock,
          agentPrompt,
          responseGuidelinesBlock,
          stopToolEnabled: false,
          stopToolInstructions: "",
          mcpToolEnabled: false,
          mcpToolInstructions: "",
        });

        const trimmed = trimMessagesToContextWindow({
          messages: built.messages,
          contextWindowTokens: agent.contextWindowTokens,
        });

        send("message_regen_started", {
          messageId,
          agentId: agent.id,
          agentName,
          model: agent.selectedModel,
          estimatedInputTokens: trimmed.estimatedInputTokens,
          trimmed: trimmed.wasTrimmed,
        });

        let output = "";
        try {
          for await (const delta of adapter.streamChat({
            model: agent.selectedModel,
            messages: trimmed.messages,
            temperature: typeof agent.temperature === "number" ? agent.temperature : undefined,
            maxTokens:
              typeof agent.maxResponseTokens === "number" ? agent.maxResponseTokens : undefined,
            signal: abortController.signal,
          })) {
            if (abortController.signal.aborted) break;
            output += delta;
            send("message_regen_delta", { messageId, delta });
          }
        } catch (err) {
          if (abortController.signal.aborted) {
            send("stopped", {});
            return;
          }
          const message = err instanceof Error ? err.message : "Unknown provider error";
          send("message_regen_error", { messageId, message });
          return;
        }

        if (abortController.signal.aborted) {
          send("stopped", {});
          return;
        }

        const finalText = output.trim();
        if (!finalText) {
          send("message_regen_error", { messageId, message: "Model returned empty output" });
          return;
        }

        await prisma.$transaction([
          prisma.message.update({
            where: { id: messageId },
            data: {
              content: finalText,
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


