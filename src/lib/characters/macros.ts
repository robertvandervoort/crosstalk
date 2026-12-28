/**
 * Expands the `{{macro}}` syntax used by character cards (SillyTavern, RisuAI, Chub, ...).
 *
 * Text is stored with its macros intact and expanded each time a prompt is built, so
 * renaming an agent or the user takes effect everywhere.
 */
export type MacroContext = {
  /** Agent name, or its nickname when it has one. */
  char: string;
  user: string;
  /** Names of everyone in the chat, for `{{group}}`. */
  group?: string[];
  /** Other card fields that can be referenced by name, e.g. `scenario`, `persona`. */
  fields?: Record<string, string>;
  /** Keeps `{{pick}}` stable, e.g. conversation id + agent id. */
  seed?: string;
  now?: Date;
  random?: () => number;
};

// Expansions can contain macros themselves; the limit stops self-referencing fields.
const MAX_PASSES = 5;

function splitOptions(raw: string): string[] {
  // SillyTavern also accepts `{{random::a::b}}`, which allows commas inside options.
  if (raw.startsWith(":")) return raw.slice(1).split("::");
  return raw.split(/(?<!\\),/).map((s) => s.replace(/\\,/g, ",").trim());
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function roll(formula: string, random: () => number): string | null {
  const m = /^(\d*)d?(\d+)$/i.exec(formula.trim());
  if (!m) return null;
  const isDice = /d/i.test(formula);
  const count = isDice ? Math.min(100, Math.max(1, Number(m[1] || 1))) : 1;
  const sides = isDice ? Number(m[2]) : Number(formula.trim());
  if (!Number.isSafeInteger(sides) || sides < 1) return null;
  let total = 0;
  for (let i = 0; i < count; i++) total += 1 + Math.floor(random() * sides);
  return String(total);
}

/** Returns the replacement, or null when the macro is unknown and must be left as written. */
function expandOne(body: string, ctx: MacroContext): string | null {
  const text = body.trim();
  if (text.startsWith("//")) return "";

  const random = ctx.random ?? Math.random;
  const colon = text.indexOf(":");
  const name = (colon < 0 ? text : text.slice(0, colon)).trim().toLowerCase();
  const arg = colon < 0 ? null : text.slice(colon + 1);

  if (arg !== null) {
    switch (name) {
      case "random": {
        const options = splitOptions(arg);
        return options[Math.floor(random() * options.length)] ?? "";
      }
      case "pick": {
        const options = splitOptions(arg);
        return options[hash(`${ctx.seed ?? ""}|${arg}`) % options.length] ?? "";
      }
      case "roll":
        return roll(arg, random);
      case "reverse":
        return Array.from(arg).reverse().join("");
      case "comment":
      case "hidden_key":
        return "";
      default:
        return null;
    }
  }

  const now = ctx.now ?? new Date();
  switch (name) {
    case "char":
      return ctx.char;
    case "user":
      return ctx.user;
    case "group":
      return (ctx.group?.length ? ctx.group : [ctx.char]).join(", ");
    case "newline":
      return "\n";
    case "noop":
      return "";
    case "date":
      return now.toLocaleDateString("en-US", { dateStyle: "long" });
    case "time":
      return now.toLocaleTimeString("en-US", { timeStyle: "short" });
    case "weekday":
      return now.toLocaleDateString("en-US", { weekday: "long" });
    default:
      return ctx.fields && Object.hasOwn(ctx.fields, name) ? ctx.fields[name]! : null;
  }
}

export function expandMacros(text: string, ctx: MacroContext): string {
  let out = String(text ?? "");
  if (!out) return "";

  // Older cards use these instead of {{user}} and {{char}}.
  out = out.replace(/<USER>/gi, () => ctx.user).replace(/<(?:BOT|CHAR)>/gi, () => ctx.char);

  // Matching only brace-free bodies resolves nested macros from the inside out.
  for (let pass = 0; pass < MAX_PASSES && out.includes("{{"); pass++) {
    const next = out.replace(/\{\{([^{}]*)\}\}/g, (whole, body: string) => {
      return expandOne(body, ctx) ?? whole;
    });
    if (next === out) break;
    out = next;
  }
  return out;
}
