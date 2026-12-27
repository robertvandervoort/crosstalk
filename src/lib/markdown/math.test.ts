import { describe, expect, it } from "vitest";

import { normalizeMathDelimiters as normalize } from "./math";

const raw = String.raw;

describe("normalizeMathDelimiters", () => {
  it("converts inline math", () => {
    expect(normalize(raw`a region \(\Omega\) of mass \(m\)`)).toBe(raw`a region $$\Omega$$ of mass $$m$$`);
  });

  it("converts display math that contains a lone = line", () => {
    expect(normalize("obeys\n\n\\[\ni\\hbar\n=\nH\\psi .\n\\]\n\nnext")).toBe(
      "obeys\n\n$$\ni\\hbar\n=\nH\\psi .\n$$\n\nnext",
    );
  });

  it("puts one-line display math on its own lines", () => {
    expect(normalize(raw`\[ E = mc^2 \]`)).toBe("$$\nE = mc^2\n$$");
    expect(normalize("$$ E = mc^2 $$")).toBe("$$\nE = mc^2\n$$");
  });

  it("leaves well-formed $$ blocks unchanged", () => {
    expect(normalize("$$\nx\n$$")).toBe("$$\nx\n$$");
  });

  it("keeps display math inside quotes and list items", () => {
    expect(normalize("> \\[\n> x\n> \\]")).toBe("> $$\n> x\n> $$");
    expect(normalize("1. \\[\nx\n\\]")).toBe("1. $$\n   x\n   $$");
  });

  it("does not treat a LaTeX row break as a delimiter", () => {
    expect(normalize("\\[\na \\\\[2pt]\nb\n\\]")).toBe("$$\na \\\\[2pt]\nb\n$$");
  });

  it("leaves code untouched", () => {
    for (const code of [
      "`\\(x\\)`",
      "``a ` \\(x\\)``",
      "```tex\n\\[\nx\n\\]\n```",
      "~~~\n\\(x\\)\n~~~",
      "- ```\n  \\(x\\)\n  ```",
      "```\n\\(unclosed\\)",
    ]) {
      expect(normalize(code)).toBe(code);
    }
    expect(normalize("```\n\\(x\\)\n```\n\\(y\\)")).toBe("```\n\\(x\\)\n```\n$$y$$");
  });

  it("leaves prices, plain brackets and unclosed math untouched", () => {
    for (const text of ["costs $5 to $10", "[link](url) (aside)", "\\(never closed", "\\[ never closed"]) {
      expect(normalize(text)).toBe(text);
    }
  });

  it("escapes pipes in table cells", () => {
    expect(normalize(raw`| \(|\psi|^2\) | density |`)).toBe(
      raw`| $$\vert \psi\vert ^2$$ | density |`,
    );
  });
});
