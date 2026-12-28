import { test, expect, type Page } from "@playwright/test";

type StreamWindow = Window & { __push: (event: string, data: unknown) => void };

/** Opens a chat with a long history and a `/turn` stream the test feeds by hand. */
async function openChat(page: Page, messageCount: number) {
  const messages = Array.from({ length: messageCount }, (_, i) => ({
    id: `m${i}`,
    role: "ASSISTANT",
    content: `Message ${i}\n\nSome earlier text.`,
    createdAt: "2026-01-01T00:00:00.000Z",
    agentId: "a1",
    agent: { name: "Vera" },
  }));
  const responses: [RegExp, unknown][] = [
    [/\/api\/scenarios$/, { scenarios: [] }],
    [/\/api\/settings$/, { userName: "User", autopilot: {} }],
    [/\/api\/conversations\/[^/]+$/, { conversation: { id: "c", scenarioId: null, title: "Scroll" } }],
    [/\/api\/conversations\/[^/]+\/participants/, { active: [], available: [], availablePage: null }],
    [/\/api\/conversations\/[^/]+\/messages$/, { messages }],
  ];
  for (const [url, body] of responses) {
    await page.route(url, (r) => r.fulfill({ json: body }));
  }
  await page.addInitScript(() => {
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      if (!String(input).endsWith("/turn")) return realFetch(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          (window as unknown as StreamWindow).__push = (event, data) =>
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        },
      });
      return new Response(body);
    };
  });

  await page.goto("/chat/c");
  if (messageCount) await expect(page.getByText(`Message ${messageCount - 1}`)).toBeVisible();
  else await expect(page.getByText("No messages yet")).toBeVisible();
}

async function startStream(page: Page) {
  await page.getByRole("button", { name: "Skip" }).click();
  await page.waitForFunction(() => "__push" in window);
  await page.evaluate(() =>
    (window as unknown as StreamWindow).__push("agent_started", { agentId: "a1" }),
  );
}

/** Streams numbered lines one at a time, like tokens arriving. */
async function streamLines(page: Page, label: string, count = 30) {
  await page.evaluate(
    async ([label, count]) => {
      for (let i = 0; i < count; i++) {
        (window as unknown as StreamWindow).__push("agent_delta", {
          agentId: "a1",
          delta: `${label} line ${i}\n`,
        });
        await new Promise((r) => requestAnimationFrame(r));
      }
    },
    [label, count] as const,
  );
  await expect(page.getByText(`${label} line ${count - 1}`)).toBeAttached();
}

const pane = (page: Page) => page.getByTestId("chat-scroll");
const arrow = (page: Page) => page.getByRole("button", { name: "Scroll to latest" });
const position = (page: Page) => pane(page).evaluate((el) => Math.round(el.scrollTop));
const distanceFromEnd = (page: Page) =>
  pane(page).evaluate((el) => Math.round(el.scrollHeight - el.clientHeight - el.scrollTop));

async function wheel(page: Page, deltaY: number) {
  await pane(page).hover();
  await page.mouse.wheel(0, deltaY);
}

/** Waits out the browser's smooth wheel scrolling. */
async function settledPosition(page: Page) {
  let last = -1;
  await expect
    .poll(async () => {
      const previous = last;
      last = await position(page);
      return last === previous;
    })
    .toBe(true);
  return last;
}

test("follows the stream until the reader scrolls up, then stays put", async ({ page }) => {
  await openChat(page, 30);
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
  await startStream(page);
  await streamLines(page, "first");
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
  await expect(arrow(page)).toHaveCount(0);

  await wheel(page, -300);
  await expect(arrow(page)).toBeVisible();
  const readingAt = await settledPosition(page);
  const pageAt = await page.evaluate(() => window.scrollY);
  await streamLines(page, "second");
  expect(await position(page)).toBe(readingAt);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageAt);

  // The arrow returns to the end and following resumes.
  await arrow(page).click();
  await expect(arrow(page)).toHaveCount(0);
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
  await streamLines(page, "third");
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
});

test("a small scroll up during streaming is enough to stop following", async ({ page }) => {
  await openChat(page, 30);
  await startStream(page);
  const streaming = streamLines(page, "text", 120);
  await wheel(page, -40);
  await streaming;
  await expect(arrow(page)).toBeVisible();
  expect(await distanceFromEnd(page)).toBeGreaterThan(200);
});

test("scrolling back down to the end resumes following", async ({ page }) => {
  await openChat(page, 30);
  await startStream(page);
  await streamLines(page, "first");
  await wheel(page, -300);
  await expect(arrow(page)).toBeVisible();
  await settledPosition(page);

  await wheel(page, 5000);
  await expect(arrow(page)).toHaveCount(0);
  await streamLines(page, "second");
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
});

test("a new chat keeps the growing reply on screen", async ({ page }) => {
  await openChat(page, 0);
  await startStream(page);
  await streamLines(page, "reply", 60);
  await expect.poll(() => distanceFromEnd(page)).toBeLessThanOrEqual(2);
  await expect(page.getByText("reply line 59")).toBeInViewport();
  await expect(arrow(page)).toHaveCount(0);
});
