// Times and dates as words. Speaking models garble digits such as "1:37 PM",
// and get it wrong now and then when they have to turn digits into words.

const ONES =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "- - twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const ORDINALS: Record<string, string> = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
};

/** 0 to 99. */
function cardinal(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
}

function ordinal(n: number): string {
  const words = cardinal(n).split("-");
  const last = words.pop()!;
  words.push(ORDINALS[last] ?? (last.endsWith("y") ? `${last.slice(0, -1)}ieth` : `${last}th`));
  return words.join("-");
}

function year(n: number): string {
  const [high, low] = [Math.floor(n / 100), n % 100];
  if (n % 1000 < 10) return `${cardinal(Math.floor(n / 1000))} thousand${low ? ` ${cardinal(low)}` : ""}`;
  if (low === 0) return `${cardinal(high)} hundred`;
  return `${cardinal(high)} ${low < 10 ? `oh ${cardinal(low)}` : cardinal(low)}`;
}

function parts(at: Date, timeZone: string) {
  const list = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "numeric",
  }).formatToParts(at);
  return Object.fromEntries(list.map((p) => [p.type, p.value]));
}

/** Such as "nine oh five in the morning on Friday". */
export function sayTime(at: Date, timeZone: string): string {
  const p = parts(at, timeZone);
  const [hour, minute] = [Number(p.hour), Number(p.minute)];
  const on = ` on ${p.weekday}`;
  if (minute === 0 && hour % 12 === 0) return (hour ? "noon" : "midnight") + on;
  const minutes = minute === 0 ? " o'clock" : minute < 10 ? ` oh ${cardinal(minute)}` : ` ${cardinal(minute)}`;
  const part = hour < 12 ? "in the morning" : hour < 18 ? "in the afternoon" : hour < 21 ? "in the evening" : "at night";
  return `${cardinal(hour % 12 || 12)}${minutes} ${part}${on}`;
}

/** Such as "Friday, January first, twenty twenty-seven". */
export function sayDate(at: Date, timeZone: string): string {
  const p = parts(at, timeZone);
  return `${p.weekday}, ${p.month} ${ordinal(Number(p.day))}, ${year(Number(p.year))}`;
}
