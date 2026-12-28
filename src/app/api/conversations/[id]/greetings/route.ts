import { characterMacros } from "@/lib/characters/characterPrompt";
import { expandMacros } from "@/lib/characters/macros";
import { prisma } from "@/lib/db";
import { activeRuns } from "@/lib/orchestrator/activeRuns";
import { getAboutMe, getUserName } from "@/lib/repos/appSettings";
import { loadGroupNames } from "@/lib/repos/characters";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Greetings the active agents can open this chat with, macros filled in. */
async function loadGreetings(conversationId: string) {
  const [conversation, participants, userName, aboutMe, groupNames] = await Promise.all([
    prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { scenario: { select: { scenarioText: true, enabled: true } } },
    }),
    prisma.conversationParticipant.findMany({
      where: { conversationId, active: true, agent: { enabled: true, endpoint: { enabled: true } } },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: {
        agent: {
          select: {
            id: true,
            name: true,
            nickname: true,
            endpointId: true,
            greetings: true,
            groupGreetings: true,
            defaultScenario: { select: { scenarioText: true, enabled: true } },
          },
        },
      },
    }),
    getUserName(),
    getAboutMe(),
    loadGroupNames(conversationId),
  ]);
  if (!conversation) return null;

  return participants
    .map(({ agent }) => {
      const scenario = [conversation.scenario, agent.defaultScenario].find(
        (s) => s?.enabled && s.scenarioText.trim(),
      );
      const macros = characterMacros({
        character: agent,
        conversationId,
        userName,
        groupNames,
        fields: { scenario: scenario?.scenarioText ?? "", persona: String(aboutMe ?? "") },
      });
      const raw = [...(participants.length > 1 ? agent.groupGreetings : []), ...agent.greetings];
      return {
        agentId: agent.id,
        agentName: agent.name,
        endpointId: agent.endpointId,
        greetings: raw.map((g) => expandMacros(g, macros).trim()).filter(Boolean),
      };
    })
    .filter((a) => a.greetings.length);
}

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params;
  const agents = await loadGreetings(id);
  if (!agents) return new Response("Not found", { status: 404 });
  return Response.json({ agents });
}

/** Opens an empty chat with the chosen greeting text. */
export async function POST(request: Request, { params }: Context) {
  const { id: conversationId } = await params;
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  // The text is sent back as shown, so `{{random}}` greetings are saved exactly as previewed.
  const content = String(body.content ?? "").trim();
  const agent = (await loadGreetings(conversationId))?.find((a) => a.agentId === body.agentId);
  if (!agent || !content) return new Response("Greeting not found", { status: 404 });
  if (activeRuns.has(conversationId)) {
    return new Response("Conversation already running", { status: 409 });
  }

  const message = await prisma.$transaction(async (tx) => {
    // Locks the conversation so two clicks cannot both add a greeting.
    await tx.conversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
    if (await tx.message.count({ where: { conversationId } })) return null;
    return tx.message.create({
      data: {
        conversationId,
        role: "ASSISTANT",
        agentId: agent.agentId,
        endpointId: agent.endpointId,
        content,
      },
    });
  });
  if (!message) return new Response("This chat has already started.", { status: 409 });
  return Response.json({ message }, { status: 201 });
}
