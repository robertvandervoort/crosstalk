import { crc32, deflateRawSync } from "node:zlib";

import { parseCharacterFile, parseLorebook } from "./cards";

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function png(text: Record<string, unknown> = {}): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", Buffer.alloc(13)),
    ...Object.entries(text).map(([key, value]) =>
      chunk(
        "tEXt",
        Buffer.from(`${key}\0${Buffer.from(JSON.stringify(value)).toString("base64")}`, "latin1"),
      ),
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function zip(files: Record<string, Buffer | object>): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, value] of Object.entries(files)) {
    const raw = Buffer.isBuffer(value) ? value : Buffer.from(JSON.stringify(value));
    const packed = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(packed.length, 20);
    dir.writeUInt32LE(raw.length, 24);
    dir.writeUInt16LE(nameBytes.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    central.push(dir, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const json = (value: unknown) => Buffer.from(JSON.stringify(value));

const v2 = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Véra",
    description: "{{char}} is a pilot.",
    personality: "dry, precise",
    scenario: "A hangar.",
    first_mes: "Hello {{user}}.",
    mes_example: "<START>\n{{char}}: Hm.",
    system_prompt: "{{original}}\nStay in character.",
    alternate_greetings: ["Oh, you."],
    tags: ["pilot"],
    character_book: {
      entries: [{ keys: ["plane"], content: "It is red.", enabled: true, insertion_order: 3 }],
    },
  },
};

describe("parseCharacterFile", () => {
  it("reads a V2 PNG card and uses the image as the portrait", () => {
    const [c] = parseCharacterFile(png({ chara: v2 }));
    expect(c).toMatchObject({
      format: "chara_card_v2",
      name: "Véra",
      systemPrompt: "Stay in character.\n\n{{char}} is a pilot.\n\nPersonality: dry, precise",
      scenario: "A hangar.",
      greetings: ["Hello {{user}}.", "Oh, you."],
      tags: ["pilot"],
    });
    expect(c!.lorebook).toMatchObject({ name: "Véra lore", entries: [{ keys: ["plane"], insertionOrder: 3 }] });
    expect(c!.avatar?.mimeType).toBe("image/png");
  });

  it("prefers V3 data when both are present", () => {
    const v3 = {
      spec: "chara_card_v3",
      spec_version: "3.0",
      data: { ...v2.data, name: "Newer", nickname: "Vee", group_only_greetings: ["Hi all."] },
    };
    const [c] = parseCharacterFile(png({ chara: v2, ccv3: v3 }));
    expect(c).toMatchObject({
      format: "chara_card_v3",
      name: "Newer",
      nickname: "Vee",
      groupGreetings: ["Hi all."],
    });
  });

  it("reads V1 JSON", () => {
    const [c] = parseCharacterFile(json({ name: "Old", description: "D", first_mes: "Hi" }));
    expect(c).toMatchObject({ format: "chara_card_v1", name: "Old", systemPrompt: "D", avatar: null });
  });

  it("reads a CHARX archive with its embedded portrait", () => {
    const card = {
      spec: "chara_card_v3",
      data: {
        name: "Zip",
        description: "D",
        assets: [
          { type: "icon", name: "main", uri: "embeded://assets/icon/images/main.png", ext: "png" },
          { type: "emotion", name: "happy", uri: "embeded://assets/happy.png", ext: "png" },
        ],
      },
    };
    const [c] = parseCharacterFile(zip({ "card.json": card, "assets/icon/images/main.png": png() }));
    expect(c!.avatar?.data.equals(png())).toBe(true);
    expect(c!.warnings).toHaveLength(1);
  });

  it("reads a Backyard AI archive", () => {
    const [c] = parseCharacterFile(
      zip({
        "manifest.json": { characters: ["characters/a/character.json"], scenarios: ["scenarios/1.json"] },
        "characters/a/character.json": {
          name: "Back",
          persona: "{character} likes {user}.",
          images: [{ path: "images/p.png" }],
          loreItems: [{ key: "sea, ship", value: "Salty." }],
        },
        "characters/a/images/p.png": png(),
        "scenarios/1.json": { narrative: "At sea.", firstMessages: [{ text: "#{character}: Ahoy" }] },
      }),
    );
    expect(c).toMatchObject({
      format: "backyard",
      systemPrompt: "{{char}} likes {{user}}.",
      scenario: "At sea.",
      greetings: ["{{char}}: Ahoy"],
    });
    expect(c!.lorebook?.entries[0]?.keys).toEqual(["sea", "ship"]);
    expect(c!.avatar).not.toBeNull();
  });

  it("reads LobeHub and Open WebUI files, skipping models without a prompt", () => {
    const lobe = { identifier: "x", meta: { title: "Coach", tags: ["a"] }, config: { systemRole: "Be a coach" } };
    expect(parseCharacterFile(json(lobe))[0]).toMatchObject({ name: "Coach", systemPrompt: "Be a coach" });

    const models = [
      { id: "base", info: { id: "base", name: "Base", params: {}, meta: {} } },
      { id: "m", info: { id: "m", name: "Mia", base_model_id: "g", params: { system: "Help {{USER_NAME}}" }, meta: {} } },
    ];
    const found = parseCharacterFile(json(models));
    expect(found.map((c) => [c.name, c.systemPrompt])).toEqual([["Mia", "Help {{user}}"]]);
  });

  it("explains files it cannot use", () => {
    expect(() => parseCharacterFile(png())).toThrow(/no character data/);
    expect(() => parseCharacterFile(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toThrow(/Only PNG/);
    expect(() => parseCharacterFile(Buffer.from("nope"))).toThrow(/not valid JSON/);
    expect(() => parseCharacterFile(json({ hello: 1 }))).toThrow(/No supported character/);
    expect(() => parseCharacterFile(zip({ "a.txt": {} }))).toThrow(/does not contain/);
  });
});

describe("parseLorebook", () => {
  it("reads SillyTavern world files, keeping at-depth placement", () => {
    const book = parseLorebook(
      {
        entries: {
          0: { key: ["cat"], keysecondary: [], comment: "Cats", content: "Meow", order: 7, position: 4, depth: 2, role: 1 },
          1: { key: ["dog"], content: "Woof", disable: true, position: 1 },
        },
      },
      "World",
    );
    expect(book).toMatchObject({
      name: "World",
      entries: [
        { name: "Cats", content: "@@depth 2\n@@role user\nMeow", insertionOrder: 7, enabled: true },
        { content: "Woof", enabled: false, position: "after_char" },
      ],
    });
  });
});
