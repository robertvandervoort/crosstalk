import { test, expect } from "@playwright/test";

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

test("adds a tool server, opens its sign-in page and switches tools on", async ({ page, baseURL }) => {
  const server = {
    id: "s1",
    name: "Memory",
    url: "http://nas.test/mcp",
    enabled: true,
    instructions: "",
    tools: [] as { name: string; description: string; readOnly: boolean }[],
    enabledTools: [] as string[],
    connectedAt: null as string | null,
    access: "none",
  };
  let added = false;
  const patches: unknown[] = [];
  await page.route("**/api/mcp-servers", (r) => {
    if (r.request().method() === "POST") {
      added = true;
      expect(r.request().postDataJSON()).toEqual({ name: "Memory", url: server.url, key: "" });
      return r.fulfill({ status: 201, json: { server } });
    }
    return r.fulfill({ json: { servers: added ? [server] : [] } });
  });
  await page.route("**/api/mcp-servers/s1/connect", (r) => {
    expect(r.request().postDataJSON()).toEqual({ origin: new URL(baseURL!).origin });
    return r.fulfill({ json: { authorizeUrl: "http://nas.test/authorize" } });
  });
  await page.route("**/api/mcp-servers/s1", (r) => {
    const body = r.request().postDataJSON();
    patches.push(body);
    Object.assign(server, body);
    return r.fulfill({ json: { server } });
  });
  await page.route("http://nas.test/authorize", (r) => r.fulfill({ contentType: "text/html", body: "<h1>Approve?</h1>" }));

  await page.goto("/settings/tools");
  await page.getByLabel("Name").fill("Memory");
  await page.getByLabel("Address").fill(server.url);
  await page.getByRole("button", { name: "Add and connect" }).click();
  await expect(page.getByRole("heading", { name: "Approve?" })).toBeVisible();

  // The sign-in page sends the browser back here.
  server.connectedAt = "2027-01-01T12:00:00Z";
  server.tools = [
    { name: "search", description: "Search", readOnly: true },
    { name: "remember", description: "Save", readOnly: false },
  ];
  server.enabledTools = ["search"];
  await page.goto("/settings/tools");
  await expect(page.getByText("2 tools, 1 switched on")).toBeVisible();
  await expect(page.getByLabel(/^search/)).toBeChecked();
  await page.getByLabel(/^remember/).click();
  await expect(page.getByLabel(/^remember/)).toBeChecked();
  expect(patches).toEqual([{ enabledTools: ["search", "remember"] }]);

  await page.goto("/settings/tools?error=The+person+declined");
  await expect(page.getByText("The person declined")).toBeVisible();
});

test("shows the tools a reply used, live and after a reload", async ({ page }) => {
  const agent = {
    id: "a1", name: "Vera", characterDescription: "", selectedModel: "m", voice: null,
    endpoint: { id: "e", name: "E", providerType: "VLLM" },
  };
  let messages: unknown[] = [];
  const responses: [RegExp, unknown][] = [
    [/\/api\/scenarios$/, { scenarios: [] }],
    [/\/api\/settings$/, { userName: "User", autopilot: {} }],
    [/\/api\/conversations\/[^/]+$/, { conversation: { id: "c", scenarioId: null, title: "Tools" } }],
    [/\/participants/, { active: [{ agentId: "a1", agent }], available: [], availablePage: null }],
  ];
  for (const [url, body] of responses) await page.route(url, (r) => r.fulfill({ json: body }));
  await page.route(/\/api\/conversations\/[^/]+\/messages$/, (r) => r.fulfill({ json: { messages } }));
  await page.route("**/turn", (r) => {
    expect(r.request().postDataJSON().timeZone).toBeTruthy();
    const tool = { id: "t1", name: "get_current_time", arguments: { timezone: "Asia/Tokyo" } };
    messages = [
      {
        id: "m1", conversationId: "c", agentId: "a1", role: "ASSISTANT", content: "Half past four.", createdAt: "2027-01-01T12:00:00Z",
        toolCalls: [{ name: tool.name, arguments: tool.arguments, result: "4:30 AM", ok: true }],
      },
    ];
    return r.fulfill({
      contentType: "text/event-stream",
      body:
        sse("agent_started", { agentId: "a1" }) +
        sse("agent_tool", { agentId: "a1", tool: { ...tool, status: "running" } }) +
        sse("agent_tool", { agentId: "a1", tool: { ...tool, status: "done", result: "4:30 AM" } }) +
        sse("agent_delta", { agentId: "a1", delta: "Half past four." }) +
        sse("agent_finished", { agentId: "a1", messageId: "m1" }),
    });
  });
  await page.goto("/chat/c");
  await page.getByRole("button", { name: "Skip" }).click();
  for (const reload of [false, true]) {
    if (reload) await page.reload();
    await expect(page.getByText("Half past four.")).toBeVisible();
    await expect(page.getByText("get_current_time")).toHaveCount(1);
    await page.getByText("get_current_time").click();
    await expect(page.getByText("4:30 AM")).toBeVisible();
  }
});
