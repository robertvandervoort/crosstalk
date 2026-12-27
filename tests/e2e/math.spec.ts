import { test, expect } from "@playwright/test";

const REPLY = String.raw`Let the shield be a region \(\Omega\). The state \(\psi\) obeys

\[
i\hbar \frac{\partial \psi}{\partial t}
=
\left[-\frac{\hbar^2}{2m}\nabla^2 + V(\mathbf r,t)\right]\psi .
\]

The probability current is
\[
\mathbf j
=
\frac{\hbar}{m}\operatorname{Im}(\psi^*\nabla\psi),
\]
and it costs $5 to $10.

| Symbol | Meaning |
|---|---|
| \(|\psi|^2\) | density |

Literal: ${"`"}\(x\)${"`"} <img src="x" onerror="window.__xss = 1">

Mathematically, we can define a design problem (cut off before the closing bracket):

\[
\text{minimize } \sigma_{\text{hit}}
=
\int d\mu(\psi),`;

test("chat renders LaTeX in assistant messages", async ({ page }) => {
  const responses: [RegExp, unknown][] = [
    [/\/api\/scenarios$/, { scenarios: [] }],
    [/\/api\/settings$/, { userName: "User", autopilot: {} }],
    [/\/api\/conversations\/[^/]+$/, { conversation: { id: "c", scenarioId: null, title: "Math" } }],
    [/\/api\/conversations\/[^/]+\/participants/, { active: [], available: [], availablePage: null }],
    [
      /\/api\/conversations\/[^/]+\/messages$/,
      {
        messages: [
          {
            id: "m1",
            role: "ASSISTANT",
            content: REPLY,
            createdAt: "2026-01-01T00:00:00.000Z",
            agentId: "a1",
            agent: { name: "Vera" },
          },
        ],
      },
    ],
  ];
  for (const [url, body] of responses) {
    await page.route(url, (r) => r.fulfill({ json: body }));
  }

  await page.goto("/chat/c");
  await expect(page.locator(".katex-display")).toHaveCount(3);
  await expect(page.locator(".katex")).toHaveCount(6);
  await expect(page.locator(".katex-error")).toHaveCount(0);
  await expect(page.locator("td .katex")).toHaveCount(1);

  // Prices and code stay as written, and a lone "=" no longer makes a heading.
  await expect(page.getByText("and it costs $5 to $10.")).toBeVisible();
  await expect(page.locator("code", { hasText: "\\(x\\)" })).toBeVisible();
  await expect(page.locator("main h1", { hasText: /hbar|sigma/ })).toHaveCount(0);

  // The stylesheet is loaded and model HTML is still sanitized.
  await expect(page.locator(".katex").first()).toHaveCSS("font-family", /KaTeX_Main/);
  expect(await page.evaluate(() => "__xss" in window)).toBe(false);
  await expect(page.locator("main img")).toHaveCount(0);
});
