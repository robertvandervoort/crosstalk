import { expandMacros, type MacroContext } from "./macros";

const ctx: MacroContext = { char: "Vera", user: "Robert", group: ["Vera", "Max"], seed: "c1" };

describe("expandMacros", () => {
  it("replaces names in any case, including the older angle-bracket form", () => {
    expect(expandMacros("{{char}} meets {{User}}. <BOT> waves at <user>.", ctx)).toBe(
      "Vera meets Robert. Vera waves at Robert.",
    );
    expect(expandMacros("{{group}}", ctx)).toBe("Vera, Max");
  });

  it("leaves unknown macros and ordinary braces as written", () => {
    const text = "{{mystery}} {{setvar::a::b}} { x } {{constructor}}";
    expect(expandMacros(text, { ...ctx, fields: {} })).toBe(text);
  });

  it("removes comments and expands nested macros", () => {
    expect(expandMacros("a{{// note}}b{{comment: hi}}c", ctx)).toBe("abc");
    expect(expandMacros("{{random:{{char}},{{char}}}}", ctx)).toBe("Vera");
    expect(expandMacros("{{reverse:Hello}}", ctx)).toBe("olleH");
  });

  it("supports both option separators and escaped commas", () => {
    const last = { ...ctx, random: () => 0.999 };
    expect(expandMacros("{{random:a,b\\,c}}", last)).toBe("b,c");
    expect(expandMacros("{{random::a::b, c}}", last)).toBe("b, c");
  });

  it("keeps pick stable and rolls within range", () => {
    const pick = () => expandMacros("{{pick:a,b,c,d,e}}", ctx);
    expect(new Set(Array.from({ length: 20 }, pick)).size).toBe(1);
    expect(expandMacros("{{roll:d6}} {{roll:20}} {{roll:2d6}}", { ...ctx, random: () => 0.999 })).toBe(
      "6 20 12",
    );
  });

  it("expands card fields and stops on self-reference", () => {
    const fields = { scenario: "{{char}} at sea", loop: "{{loop}}" };
    expect(expandMacros("{{scenario}} {{loop}}", { ...ctx, fields })).toBe("Vera at sea {{loop}}");
  });
});
