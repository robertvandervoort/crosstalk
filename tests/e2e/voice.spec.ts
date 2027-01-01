import { test, expect, type Page } from "@playwright/test";

// Chromium's fake microphone plays a beep, and no one has to allow it.
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
});

type SoundWindow = Window & { __sounds: { at: number; seconds: number }[]; __stopped: number };

const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** Half a second of quiet sound. */
const audio = sse("agent_audio", {
  agentId: "a1",
  sampleRate: 24000,
  pcm: Buffer.alloc(24000, 1).toString("base64"),
});

/** Opens a chat with one character and returns the bodies sent to `/turn`. */
async function openChat(page: Page, voice: string | null) {
  const agent = {
    id: "a1",
    name: "Vera",
    characterDescription: "",
    selectedModel: "m",
    voice,
    endpoint: { id: "e", name: "E", providerType: "VLLM" },
  };
  const responses: [RegExp, unknown][] = [
    [/\/api\/scenarios$/, { scenarios: [] }],
    [/\/api\/settings$/, { userName: "User", autopilot: {} }],
    [/\/api\/conversations\/[^/]+$/, { conversation: { id: "c", scenarioId: null, title: "Voice" } }],
    [
      /\/api\/conversations\/[^/]+\/participants/,
      { active: [{ agentId: "a1", agent }], available: [], availablePage: null },
    ],
    [/\/api\/conversations\/[^/]+\/messages$/, { messages: [] }],
  ];
  for (const [url, body] of responses) await page.route(url, (r) => r.fulfill({ json: body }));

  const turns: Record<string, unknown>[] = [];
  await page.route("**/turn", (r) => {
    turns.push(r.request().postDataJSON());
    return r.fulfill({
      contentType: "text/event-stream",
      body:
        sse("agent_started", { agentId: "a1" }) +
        sse("agent_delta", { agentId: "a1", delta: "Hello" }) +
        audio.repeat(3) +
        sse("agent_finished", { agentId: "a1", messageId: "m1" }),
    });
  });
  await page.route("**/stop", (r) => r.fulfill({ json: { stopped: true } }));

  await page.addInitScript(() => {
    const w = window as unknown as SoundWindow;
    w.__sounds = [];
    w.__stopped = 0;
    const { start, stop } = AudioBufferSourceNode.prototype;
    AudioBufferSourceNode.prototype.start = function (at = 0) {
      w.__sounds.push({ at, seconds: this.buffer!.duration });
      return start.call(this, at);
    };
    AudioBufferSourceNode.prototype.stop = function () {
      w.__stopped++;
      return stop.call(this);
    };
  });
  await page.goto("/chat/c");
  await expect(page.getByRole("button", { name: "Skip" })).toBeEnabled();
  return turns;
}

const sounds = (page: Page) => page.evaluate(() => (window as unknown as SoundWindow).__sounds);

test("plays a spoken reply without gaps, and stays quiet with voices off", async ({ page }) => {
  const turns = await openChat(page, "ethan");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect.poll(async () => (await sounds(page)).length).toBe(3);
  const played = await sounds(page);
  for (let i = 1; i < played.length; i++)
    expect(played[i]!.at).toBeCloseTo(played[i - 1]!.at + played[i - 1]!.seconds, 3);
  expect(turns[0]!.speak).toBe(true);

  // The reply is complete, but it can still be silenced while it plays.
  await expect(page.getByRole("button", { name: "Skip" })).toBeEnabled();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as SoundWindow).__stopped)).toBeGreaterThan(0);

  await page.getByLabel("Voices").uncheck();
  await page.getByRole("button", { name: "Skip" }).click();
  await expect.poll(() => turns.length).toBe(2);
  expect(turns[1]!.speak).toBeUndefined();
  await expect(page.getByRole("button", { name: "Skip" })).toBeEnabled();
  expect((await sounds(page)).length).toBe(3);

  await page.reload();
  await expect(page.getByLabel("Voices")).not.toBeChecked();
});

test("sends what was said into the microphone as the message", async ({ page }) => {
  const turns = await openChat(page, "ethan");
  let wav: Buffer = Buffer.alloc(0);
  await page.route("**/transcribe", (r) => {
    wav = r.request().postDataBuffer()!;
    return r.fulfill({ json: { text: "Good evening." } });
  });
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("button", { name: "Send speech" })).toBeVisible();
  const level = page.getByRole("meter", { name: "Microphone level" });
  // The fake microphone beeps briefly twice a second, so look often.
  await expect
    .poll(async () => Number(await level.getAttribute("aria-valuenow")), { intervals: [30] })
    .toBeGreaterThan(0);
  expect(await page.getByRole("combobox", { name: "Microphone" }).locator("option").count()).toBeGreaterThan(1);
  await page.getByRole("combobox", { name: "Microphone" }).selectOption({ index: 1 });
  await expect(page.getByRole("button", { name: "Send speech" })).toBeVisible();
  await page.waitForTimeout(1500);
  await page.getByRole("button", { name: "Send speech" }).click();

  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0]).toMatchObject({ userText: "Good evening.", speak: true });
  expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
  expect(wav.readUInt32LE(24)).toBe(16000);
  const seconds = (wav.length - 44) / 2 / 16000;
  expect(seconds).toBeGreaterThan(1);
  expect(seconds).toBeLessThan(4);
  const samples = Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2));
  expect(Math.max(...samples.slice(0, 60000))).toBeGreaterThan(100);
});

test("says so when the microphone is silent, and sends nothing", async ({ page }) => {
  const turns = await openChat(page, "ethan");
  let sent = 0;
  await page.route("**/transcribe", (r) => {
    sent++;
    return r.fulfill({ json: { text: "Made up." } });
  });
  // A real recording of a stream that carries no sound, like a muted or unused microphone.
  await page.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await real(constraints);
      stream.getAudioTracks().forEach((track) => (track.enabled = false));
      return stream;
    };
  });
  await page.getByRole("button", { name: "Talk" }).click();
  await expect(page.getByRole("button", { name: "Send speech" })).toBeVisible();
  await page.waitForTimeout(1000);
  await page.getByRole("button", { name: "Send speech" }).click();
  await expect(page.getByText(/No sound came from/)).toBeVisible();
  expect(sent).toBe(0);
  expect(turns.length).toBe(0);
});

test("a chat without voices has no voice controls", async ({ page }) => {
  const turns = await openChat(page, null);
  await expect(page.getByLabel("Voices")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Talk" })).toHaveCount(0);
  await page.getByRole("button", { name: "Skip" }).click();
  await expect.poll(() => turns.length).toBe(1);
  expect(turns[0]!.speak).toBeUndefined();
});
