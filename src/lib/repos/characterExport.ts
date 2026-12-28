import type { ImportedImage } from "@/lib/characters/cards";
import type { ExportableAgent } from "@/lib/characters/exportCard";
import { prisma } from "@/lib/db";

/** Loads what a character card holds. The agent's endpoint and model are left out. */
export async function loadExportableAgent(
  id: string,
): Promise<{ agent: ExportableAgent; avatar: ImportedImage | null } | null> {
  const row = await prisma.agent.findUnique({
    where: { id },
    include: {
      avatar: true,
      defaultScenario: true,
      lorebooks: {
        where: { lorebook: { enabled: true } },
        orderBy: { sortOrder: "asc" },
        include: {
          lorebook: {
            include: { entries: { orderBy: [{ insertionOrder: "asc" }, { createdAt: "asc" }] } },
          },
        },
      },
    },
  });
  if (!row) return null;

  return {
    agent: {
      ...row,
      scenario: row.defaultScenario?.scenarioText ?? "",
      lorebooks: row.lorebooks.map(({ lorebook }) => ({
        ...lorebook,
        entries: lorebook.entries.map((e) => ({
          ...e,
          position: e.position === "after_char" ? "after_char" : "before_char",
        })),
      })),
    },
    avatar: row.avatar && { mimeType: row.avatar.mimeType, data: Buffer.from(row.avatar.data) },
  };
}
