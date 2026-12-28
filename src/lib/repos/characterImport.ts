import { Prisma } from "@prisma/client";

import type { ImportedCharacter } from "@/lib/characters/cards";
import { prisma } from "@/lib/db";

export type ImportChoice = {
  /** Position of the character in the file. */
  index: number;
  endpointId: string;
  selectedModel: string | null;
  name: string;
  systemPrompt: string;
  includeScenario: boolean;
  includeLorebook: boolean;
  includeAvatar: boolean;
};

/** Saves reviewed characters. Either all of them are created or none are. */
export async function saveImportedCharacters(
  characters: ImportedCharacter[],
  choices: ImportChoice[],
): Promise<string[]> {
  return prisma.$transaction(
    async (tx) => {
      const ids: string[] = [];
      let sortOrder = await tx.agent.count();
      for (const choice of choices) {
        const c = characters[choice.index];
        if (!c) throw new Error("The file no longer matches the reviewed characters.");
        const name = choice.name.trim() || c.name;

        const agent = await tx.agent.create({
          data: {
            endpoint: { connect: { id: choice.endpointId } },
            name,
            nickname: c.nickname || null,
            characterDescription: c.characterDescription,
            systemPrompt: choice.systemPrompt,
            selectedModel: choice.selectedModel,
            temperature: c.temperature === null ? null : Math.max(0, Math.min(2, c.temperature)),
            exampleDialogue: c.exampleDialogue,
            postHistoryInstructions: c.postHistoryInstructions,
            greetings: c.greetings,
            groupGreetings: c.groupGreetings,
            creatorNotes: c.creatorNotes,
            tags: c.tags,
            sortOrder: sortOrder++,
            sourceFormat: c.format,
            sourceCard: JSON.parse(JSON.stringify(c.sourceCard ?? null)) ?? Prisma.DbNull,
            ...(choice.includeScenario && c.scenario
              ? {
                  defaultScenario: {
                    create: { scenarioName: `${name}: scenario`, scenarioText: c.scenario },
                  },
                }
              : {}),
            ...(choice.includeAvatar && c.avatar
              ? {
                  avatar: {
                    create: { mimeType: c.avatar.mimeType, data: new Uint8Array(c.avatar.data) },
                  },
                }
              : {}),
            ...(choice.includeLorebook && c.lorebook
              ? {
                  lorebooks: {
                    create: {
                      lorebook: {
                        create: { ...c.lorebook, entries: { create: c.lorebook.entries } },
                      },
                    },
                  },
                }
              : {}),
          },
          select: { id: true },
        });
        ids.push(agent.id);
      }
      return ids;
    },
    { timeout: 60_000 },
  );
}
