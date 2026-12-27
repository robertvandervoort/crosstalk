import { test, expect, type Page } from "@playwright/test";

async function stubApis(page: Page) {
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  const message = (id: string, role: string, content: string) => ({
    id,
    role,
    content,
    createdAt: "2026-01-01T00:00:00.000Z",
    agentId: role === "ASSISTANT" ? "a1" : null,
    agent: role === "ASSISTANT" ? { name: "Alice" } : null,
  });

  await page.route("**/api/endpoints", (r) => r.fulfill(json({ endpoints: [] })));
  await page.route("**/api/agents", (r) => r.fulfill(json({ agents: [] })));
  await page.route("**/api/scenarios", (r) => r.fulfill(json({ scenarios: [] })));
  await page.route("**/api/settings", (r) =>
    r.fulfill(
      json({
        userName: "User",
        autopilot: { toolEnabled: true, notifySound: false, notifyModal: false, notifyDesktop: false },
      }),
    ),
  );
  await page.route(/\/api\/conversations\/[^/]+$/, (r) =>
    r.fulfill(json({ conversation: { id: "test-convo", scenarioId: null, title: "Theme test" } })),
  );
  await page.route(/\/api\/conversations\/[^/]+\/participants/, (r) =>
    r.fulfill(json({ active: [], available: [], availablePage: null })),
  );
  await page.route(/\/api\/conversations\/[^/]+\/messages$/, (r) =>
    r.fulfill(
      json({
        messages: [
          message("m1", "USER", "Hello from the user"),
          message("m2", "ASSISTANT", "Reply with `code`\n\n> a quote\n\n```\nblock\n```"),
        ],
      }),
    ),
  );
}

/** Visible text whose contrast against its composited background is below `min`. */
async function lowContrastText(page: Page, min: number) {
  return page.evaluate((min) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const paint = (colors: string[]) => {
      ctx.clearRect(0, 0, 1, 1);
      for (const c of colors) {
        ctx.fillStyle = c;
        ctx.fillRect(0, 0, 1, 1);
      }
      return Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3);
    };
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    const failures: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const text = Array.from(el.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent?.trim())
        .join("");
      if (!text || !el.checkVisibility() || el.closest("option, script, style, nextjs-portal")) continue;
      if (el.closest(":disabled")) continue;

      const backgrounds: string[] = [];
      for (let node: HTMLElement | null = el; node; node = node.parentElement) {
        backgrounds.unshift(getComputedStyle(node).backgroundColor);
      }
      const bg = luminance(paint(backgrounds));
      const fg = luminance(paint([...backgrounds, getComputedStyle(el).color]));
      const ratio = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      if (ratio < min) failures.push(`${ratio.toFixed(2)} "${text.slice(0, 40)}"`);
    }
    return failures;
  }, min);
}

for (const colorScheme of ["light", "dark"] as const) {
  test.describe(`${colorScheme} OS preference`, () => {
    test.use({ colorScheme });

    test("follows the OS and keeps text readable", async ({ page }) => {
      await stubApis(page);
      const pages = [
        ["/settings/endpoints", "System Endpoint"],
        ["/settings/agents", "Agents (characters)"],
        ["/chat/test-convo", "Hello from the user"],
      ];
      for (const [path, ready] of pages) {
        await page.goto(path);
        await expect(page.getByText(ready).first()).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("data-theme", colorScheme);
        expect(await lowContrastText(page, 4.5), path).toEqual([]);
      }
    });
  });
}

test.describe("theme switch", () => {
  test.use({ colorScheme: "light" });

  test("toggles, and the choice survives reload and OS changes", async ({ page }) => {
    await stubApis(page);
    await page.goto("/settings/endpoints");
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-theme", "light");

    await page.getByRole("button", { name: "Dark mode" }).click();
    await expect(html).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(10, 10, 10)");

    await page.reload();
    await expect(html).toHaveAttribute("data-theme", "dark");

    await page.getByRole("button", { name: "Light mode" }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html).toHaveAttribute("data-theme", "light");
  });

  test("follows live OS changes until a choice is made", async ({ page }) => {
    await stubApis(page);
    await page.goto("/settings/endpoints");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });
});
