import { MAX_FILE_BYTES, parseCharacterFile, type ImportedCharacter } from "@/lib/characters/cards";
import { importFromUrl } from "@/lib/characters/remote";
import { prisma } from "@/lib/db";
import { saveImportedCharacters, type ImportChoice } from "@/lib/repos/characterImport";

export const runtime = "nodejs";

function toPreview(c: ImportedCharacter, index: number) {
  const { avatar, lorebook, format, name, systemPrompt, scenario, greetings, groupGreetings } = c;
  const warnings = [...c.warnings];
  if (!avatar && c.remoteAvatar) {
    warnings.push("The portrait is only a web link in this file, and it was not downloaded.");
  }
  return {
    index,
    format,
    name,
    systemPrompt,
    scenario,
    greetings,
    groupGreetings,
    creatorNotes: c.creatorNotes,
    tags: c.tags,
    warnings,
    avatarUrl: avatar ? `data:${avatar.mimeType};base64,${avatar.data.toString("base64")}` : null,
    lorebook: lorebook ? { name: lorebook.name, entryCount: lorebook.entries.length } : null,
  };
}

function readChoices(raw: string): ImportChoice[] {
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error("Invalid import choices.");
  return parsed.map((c: Record<string, unknown>) => ({
    index: Number(c.index),
    endpointId: String(c.endpointId ?? ""),
    selectedModel: c.selectedModel ? String(c.selectedModel) : null,
    name: String(c.name ?? ""),
    systemPrompt: String(c.systemPrompt ?? ""),
    includeScenario: c.includeScenario !== false,
    includeLorebook: c.includeLorebook !== false,
    includeAvatar: c.includeAvatar !== false,
  }));
}

/**
 * The last link that was previewed. Saving uses it instead of downloading again, so what was
 * reviewed is what gets saved. Previewing the same link again uses it too, because some sites
 * refuse a second download of the same card for a while.
 */
let reviewed: { url: string; characters: ImportedCharacter[]; expiry: NodeJS.Timeout } | null = null;

async function loadUrl(url: string): Promise<ImportedCharacter[]> {
  const characters = await importFromUrl(url);
  if (reviewed) clearTimeout(reviewed.expiry);
  const expiry = setTimeout(() => (reviewed = null), 15 * 60_000);
  expiry.unref();
  reviewed = { url, characters, expiry };
  return characters;
}

/**
 * Form fields: `file` or `url`, and optionally `choices` (JSON). Without `choices` this only returns a
 * preview; with it, the chosen characters are saved.
 */
export async function POST(request: Request) {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 5_000_000) {
    return new Response("This file is larger than 50 MB.", { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const url = form?.get("url");

  try {
    const rawChoices = form?.get("choices");
    let characters: ImportedCharacter[];
    if (file instanceof File) {
      characters = parseCharacterFile(Buffer.from(await file.arrayBuffer()));
    } else if (typeof url === "string" && url.trim()) {
      characters = reviewed?.url === url ? reviewed.characters : await loadUrl(url);
    } else {
      throw new Error("Choose a file or paste a link to import.");
    }
    if (typeof rawChoices !== "string") {
      return Response.json({ characters: characters.map(toPreview) });
    }

    const choices = readChoices(rawChoices);
    if (!choices.length) throw new Error("Select at least one character.");
    const endpointIds = Array.from(new Set(choices.map((c) => c.endpointId)));
    const known = await prisma.endpoint.count({ where: { id: { in: endpointIds } } });
    if (known !== endpointIds.length) throw new Error("Choose an endpoint for each character.");

    const agentIds = await saveImportedCharacters(characters, choices);
    return Response.json({ agentIds }, { status: 201 });
  } catch (err) {
    return new Response(err instanceof Error ? err.message : "Import failed", { status: 400 });
  }
}
