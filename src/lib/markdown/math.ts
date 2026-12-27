/**
 * Models write LaTeX as `\(...\)` and `\[...\]`, but Markdown reads `\(` as an
 * escaped bracket and a lone `=` line as a heading underline. Rewrite math to
 * the `$$` forms remark-math parses, leaving code untouched.
 *
 * Single-dollar math is deliberately not supported: it misfires on prices.
 */

// Code alternatives come first so math delimiters inside code are never matched.
const TOKEN = new RegExp(
  [
    // Fenced code (an unclosed fence runs to the end, as in Markdown).
    /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?(?<fence>`{3,}|~{3,})[^\n]*(?:\n[\s\S]*?(?:^[ \t>]*\k<fence>[`~]*[ \t]*$|(?![\s\S]))|(?![\s\S]))/,
    // Inline code.
    /(?<!`)(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`)/,
    // \[ ... \]  (`\\` is consumed as a pair, so `\\[2pt]` is not a delimiter)
    /(?<!\\)\\\[(?<bracket>(?:[^\\]|\\(?![\][])[\s\S])+?)\\\]/,
    // \[ ...  never closed: runs to the next blank line or the end of the message
    /(?<!\\)\\\[(?<openBracket>(?:[^\\]|\\(?![\][])[\s\S])+?)\\?(?=\n[ \t>]*\n|(?![\s\S]))/,
    // $$ ... $$
    /(?<![\\$])\$\$(?!\$)(?<dollars>(?:[^\\$]|\\[\s\S]|\$(?!\$))+?)\$\$(?!\$)/,
    // \( ... \)  (never spans a blank line)
    /(?<!\\)\\\((?<paren>(?:[^\\\n]|\n(?![ \t]*\n)|\\(?!\))[\s\S])+?)\\\)/,
    // \( ...  cut off by the end of the message
    /(?<!\\)\\\((?<openParen>(?:[^\\\n]|\\(?!\))[^\n])+?)\\?(?![\s\S])/,
  ]
    .map((re) => re.source)
    .join("|"),
  "gm",
);

const LINE_PREFIX = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)?$/;

/** Closes whatever a cut-off formula left open, so KaTeX can still draw it. */
function closeOpenGroups(math: string): string {
  const closers: string[] = [];
  const parts =
    /\\begin\{([^{}]*)\}|(\\end\{[^{}]*\}|\\right(?![a-zA-Z])|\})|(\\left(?![a-zA-Z]))|\\[\s\S]|\{/g;
  for (const [token, env, close, left] of math.matchAll(parts)) {
    if (close) closers.pop();
    else if (env !== undefined) closers.push(`\\end{${env}}`);
    else if (left) closers.push("\\right.");
    else if (token === "{") closers.push("}");
  }
  return math.trimEnd() + closers.reverse().join("");
}

export function normalizeMathDelimiters(markdown: string): string {
  return markdown.replace(TOKEN, (match: string, ...args: unknown[]) => {
    const groups = args.at(-1) as Record<string, string | undefined>;
    const offset = args.at(-3) as number;

    const lineStart = markdown.lastIndexOf("\n", offset - 1) + 1;
    const before = offset === 0 ? "" : markdown.slice(lineStart, offset);

    let display = groups.bracket ?? groups.dollars;
    let math = display ?? groups.paren;
    if (groups.openBracket !== undefined) {
      // Skip escaped brackets in prose, e.g. `\[1] note` or `- \[ ] task`.
      if (!LINE_PREFIX.test(before) || /^[^[\]]*\]/.test(groups.openBracket)) return match;
      math = display = closeOpenGroups(groups.openBracket);
    } else if (groups.openParen !== undefined) {
      math = closeOpenGroups(groups.openParen);
    }
    if (math === undefined || !math.trim()) return match;

    const after = markdown.slice(offset + match.length).split("\n", 1)[0];

    if (display !== undefined && LINE_PREFIX.test(before) && !after.trim()) {
      // Keep the block inside its blockquote or list item.
      const indent = before.replace(/[^>\s]/g, " ");
      const lines = display
        .split("\n")
        .map((line) => line.replace(before.includes(">") ? /^[ \t>]+/ : /^[ \t]+/, "").trimEnd())
        .filter(Boolean);
      return ["$$", ...lines.map((line) => indent + line), `${indent}$$`].join("\n");
    }

    let inline = math.trim().replace(/\s*\n[ \t>]*/g, " ");
    // A literal pipe would split a table cell.
    if (before.trimStart().startsWith("|")) {
      inline = inline.replace(/\\\|/g, "\\Vert ").replace(/\|/g, "\\vert ");
    }
    return `$$${inline}$$`;
  });
}
