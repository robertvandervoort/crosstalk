import sharp from "sharp";

import { parseCharacterFile, type ImportedCharacter } from "./cards";
import { readPngText, writePngText } from "./containers";
import { buildCardData, cardJson, cardPng, type ExportableAgent } from "./exportCard";

const original = {
  spec: "chara_card_v3",
  spec_version: "3.0",
  data: {
    name: "Véra",
    nickname: "Vee",
    description: "{{char}} is a pilot.",
    personality: "dry",
    system_prompt: "{{original}} Be brief.",
    scenario: "A hangar.",
    first_mes: "Hello.",
    alternate_greetings: ["Oh, you."],
    group_only_greetings: ["Hi all."],
    mes_example: "<START>\n{{char}}: Hm.",
    post_history_instructions: "{{original}} Stay in character.",
    creator_notes: "Notes",
    creator: "someone",
    character_version: "7",
    tags: ["pilot"],
    assets: [{ type: "icon", name: "main", uri: "embeded://gone.png", ext: "png" }],
    extensions: { other_app: { a: 1 } },
    character_book: {
      name: "Planes",
      scan_depth: 6,
      extensions: {},
      entries: [
        { keys: ["plane"], secondary_keys: ["red"], content: "@@activate_only_after 2\nFast.", enabled: true, insertion_order: 3, selective: true, extensions: { position: 4, depth: 2, role: 1 } },
        { keys: ["sto(rm|p)"], content: "Loud.", enabled: false, insertion_order: 4, use_regex: true, position: "after_char", priority: 9, extensions: {} },
      ],
    },
  },
};

/** What saving an import and loading it again for export gives. */
function saved(c: ImportedCharacter): ExportableAgent {
  return { ...c, sourceFormat: c.format, lorebooks: c.lorebook ? [c.lorebook] : [] };
}

const parse = (value: string | Buffer) => parseCharacterFile(Buffer.from(value))[0]!;
const imported = parse(JSON.stringify(original));

/** Everything that matters to the user; the source card and warnings legitimately differ. */
function essentials(c: ImportedCharacter) {
  const { lorebook } = c;
  return { ...c, sourceCard: null, warnings: [], avatar: null, lorebook: lorebook && { ...lorebook, entries: lorebook.entries.map((e) => ({ ...e, keys: e.useRegex ? [] : e.keys })) } };
}

describe("exporting a character card", () => {
  it("round-trips an imported card", () => {
    const again = parse(cardJson(saved(imported)));
    expect(essentials(again)).toEqual(essentials(imported));
    expect(again.lorebook!.entries[1]!.keys).toEqual(["/sto(rm|p)/i"]);
  });

  it("keeps the original card's own fields when they were not edited", () => {
    const data = buildCardData(saved(imported));
    expect(data).toMatchObject({
      description: "{{char}} is a pilot.",
      personality: "dry",
      system_prompt: "{{original}} Be brief.",
      post_history_instructions: "{{original}} Stay in character.",
      creator: "someone",
      character_version: "7",
      extensions: { other_app: { a: 1 } },
    });
    expect(data).not.toHaveProperty("assets");
  });

  it("exports edits instead of the original text", () => {
    const edited = { ...saved(imported), name: "Zoe", systemPrompt: "New persona", scenario: "", temperature: 0.4 };
    const data = buildCardData(edited);
    expect(data).toMatchObject({ name: "Zoe", description: "New persona", personality: "", system_prompt: "", scenario: "" });
    expect(parse(cardJson(edited)).temperature).toBe(0.4);
  });

  it("writes lorebook depth where SillyTavern reads it", () => {
    const book = buildCardData(saved(imported)).character_book as { entries: Record<string, unknown>[] };
    expect(book.entries[0]).toMatchObject({
      content: "@@activate_only_after 2\nFast.",
      extensions: { position: 4, depth: 2, role: 1 },
    });
  });

  it("writes a PNG with the portrait and only the current card", async () => {
    const plain = await sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } }).png().toBuffer();
    const old = writePngText(plain, { chara: "b2xk", Location: "home" });
    const out = await cardPng(saved(imported), { mimeType: "image/png", data: old });

    expect(Array.from(readPngText(out).keys())).toEqual(["chara", "ccv3"]);
    expect(await sharp(out).metadata()).toMatchObject({ format: "png", width: 3, height: 2 });
    expect(essentials(parse(out))).toEqual(essentials(imported));
  });

  it("converts other image types, and draws a placeholder when there is no portrait", async () => {
    const jpeg = await sharp({ create: { width: 5, height: 4, channels: 3, background: "red" } }).jpeg().toBuffer();
    const converted = await cardPng(saved(imported), { mimeType: "image/jpeg", data: jpeg });
    expect(await sharp(converted).metadata()).toMatchObject({ format: "png", width: 5, height: 4 });
    expect(await sharp(await cardPng(saved(imported), null)).metadata()).toMatchObject({ width: 400, height: 600 });
  });
});
