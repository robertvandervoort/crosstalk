import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";

import { test, expect, type APIRequestContext } from "@playwright/test";

/**
 * Runs against a real server and database, with a fake model server that records prompts.
 * Everything created here is deleted afterwards. When Crosstalk runs in Docker, set
 * E2E_LLM_HOST (for example to host.docker.internal) so it can reach the fake server.
 */
const LLM_HOST = process.env.E2E_LLM_HOST ?? "127.0.0.1";

// Fail a stuck step early enough for the cleanup to run.
test.use({ actionTimeout: 10_000 });

type ChatRequest = { messages: { role: string; content: string }[] };

function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** A real 1x1 PNG carrying a V2 card. */
function cardPng(card: unknown): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 2;
  const encoded = Buffer.from(JSON.stringify(card)).toString("base64");
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from(`chara\0${encoded}`, "latin1")),
    chunk("IDAT", deflateSync(Buffer.from([0, 200, 80, 40]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function cleanUp(request: APIRequestContext, tag: string) {
  type Named = { id: string; name?: string; scenarioName?: string };
  for (const [path, key] of [
    ["agents", "agents"],
    ["lorebooks", "lorebooks"],
    ["scenarios", "scenarios"],
    ["endpoints", "endpoints"],
  ] as const) {
    const items = ((await (await request.get(`/api/${path}`)).json()) as Record<string, Named[]>)[key]!;
    for (const item of items)
      if ((item.name ?? item.scenarioName ?? "").includes(tag)) await request.delete(`/api/${path}/${item.id}`);
  }
}

test("imports a card and uses its persona, lore, scenario, greeting and portrait", async ({
  page,
  request,
}) => {
  const tag = `e2e${Date.now()}`;
  const name = `Vera ${tag}`;
  const prompts: ChatRequest[] = [];
  const llm: Server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (req.url?.endsWith("/models")) {
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ data: [{ id: "fake-model" }] }));
        return;
      }
      prompts.push(JSON.parse(body) as ChatRequest);
      res.setHeader("Content-Type", "text/event-stream");
      res.end(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "Understood." } }] })}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) => llm.listen(0, resolve));
  let conversationId: string | null = null;

  try {
    const { userName } = (await (await request.get("/api/settings")).json()) as { userName: string };
    const created = await request.post("/api/endpoints", {
      data: {
        name: `Fake ${tag}`,
        providerType: "OPENAI_COMPATIBLE",
        baseUrl: `http://${LLM_HOST}:${(llm.address() as AddressInfo).port}`,
      },
    });
    const { endpoint } = (await created.json()) as { endpoint: { id: string } };

    await page.goto("/settings/agents");
    await page.getByRole("button", { name: "Import character" }).click();
    await page.getByLabel("Character file").setInputFiles({
      name: "vera.png",
      mimeType: "image/png",
      buffer: cardPng({
        spec: "chara_card_v2",
        spec_version: "2.0",
        data: {
          name,
          description: "{{char}} teaches {{user}} to fly.",
          personality: "dry",
          scenario: "A hangar at dawn with {{user}}.",
          first_mes: "First hello, {{user}}.",
          alternate_greetings: ["Second hello, {{user}}."],
          mes_example: "",
          post_history_instructions: "Stay brief, {{char}}.",
          character_book: {
            entries: [
              { keys: ["biplane"], content: "The biplane is red.", enabled: true, insertion_order: 1 },
              { keys: ["submarine"], content: "The submarine leaks.", enabled: true, insertion_order: 2 },
            ],
          },
        },
      }),
    });

    await expect(page.getByText("Character Card V2")).toBeVisible();
    await expect(page.getByLabel("Lorebook (2 entries)")).toBeChecked();
    await page.getByRole("combobox", { name: "Endpoint", exact: true }).selectOption(endpoint.id);
    await page.getByRole("button", { name: "Load models" }).click();
    await page.getByLabel("Model", { exact: true }).selectOption("fake-model");
    await page.getByRole("button", { name: "Import agent" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();

    const { agents } = (await (await request.get("/api/agents")).json()) as {
      agents: { id: string; name: string; avatarVersion: number }[];
    };
    const agent = agents.find((a) => a.name === name)!;
    const portrait = await request.get(`/api/agents/${agent.id}/avatar`);
    expect(portrait.headers()["content-type"]).toBe("image/png");

    await page.goto("/settings/lorebooks");
    await page.getByRole("button", { name: new RegExp(`${name} lore`) }).click();
    await expect(page.getByText("biplane").first()).toBeVisible();

    const convo = await request.post("/api/conversations", { data: { title: tag } });
    conversationId = ((await convo.json()) as { conversation: { id: string } }).conversation.id;
    await request.put(`/api/conversations/${conversationId}/participants`, {
      data: { activeAgentIds: [agent.id] },
    });

    await page.goto(`/chat/${conversationId}`);
    await expect(page.getByText(`First hello, ${userName}.`)).toBeVisible();
    await page.getByRole("button", { name: "Next greeting" }).click();
    await page.getByRole("button", { name: "Use this greeting" }).click();
    await expect(page.getByRole("region", { name: "Opening greeting" })).toHaveCount(0);
    const transcript = page.getByTestId("chat-scroll");
    await expect(transcript.getByText(`Second hello, ${userName}.`)).toBeVisible();
    await expect
      .poll(() => transcript.locator("img").first().evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBe(1);

    await page.getByPlaceholder("Type a message…").fill("Show me the biplane");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(transcript.getByText("Understood.")).toBeVisible();

    const { messages } = prompts[0]!;
    const system = messages[0]!.content;
    expect(system).toContain(`${name} teaches ${userName} to fly.`);
    expect(system).toContain(`A hangar at dawn with ${userName}.`);
    expect(system).toContain("The biplane is red.");
    expect(system).not.toContain("submarine");
    expect(messages.some((m) => m.content.includes(`Second hello, ${userName}.`))).toBe(true);
    expect(messages.at(-1)!.content).toContain(`Stay brief, ${name}.`);
    expect(JSON.stringify(messages)).not.toContain("{{");

    // Export straight after an edit, then import that file again.
    await page.goto("/settings/agents");
    const card = page
      .getByRole("heading", { name })
      .locator("xpath=ancestor::div[contains(@class, 'rounded-xl')][1]");
    await card.getByRole("button", { name: "Expand details" }).click();
    await card.getByLabel("System prompt").fill("{{char}} now teaches gliding.");
    const [exported] = await Promise.all([
      page.waitForEvent("download"),
      card.getByRole("button", { name: "Export PNG card" }).click(),
    ]);
    expect(exported.suggestedFilename()).toBe(`${name}.png`);
    await page.getByRole("button", { name: "Import character" }).click();
    await page.getByLabel("Character file").setInputFiles({
      name: "again.png",
      mimeType: "image/png",
      buffer: await readFile(await exported.path()),
    });
    await expect(page.getByText("Character Card V3")).toBeVisible();
    await expect(page.getByLabel("System prompt").first()).toHaveValue("{{char}} now teaches gliding.");
    await expect(page.getByLabel("Portrait", { exact: true }).first()).toBeChecked();
    await expect(page.getByLabel("Scenario", { exact: true }).first()).toBeChecked();
    await expect(page.getByLabel("Lorebook (2 entries)")).toBeChecked();
    await expect(page.getByText("Greetings: 2")).toBeVisible();

    const asJson = await request.get(`/api/agents/${agent.id}/export?format=json`);
    expect(((await asJson.json()) as { data: { name: string } }).data.name).toBe(name);
    // Where the model runs is private, so it must not travel with a shared card.
    expect(await asJson.text()).not.toContain("fake-model");
  } finally {
    if (conversationId) await request.delete(`/api/conversations/${conversationId}`);
    await cleanUp(request, tag);
    llm.close();
  }
});

test("explains files and links it cannot import", async ({ page }) => {
  await page.route("**/api/endpoints", (r) =>
    r.fulfill({
      json: { endpoints: [{ id: "e", name: "E", providerType: "OLLAMA", enabled: true, sortOrder: 0 }] },
    }),
  );
  await page.goto("/settings/agents");
  await page.getByRole("button", { name: "Import character" }).click();
  await page.getByLabel("Character file").setInputFiles({
    name: "photo.jpg",
    mimeType: "image/jpeg",
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]),
  });
  await expect(page.getByRole("alert").filter({ hasText: "Only PNG images" })).toBeVisible();

  for (const [link, message] of [
    ["http://127.0.0.1:54321/card.png", "private network"],
    ["https://chub.ai/characters/someone/card", "Chub blocks"],
  ] as const) {
    await page.getByLabel("Or paste a link").fill(link);
    await page.getByRole("button", { name: "Get character" }).click();
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
  }
});
