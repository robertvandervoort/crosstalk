import vm from "node:vm";

import { estimateTokensForText } from "@/lib/llm/context";

/**
 * Picks the lorebook entries that apply to the next reply.
 *
 * Follows the Character Card V2/V3 lorebook rules, including the V3 `@@decorators` that make
 * sense in a multi-agent chat. Unsupported decorators are ignored, as the spec asks.
 */
export type LoreEntry = {
  id: string;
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
  position: string;
};

export type Lore = {
  id: string;
  scanDepth: number | null;
  tokenBudget: number | null;
  recursiveScanning: boolean;
  entries: LoreEntry[];
};

export type LoreAtDepth = {
  /** How many of the most recent messages come after this text. */
  depth: number;
  role: "system" | "user" | "assistant";
  content: string;
};

export type LoreSelection = {
  before: string[];
  after: string[];
  atDepth: LoreAtDepth[];
  entryIds: string[];
};

export const DEFAULT_SCAN_DEPTH = 4;
export const DEFAULT_TOKEN_BUDGET = 1024;

const MAX_RECURSION = 5;
const MAX_REGEX_LENGTH = 500;
const MAX_SCAN_CHARS = 50_000;
const REGEX_TIMEOUT_MS = 50;

type Decorators = Map<string, string[]>;

const SUPPORTED_DECORATORS = new Set([
  "depth",
  "role",
  "scan_depth",
  "position",
  "activate",
  "dont_activate",
  "activate_only_after",
  "activate_only_every",
  "additional_keys",
  "exclude_keys",
]);

/** Splits leading `@@name value` lines (and their `@@@` fallbacks) from the entry text. */
export function parseDecorators(raw: string): { decorators: Decorators; content: string } {
  const lines = raw.split(/\r?\n/);
  const decorators: Decorators = new Map();
  let i = 0;
  let satisfied = false;
  for (; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line) continue;
    const m = /^(@{2,3})([a-z_]+)(?:\s+(.*))?$/i.exec(line);
    if (!m) break;
    const isFallback = m[1] === "@@@";
    if (isFallback && satisfied) continue;
    const name = m[2]!.toLowerCase();
    satisfied = SUPPORTED_DECORATORS.has(name);
    if (!satisfied) continue;
    const values = decorators.get(name) ?? [];
    values.push((m[3] ?? "").trim());
    decorators.set(name, values);
  }
  return { decorators, content: lines.slice(i).join("\n").trim() };
}

function numberOf(decorators: Decorators, name: string): number | null {
  const raw = decorators.get(name)?.[0];
  if (raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/**
 * Imported cards can contain any regex, including ones that backtrack forever, so matching
 * runs with a time limit.
 */
function regexMatches(source: string, flags: string, text: string): boolean {
  if (!source || source.length > MAX_REGEX_LENGTH) return false;
  try {
    return Boolean(
      vm.runInNewContext(
        "new RegExp(source, flags).test(text)",
        { source, flags: flags.replace(/[gy]/g, ""), text },
        { timeout: REGEX_TIMEOUT_MS },
      ),
    );
  } catch {
    return false;
  }
}

function keyMatches(
  key: string,
  text: string,
  opts: { useRegex: boolean; caseSensitive: boolean },
): boolean {
  const k = key.trim();
  if (!k) return false;

  const literal = /^\/(.+)\/([a-z]*)$/is.exec(k);
  if (literal) return regexMatches(literal[1]!, literal[2]!, text);
  if (opts.useRegex) return regexMatches(k, opts.caseSensitive ? "" : "i", text);

  const haystack = opts.caseSensitive ? text : text.toLowerCase();
  const needle = opts.caseSensitive ? k : k.toLowerCase();
  // Whole words only for plain Latin keys, so "elf" does not match "himself". Other scripts
  // may not separate words with spaces.
  if (!/^[\w\s'-]+$/.test(needle)) return haystack.includes(needle);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "u").test(haystack);
}

export function selectLore(params: {
  books: Lore[];
  /** Message texts, oldest first. */
  messages: string[];
  /** Number of agent replies so far, for `@@activate_only_after` and `_every`. */
  replyCount: number;
  /** Expands macros in keys and content. */
  expand?: (text: string) => string;
}): LoreSelection {
  const { books, messages, replyCount } = params;
  const expand = params.expand ?? ((s: string) => s);

  type Active = {
    entry: LoreEntry;
    decorators: Decorators;
    content: string;
    always: boolean;
  };
  const chosen: Active[] = [];

  for (const book of books) {
    const active = new Map<string, Active>();
    const candidates = book.entries
      .filter((e) => e.enabled)
      .map((entry) => ({ entry, ...parseDecorators(entry.content) }))
      .filter((c) => c.content);

    const evaluate = (c: (typeof candidates)[number], recursiveText: string): Active | null => {
      const { entry, decorators } = c;
      const forced = decorators.has("activate");
      const always = forced || entry.constant;
      const result = () => ({ entry, decorators, content: expand(c.content).trim(), always });
      if (forced) return result();
      if (decorators.has("dont_activate")) return null;

      const after = numberOf(decorators, "activate_only_after");
      if (after !== null && replyCount < after) return null;
      const every = numberOf(decorators, "activate_only_every");
      if (every !== null && every > 0 && replyCount % every !== 0) return null;
      if (entry.constant) return result();

      const depth = Math.max(
        0,
        Math.trunc(numberOf(decorators, "scan_depth") ?? book.scanDepth ?? DEFAULT_SCAN_DEPTH),
      );
      const recent = depth > 0 ? messages.slice(-depth).join("\n") : "";
      const text = `${recent}\n${recursiveText}`.slice(-MAX_SCAN_CHARS);
      const matchesAny = (keys: string[]) =>
        keys.some((k) => keyMatches(entry.useRegex ? k : expand(k), text, entry));
      const listsOf = (name: string) =>
        (decorators.get(name) ?? []).map((v) => v.split(",").map((s) => s.trim()));

      if (!matchesAny(entry.keys)) return null;
      if (!entry.useRegex) {
        const secondary = entry.secondaryKeys.filter((k) => k.trim());
        if (entry.selective && secondary.length && !matchesAny(secondary)) return null;
        if (listsOf("exclude_keys").some(matchesAny)) return null;
      }
      if (!listsOf("additional_keys").every(matchesAny)) return null;
      return result();
    };

    // Each extra pass also scans the text of entries found by the previous one.
    let recursiveText = "";
    for (let pass = 0; pass <= MAX_RECURSION; pass++) {
      const found = candidates
        .filter((c) => !active.has(c.entry.id))
        .map((c) => evaluate(c, recursiveText))
        .filter((a): a is Active => Boolean(a?.content));
      for (const a of found) active.set(a.entry.id, a);
      if (!book.recursiveScanning || found.length === 0) break;
      recursiveText += `\n${found.map((a) => a.content).join("\n")}`;
    }

    // Over budget: keep always-on entries first, then the highest priority.
    const rank = (a: Active) => a.entry.priority ?? a.entry.insertionOrder;
    const ranked = Array.from(active.values()).sort(
      (a, b) => Number(b.always) - Number(a.always) || rank(b) - rank(a),
    );
    let remaining = book.tokenBudget ?? DEFAULT_TOKEN_BUDGET;
    for (const a of ranked) {
      const cost = estimateTokensForText(a.content);
      if (cost > remaining) continue;
      remaining -= cost;
      chosen.push(a);
    }
  }

  chosen.sort((a, b) => a.entry.insertionOrder - b.entry.insertionOrder);

  const selection: LoreSelection = { before: [], after: [], atDepth: [], entryIds: [] };
  for (const { entry, decorators, content } of chosen) {
    selection.entryIds.push(entry.id);
    const position = decorators.get("position")?.[0];
    const depth = numberOf(decorators, "depth");
    if (position === "before_desc") selection.before.push(content);
    else if (position === "after_desc") selection.after.push(content);
    else if (depth !== null) {
      const role = decorators.get("role")?.[0];
      selection.atDepth.push({
        depth: Math.max(0, Math.trunc(depth)),
        role: role === "user" || role === "assistant" ? role : "system",
        content,
      });
    } else if (entry.position === "after_char") selection.after.push(content);
    else selection.before.push(content);
  }
  return selection;
}
