import sharp from "sharp";

import {
  isObject,
  parseCharacterFile,
  type ImportedImage,
  type ImportedLoreEntry,
  type ImportedLorebook,
} from "./cards";
import { isPng, writePngText } from "./containers";
import { parseDecorators } from "./lorebook";

/** Writes an agent as a Character Card that Crosstalk, SillyTavern and similar apps can open. */

export type ExportableAgent = {
  name: string;
  nickname: string | null;
  characterDescription: string;
  systemPrompt: string;
  exampleDialogue: string;
  postHistoryInstructions: string;
  greetings: string[];
  groupGreetings: string[];
  creatorNotes: string;
  tags: string[];
  temperature: number | null;
  scenario: string;
  sourceFormat: string | null;
  sourceCard: unknown;
  lorebooks: ImportedLorebook[];
};

type Json = Record<string, unknown>;

const text = (v: unknown) => (typeof v === "string" ? v : "");

function exportEntry(e: ImportedLoreEntry, id: number): Json {
  const extensions: Json = {};
  let content = e.content;

  // SillyTavern does not read @@depth, so depth goes in the fields it does read. Importing
  // the card into Crosstalk turns them back into decorators.
  const { decorators } = parseDecorators(content);
  const depth = Number(decorators.get("depth")?.[0] || NaN);
  if (Number.isFinite(depth) && !decorators.has("position")) {
    const role = ["system", "user", "assistant"].indexOf(decorators.get("role")?.[0] ?? "system");
    Object.assign(extensions, { position: 4, depth, role: Math.max(0, role) });
    let inHeader = true;
    content = content
      .split("\n")
      .filter((line) => {
        if (line.trim() && !line.trim().startsWith("@@")) inHeader = false;
        return !(inHeader && /^\s*@@@?(depth|role)\b/i.test(line));
      })
      .join("\n");
  }
  if (e.caseSensitive) extensions.case_sensitive = true;

  // The /pattern/flags form is understood with or without support for `use_regex`.
  const toRegex = (key: string) =>
    /^\/.+\/[a-z]*$/is.test(key)
      ? key
      : `/${key.replace(/(?<!\\)\//g, "\\/")}/${e.caseSensitive ? "" : "i"}`;

  return {
    id,
    name: e.name,
    comment: e.name,
    keys: e.useRegex ? e.keys.map(toRegex) : e.keys,
    secondary_keys: e.secondaryKeys,
    content,
    enabled: e.enabled,
    constant: e.constant,
    selective: e.selective,
    use_regex: e.useRegex,
    case_sensitive: e.caseSensitive,
    insertion_order: e.insertionOrder,
    ...(e.priority === null ? {} : { priority: e.priority }),
    position: e.position,
    extensions,
  };
}

/** A card holds one lorebook, so an agent's books are combined. */
function exportLorebooks(books: ImportedLorebook[], agentName: string): Json | undefined {
  const entries = books.flatMap((b) => b.entries);
  if (!entries.length) return undefined;
  const largest = (values: (number | null)[]) => {
    const set = values.filter((v) => v !== null);
    return set.length ? Math.max(...set) : undefined;
  };
  return {
    name: books.length === 1 ? books[0]!.name : `${agentName} lore`,
    description: books.length === 1 ? books[0]!.description : "",
    scan_depth: largest(books.map((b) => b.scanDepth)),
    token_budget: largest(books.map((b) => b.tokenBudget)),
    recursive_scanning: books.some((b) => b.recursiveScanning),
    extensions: {},
    entries: entries.map(exportEntry),
  };
}

export function buildCardData(agent: ExportableAgent): Json {
  // Start from the original card, so fields Crosstalk does not use survive the round trip.
  const source =
    agent.sourceFormat?.startsWith("chara_card") &&
    isObject(agent.sourceCard) &&
    isObject(agent.sourceCard.data)
      ? agent.sourceCard
      : null;
  const original: Json = source ? { ...(source.data as Json) } : {};
  const imported = source ? parseCharacterFile(Buffer.from(JSON.stringify(source)))[0] : undefined;
  // These point at files and sites that are not part of the exported card.
  delete original.assets;
  delete original.avatar;

  // Importing joins several card fields into the system prompt. If it was not edited since,
  // they can go back where they came from; otherwise it all becomes the description.
  const promptFields =
    imported?.systemPrompt === agent.systemPrompt
      ? {
          description: text(original.description),
          personality: text(original.personality),
          system_prompt: text(original.system_prompt),
        }
      : { description: agent.systemPrompt, personality: "", system_prompt: "" };

  return {
    ...original,
    name: agent.name,
    nickname: agent.nickname ?? undefined,
    ...promptFields,
    scenario: agent.scenario,
    first_mes: agent.greetings[0] ?? "",
    alternate_greetings: agent.greetings.slice(1),
    group_only_greetings: agent.groupGreetings,
    mes_example: agent.exampleDialogue,
    post_history_instructions:
      imported?.postHistoryInstructions === agent.postHistoryInstructions
        ? text(original.post_history_instructions)
        : agent.postHistoryInstructions,
    creator_notes: agent.creatorNotes,
    tags: agent.tags,
    creator: text(original.creator),
    character_version: text(original.character_version),
    character_book: exportLorebooks(agent.lorebooks, agent.name),
    modification_date: Math.floor(Date.now() / 1000),
    extensions: {
      ...(isObject(original.extensions) ? original.extensions : {}),
      crosstalk: { description: agent.characterDescription, temperature: agent.temperature },
    },
  };
}

export function cardJson(agent: ExportableAgent): string {
  const card = { spec: "chara_card_v3", spec_version: "3.0", data: buildCardData(agent) };
  return JSON.stringify(card, null, 2);
}

/** Drawn with shapes only, because the server may have no fonts installed. */
const PLACEHOLDER = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="600">
    <rect width="400" height="600" fill="#27272a"/>
    <g fill="#71717a"><circle cx="200" cy="230" r="80"/><ellipse cx="200" cy="470" rx="140" ry="120"/></g>
  </svg>`,
);

export async function cardPng(agent: ExportableAgent, avatar: ImportedImage | null): Promise<Buffer> {
  const image =
    avatar && isPng(avatar.data)
      ? avatar.data
      : await sharp(avatar?.data ?? PLACEHOLDER)
          .rotate()
          .png()
          .toBuffer();
  const data = buildCardData(agent);
  const encode = (card: Json) => Buffer.from(JSON.stringify(card)).toString("base64");
  return writePngText(image, {
    chara: encode({ spec: "chara_card_v2", spec_version: "2.0", data }),
    ccv3: encode({ spec: "chara_card_v3", spec_version: "3.0", data }),
  });
}
