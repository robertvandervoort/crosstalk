import { parseDecorators, selectLore, type Lore, type LoreEntry } from "./lorebook";

function entry(id: string, patch: Partial<LoreEntry>): LoreEntry {
  return {
    id,
    keys: [],
    secondaryKeys: [],
    content: id,
    enabled: true,
    constant: false,
    selective: false,
    useRegex: false,
    caseSensitive: false,
    insertionOrder: 100,
    priority: null,
    position: "before_char",
    ...patch,
  };
}

function book(entries: LoreEntry[], patch: Partial<Lore> = {}): Lore {
  return { id: "b", scanDepth: null, tokenBudget: null, recursiveScanning: false, entries, ...patch };
}

const select = (b: Lore, messages: string[], replyCount = 0) =>
  selectLore({
    books: [b],
    messages,
    replyCount,
    expand: (s) => s.replaceAll("{{char}}", "Vera"),
  });

describe("selectLore", () => {
  it("matches whole words, ignoring case, in recent messages only", () => {
    const b = book([entry("elf", { keys: ["Elf"] })], { scanDepth: 2 });
    expect(select(b, ["an ELF appears"]).before).toEqual(["elf"]);
    expect(select(b, ["he kept it to himself"]).before).toEqual([]);
    expect(select(b, ["an elf", "two", "three"]).before).toEqual([]);
  });

  it("honours constant, disabled, selective and position", () => {
    const b = book([
      entry("always", { constant: true, position: "after_char" }),
      entry("off", { constant: true, enabled: false }),
      entry("both", { keys: ["sword"], secondaryKeys: ["fire"], selective: true }),
    ]);
    expect(select(b, ["a sword"])).toMatchObject({ before: [], after: ["always"] });
    expect(select(b, ["a sword of fire"]).before).toEqual(["both"]);
  });

  it("expands macros in keys and content", () => {
    const b = book([entry("x", { keys: ["{{char}}"], content: "{{char}} is a pilot" })]);
    expect(select(b, ["Hello Vera"]).before).toEqual(["Vera is a pilot"]);
  });

  it("orders by insertion order and drops the lowest priority over budget", () => {
    const b = book(
      [
        entry("late", { constant: true, insertionOrder: 20, priority: 5, content: "late ".repeat(8) }),
        entry("early", { constant: true, insertionOrder: 10, priority: 9, content: "early ".repeat(8) }),
        entry("extra", { constant: true, insertionOrder: 1, priority: 1, content: "extra ".repeat(8) }),
      ],
      { tokenBudget: 20 },
    );
    expect(select(b, []).entryIds).toEqual(["early", "late"]);
  });

  it("scans entry text only when recursion is on", () => {
    const entries = [
      entry("a", { keys: ["castle"], content: "The castle has a dragon." }),
      entry("b", { keys: ["dragon"], content: "Dragons sleep." }),
    ];
    expect(select(book(entries), ["castle"]).entryIds).toEqual(["a"]);
    expect(select(book(entries, { recursiveScanning: true }), ["castle"]).entryIds).toEqual([
      "a",
      "b",
    ]);
  });

  it("supports regex keys and survives invalid or runaway patterns", () => {
    const b = book([
      entry("ok", { keys: ["/drag(on|ons)/i"] }),
      entry("bad", { keys: ["("], useRegex: true }),
      entry("slow", { keys: ["(a+)+$"], useRegex: true }),
    ]);
    const started = Date.now();
    expect(select(b, [`DRAGONS ${"a".repeat(40)}!`]).entryIds).toEqual(["ok"]);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("applies decorators and their fallbacks", () => {
    const parsed = parseDecorators("@@unknown 1\n@@@depth 2\n@@role user\n\nText");
    expect(parsed.content).toBe("Text");
    expect(parsed.decorators.get("depth")).toEqual(["2"]);

    const b = book([
      entry("deep", { constant: true, content: "@@depth 2\n@@role user\nDeep" }),
      entry("later", { constant: true, content: "@@activate_only_after 3\nLater" }),
      entry("not", { keys: ["cat"], content: "@@exclude_keys dog\nCat" }),
    ]);
    const early = select(b, ["cat and dog"], 1);
    expect(early.atDepth).toEqual([{ depth: 2, role: "user", content: "Deep" }]);
    expect(early.entryIds).toEqual(["deep"]);
    expect(select(b, ["cat"], 3).before).toEqual(["Later", "Cat"]);
  });
});
