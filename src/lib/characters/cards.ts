import path from "node:path";

import { isPng, isZip, openZip, readPngText, sniffImageType, type ZipReader } from "./containers";

/** Turns character files from other platforms into one shape Crosstalk can save. */

export type ImportedLoreEntry = {
  name: string;
  keys: string[];
  secondaryKeys: string[];
  content: string;
  enabled: boolean;
  constant: boolean;
  selective: boolean;
  useRegex: boolean;
  caseSensitive: boolean;
  insertionOrder: number;
  priority: number | null;
  position: "before_char" | "after_char";
};

export type ImportedLorebook = {
  name: string;
  description: string;
  scanDepth: number | null;
  tokenBudget: number | null;
  recursiveScanning: boolean;
  entries: ImportedLoreEntry[];
};

export type ImportedImage = { mimeType: string; data: Buffer };

export type ImportedCharacter = {
  format: string;
  name: string;
  nickname: string;
  /** Short text for participant lists; only cards exported by Crosstalk have it. */
  characterDescription: string;
  /** Persona text, ready to use as the agent's system prompt. */
  systemPrompt: string;
  scenario: string;
  exampleDialogue: string;
  postHistoryInstructions: string;
  greetings: string[];
  groupGreetings: string[];
  creatorNotes: string;
  tags: string[];
  temperature: number | null;
  lorebook: ImportedLorebook | null;
  avatar: ImportedImage | null;
  /** Address of a portrait that the file links to instead of containing. */
  remoteAvatar: string | null;
  /** The original card, without embedded images. */
  sourceCard: unknown;
  warnings: string[];
};

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_AVATAR_BYTES = 10 * 1024 * 1024;
const MAX_JSON_BYTES = 20 * 1024 * 1024;
const MAX_CHARACTERS = 200;

type Json = Record<string, unknown>;

export const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Json => (isObject(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const webLink = (v: unknown): string | null => (/^https?:\/\//i.test(str(v)) ? str(v) : null);
const strings = (v: unknown): string[] => list(v).map(str).filter(Boolean);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const int = (v: unknown): number | null => {
  const n = num(v);
  return n === null ? null : Math.max(-2147483648, Math.min(2147483647, Math.trunc(n)));
};

function parseJson(text: string): unknown {
  try {
    // Postgres cannot store NUL characters.
    return JSON.parse(text.replace(/^\uFEFF/, ""), (_key, value) =>
      typeof value === "string" ? value.replaceAll("\0", "") : value,
    );
  } catch {
    throw new Error("The character data in this file is not valid JSON.");
  }
}

function joinSections(...sections: string[]): string {
  return sections.filter(Boolean).join("\n\n");
}

/** Accepts card lorebooks (V2/V3), standalone V3 lorebooks, and SillyTavern world files. */
export function parseLorebook(raw: unknown, fallbackName: string): ImportedLorebook | null {
  const root = obj(raw);
  const book = root.spec === "lorebook_v3" ? obj(root.data) : root;
  const rawEntries = Array.isArray(book.entries) ? book.entries : Object.values(obj(book.entries));

  const entries = rawEntries.filter(isObject).map((e, index): ImportedLoreEntry => {
    const ext = obj(e.extensions);
    // SillyTavern stores its position as a number: 0 before, 1 after, 4 at a chat depth.
    const stPosition = num(ext.position) ?? num(e.position);
    let content = str(e.content);
    if (stPosition === 4 && content && !/^@@@?depth\b/m.test(content)) {
      const role = ["system", "user", "assistant"][num(ext.role) ?? num(e.role) ?? 0] ?? "system";
      content = `@@depth ${num(ext.depth) ?? num(e.depth) ?? 4}\n@@role ${role}\n${content}`;
    }
    const after = stPosition === null ? e.position === "after_char" : stPosition === 1;
    return {
      name: str(e.name) || str(e.comment),
      keys: strings(e.keys ?? e.key),
      secondaryKeys: strings(e.secondary_keys ?? e.keysecondary),
      content,
      enabled: e.enabled !== false && e.disable !== true,
      constant: e.constant === true,
      selective: e.selective === true,
      useRegex: e.use_regex === true,
      caseSensitive: e.case_sensitive === true || e.caseSensitive === true,
      insertionOrder: int(e.insertion_order ?? e.order) ?? index,
      priority: int(e.priority),
      position: after ? "after_char" : "before_char",
    };
  });
  if (!entries.length) return null;

  return {
    name: str(book.name) || fallbackName,
    description: str(book.description),
    scanDepth: int(book.scan_depth),
    tokenBudget: int(book.token_budget),
    recursiveScanning: book.recursive_scanning === true,
    entries,
  };
}

export function toImage(data: Buffer | null): ImportedImage | null {
  if (!data || data.length > MAX_AVATAR_BYTES) return null;
  const mimeType = sniffImageType(data);
  return mimeType ? { mimeType, data } : null;
}

type AssetSource = { file?: Buffer; zip?: ZipReader };

function readAsset(uri: string, source: AssetSource): ImportedImage | null {
  if (uri === "ccdefault:") return toImage(source.file ?? null);
  // The spec spells it "embeded"; some tools use the correct spelling.
  const embedded = /^embedd?ed:\/\/(.+)$/i.exec(uri);
  if (embedded) return toImage(source.zip?.read(embedded[1]!, MAX_AVATAR_BYTES) ?? null);
  const inline = /^data:[^,]*;base64,(.+)$/is.exec(uri);
  if (inline) return toImage(Buffer.from(inline[1]!, "base64"));
  return null;
}

/** Character Card V1, V2 and V3. */
function fromCard(raw: Json, source: AssetSource): ImportedCharacter {
  const data = isObject(raw.data) ? raw.data : raw;
  const version = raw.spec === "chara_card_v3" ? 3 : raw.spec === "chara_card_v2" ? 2 : 1;
  // Older Pygmalion/TavernAI exports use the names on the right.
  const name = str(data.name) || str(data.char_name);
  const description = str(data.description) || str(data.char_persona);
  const personality = str(data.personality);
  const warnings: string[] = [];

  const assets = list(data.assets).filter(isObject);
  const icons = assets.filter((a) => a.type === "icon");
  const icon = icons.find((a) => a.name === "main") ?? icons[0];
  const iconUri = str(icon?.uri);
  const avatar = (iconUri ? readAsset(iconUri, source) : null) ?? toImage(source.file ?? null);
  const otherAssets = assets.filter((a) => a !== icon && a.uri !== "ccdefault:").length;
  if (otherAssets) {
    warnings.push(`${otherAssets} extra asset(s), such as expressions or backgrounds, were not imported.`);
  }

  // Written by Crosstalk's own export.
  const crosstalk = obj(obj(data.extensions).crosstalk);

  const sourceCard = structuredClone(raw);
  for (const asset of list((isObject(sourceCard.data) ? sourceCard.data : sourceCard).assets)) {
    if (isObject(asset) && str(asset.uri).startsWith("data:")) asset.uri = "";
  }

  return {
    format: `chara_card_v${version}`,
    name,
    nickname: str(data.nickname),
    characterDescription: str(crosstalk.description),
    systemPrompt: joinSections(
      // {{original}} means "the app's own prompt here"; Crosstalk adds its own around this.
      str(data.system_prompt).replace(/\{\{original\}\}/gi, "").trim(),
      description,
      personality && `Personality: ${personality}`,
    ),
    scenario: str(data.scenario) || str(data.world_scenario),
    exampleDialogue: str(data.mes_example) || str(data.example_dialogue),
    postHistoryInstructions: str(data.post_history_instructions)
      .replace(/\{\{original\}\}/gi, "")
      .trim(),
    greetings: [
      str(data.first_mes) || str(data.char_greeting),
      ...strings(data.alternate_greetings),
    ].filter(Boolean),
    groupGreetings: strings(data.group_only_greetings),
    creatorNotes: str(data.creator_notes) || str(raw.creatorcomment),
    tags: strings(data.tags),
    temperature: num(crosstalk.temperature),
    lorebook: data.character_book ? parseLorebook(data.character_book, `${name} lore`) : null,
    avatar,
    remoteAvatar: webLink(iconUri) ?? webLink(data.avatar),
    sourceCard,
    warnings,
  };
}

function simpleCharacter(
  format: string,
  sourceCard: unknown,
  fields: Partial<ImportedCharacter>,
): ImportedCharacter {
  return {
    format,
    name: "",
    nickname: "",
    characterDescription: "",
    systemPrompt: "",
    scenario: "",
    exampleDialogue: "",
    postHistoryInstructions: "",
    greetings: [],
    groupGreetings: [],
    creatorNotes: "",
    tags: [],
    temperature: null,
    lorebook: null,
    avatar: null,
    remoteAvatar: null,
    sourceCard,
    warnings: [],
    ...fields,
  };
}

function fromLobeHub(raw: Json): ImportedCharacter {
  const config = obj(raw.config);
  const meta = obj(raw.meta);
  const opening = str(config.openingMessage);
  return simpleCharacter("lobehub", raw, {
    name: str(meta.title) || str(raw.identifier),
    systemPrompt: str(config.systemRole),
    creatorNotes: str(meta.description),
    greetings: opening ? [opening] : [],
    tags: strings(meta.tags),
    temperature: num(obj(config.params).temperature),
    remoteAvatar: webLink(meta.avatar),
  });
}

function fromOpenWebUi(raw: Json): ImportedCharacter {
  const info = isObject(raw.info) ? raw.info : raw;
  const meta = obj(info.meta);
  const params = obj(info.params);
  const picture = str(meta.profile_image_url);
  return simpleCharacter(
    "open_webui",
    { ...info, meta: { ...meta, profile_image_url: "", background_image_data: undefined } },
    {
      name: str(info.name) || str(info.id),
      systemPrompt: str(params.system)
        .replaceAll("{{USER_NAME}}", "{{user}}")
        .replaceAll("{{CURRENT_DATE}}", "{{date}}")
        .replaceAll("{{CURRENT_TIME}}", "{{time}}"),
      creatorNotes: str(meta.description),
      tags: list(meta.tags)
        .map((t) => str(isObject(t) ? t.name : t))
        .filter(Boolean),
      temperature: num(params.temperature),
      avatar: picture.startsWith("data:") ? readAsset(picture, {}) : null,
      remoteAvatar: webLink(picture),
    },
  );
}

function isLobeHub(v: unknown): v is Json {
  return isObject(v) && isObject(v.config) && typeof v.config.systemRole === "string";
}

function isOpenWebUi(v: unknown): v is Json {
  if (!isObject(v)) return false;
  const info = isObject(v.info) ? v.info : v;
  return isObject(info.params) && ("base_model_id" in info || "meta" in info);
}

function isCard(v: unknown): v is Json {
  if (!isObject(v)) return false;
  if (typeof v.spec === "string" && v.spec.startsWith("chara_card")) return isObject(v.data);
  const data = isObject(v.data) ? v.data : v;
  const hasName = Boolean(str(data.name) || str(data.char_name));
  return (
    hasName &&
    ["description", "personality", "first_mes", "char_persona", "mes_example"].some((k) => k in data)
  );
}

function fromJson(raw: unknown, source: AssetSource): ImportedCharacter[] {
  if (isCard(raw)) return [fromCard(raw, source)];
  if (isLobeHub(raw)) return [fromLobeHub(raw)];

  // Exports that hold several characters.
  const state = obj(obj(raw).state);
  const items = Array.isArray(raw) ? raw : list(state.sessions ?? state.agents);
  if (items.length > MAX_CHARACTERS) {
    throw new Error(`This file has ${items.length} characters; the limit is ${MAX_CHARACTERS}.`);
  }
  const found = (items.length ? items : [raw]).flatMap((item) => {
    if (isCard(item)) return [fromCard(item, {})];
    if (isLobeHub(item)) return [fromLobeHub(item)];
    // Open WebUI also lists plain base models, which have no prompt to import.
    if (isOpenWebUi(item)) return [fromOpenWebUi(item)].filter((c) => c.systemPrompt);
    return [];
  });
  if (!found.length) throw new Error("No supported character was found in this file.");
  return found;
}

/** Backyard AI writes `{character}`, `{user}`, `#{character}:` and `#{user}:`. */
function backyardMacros(v: unknown): string {
  return str(v)
    .replace(/#\{user\}:/gi, "{{user}}:")
    .replace(/#\{character\}:/gi, "{{char}}:")
    .replace(/(?<!\{)\{character\}(?!\})/gi, "{{char}}")
    .replace(/(?<!\{)\{user\}(?!\})/gi, "{{user}}");
}

function fromBackyard(zip: ZipReader, manifest: Json): ImportedCharacter[] {
  const readJson = (name: string): Json => {
    const file = zip.read(name, MAX_JSON_BYTES);
    return file ? obj(parseJson(file.toString("utf8"))) : {};
  };
  const scenarios = strings(manifest.scenarios).map(readJson);
  const first = scenarios[0] ?? {};
  const greetings = scenarios
    .map((s) => backyardMacros(obj(list(s.firstMessages)[0]).text))
    .filter(Boolean);

  return strings(manifest.characters)
    .slice(0, MAX_CHARACTERS)
    .map((characterPath) => {
      const c = readJson(characterPath);
      const name = str(c.name) || str(c.displayName);
      const image = str(obj(list(c.images)[0]).path);
      const imagePath = path.posix.join(path.posix.dirname(characterPath), image);
      const lore = list(c.loreItems)
        .filter(isObject)
        .map((item, index) => ({
          keys: backyardMacros(item.key).split(","),
          content: backyardMacros(item.value),
          insertion_order: index,
        }));
      return simpleCharacter(
        "backyard",
        { manifest, character: c, scenarios: scenarios.map((s) => ({ ...s, messages: undefined })) },
        {
          name,
          systemPrompt: joinSections(
            backyardMacros(first.formattingInstructions),
            backyardMacros(c.persona),
          ),
          scenario: backyardMacros(first.narrative),
          exampleDialogue: list(first.exampleMessages)
            .map((m) => backyardMacros(obj(m).text))
            .filter(Boolean)
            .map((text) => `<START>\n${text}`)
            .join("\n"),
          greetings: Array.from(new Set(greetings)),
          tags: c.isNSFW === true ? ["nsfw"] : [],
          temperature: num(first.temperature),
          lorebook: parseLorebook({ entries: lore }, `${name} lore`),
          avatar: image ? toImage(zip.read(imagePath, MAX_AVATAR_BYTES)) : null,
        },
      );
    });
}

function parseContainer(file: Buffer): ImportedCharacter[] {
  if (isPng(file)) {
    const text = readPngText(file);
    // V3 data wins when a card carries both versions.
    const encoded = text.get("ccv3") ?? text.get("chara");
    if (!encoded) {
      throw new Error(
        "This image has no character data. Screenshots and re-saved images lose it, so use the original download.",
      );
    }
    return fromJson(parseJson(Buffer.from(encoded, "base64").toString("utf8")), { file });
  }

  if (isZip(file)) {
    const zip = openZip(file);
    const card = zip.read("card.json", MAX_JSON_BYTES);
    if (card) return fromJson(parseJson(card.toString("utf8")), { zip });
    const manifest = zip.read("manifest.json", MAX_JSON_BYTES);
    if (manifest) return fromBackyard(zip, obj(parseJson(manifest.toString("utf8"))));
    throw new Error("This archive does not contain a character card.");
  }

  if (sniffImageType(file)) {
    throw new Error("Only PNG images can carry character data. Use the original PNG or a JSON file.");
  }
  return fromJson(parseJson(file.toString("utf8")), {});
}

export function parseCharacterFile(file: Buffer): ImportedCharacter[] {
  if (file.length > MAX_FILE_BYTES) throw new Error("This file is larger than 50 MB.");
  const characters = parseContainer(file);
  if (!characters.length) throw new Error("No supported character was found in this file.");
  return characters.map((c) => ({ ...c, name: c.name || "Unnamed character" }));
}
