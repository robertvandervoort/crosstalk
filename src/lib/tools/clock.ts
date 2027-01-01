import { sayDate, sayTime } from "./sayClock";
import type { Tool } from "./types";

const TIME = "get_current_time";
const DATE = "get_current_date";

/** In later turns the old answer is hidden, or the model repeats it instead of looking again. */
const OUT_OF_DATE = "(This was the answer then. It has changed since: call the tool again.)";

/** What a later turn shows for a tool used earlier in the chat. */
export function pastResult(name: string, result: string): string {
  return name === TIME || name === DATE ? OUT_OF_DATE : result;
}

export const CLOCK_INSTRUCTIONS =
  "Time passes between messages. A time or date said earlier in the chat is out of date, so call the tool each time you are asked.";

/** Returns the zone when it exists, otherwise null. */
export function readTimeZone(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value.trim() }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** Tools for the time and the date. `timeZone` is where the user is. */
export function clockTools(timeZone: string, now: () => Date = () => new Date()): Tool[] {
  const answer = (args: Record<string, unknown>, options: Intl.DateTimeFormatOptions, say: (at: Date, zone: string) => string) => {
    const zone = args.timezone ? readTimeZone(args.timezone) : timeZone;
    if (!zone)
      throw new Error(`Unknown time zone "${args.timezone}". Use an IANA name such as Europe/Paris.`);
    const at = now();
    const written = new Intl.DateTimeFormat("en-US", { ...options, timeZone: zone }).format(at);
    return `${written} (${zone}). In words: ${say(at, zone)}.`;
  };
  // Without the user's zone spelled out, the model sometimes guesses one and is hours off.
  const inputSchema = {
    type: "object",
    properties: {
      timezone: {
        type: "string",
        description: `Only for another place that the user names: its IANA time zone, such as Europe/Paris. Otherwise leave it out, which gives the user's own time (${timeZone}).`,
      },
    },
  };
  return [
    {
      name: TIME,
      description: "Get the current time of day. Always use this to tell the time; never guess it.",
      inputSchema,
      // The weekday matters for places where it is already tomorrow.
      run: async (args) => answer(args, { weekday: "long", hour: "numeric", minute: "2-digit" }, sayTime),
    },
    {
      name: DATE,
      description: "Get today's date and weekday. Always use this to tell the date; never guess it.",
      inputSchema,
      run: async (args) =>
        answer(args, { weekday: "long", year: "numeric", month: "long", day: "numeric" }, sayDate),
    },
  ];
}
