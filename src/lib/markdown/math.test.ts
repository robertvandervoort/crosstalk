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

  it("typesets display math cut off by the end of the message", () => {
    expect(normalize("problem:\n\n\\[\n\\sigma_{\\text{hit}}\n=\n\\int d\\mu(\\psi),")).toBe(
      "problem:\n\n$$\n\\sigma_{\\text{hit}}\n=\n\\int d\\mu(\\psi),\n$$",
    );
  });

  it("completes groups left open by a cut-off formula", () => {
    expect(normalize("\\[\n\\left[ \\frac{a}{\\{b")).toBe("$$\n\\left[ \\frac{a}{\\{b}\\right.\n$$");
    expect(normalize("\\[\n\\begin{aligned} a &= b \\\\")).toBe(
      "$$\n\\begin{aligned} a &= b \\\\\\end{aligned}\n$$",
    );
    expect(normalize("the state \\(\\psi_{0")).toBe("the state $$\\psi_{0}$$");
  });

  it("does not let unclosed math swallow the text after it", () => {
    expect(normalize("\\[\nx\n\nprose\n\n\\[\ny\n\\]")).toBe("$$\nx\n$$\n\nprose\n\n$$\ny\n$$");
  });

  it("leaves prices, plain brackets and escaped brackets in prose untouched", () => {
    for (const text of [
      "costs $5 to $10",
      "[link](url) (aside)",
      "\\[1] footnote",
      "- \\[ ] task",
      "see \\[ here",
      "\\(aside\nnext line",
    ]) {
      expect(normalize(text)).toBe(text);
    }
  });

  it("escapes pipes in table cells", () => {
    expect(normalize(raw`| \(|\psi|^2\) | density |`)).toBe(
      raw`| $$\vert \psi\vert ^2$$ | density |`,
    );
  });
});
