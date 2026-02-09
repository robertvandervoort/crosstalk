import { test, expect } from "@playwright/test";

test("home loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Crosstalk" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New conversation" })).toBeVisible();
});

test("settings loads (stubbed endpoints API)", async ({ page }) => {
  await page.route("**/api/endpoints", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ endpoints: [] }),
    });
  });
  await page.route("**/api/agents", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ agents: [] }),
    });
  });
  await page.route("**/api/settings", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ userName: "User" }),
    });
  });

  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "System Endpoint" })).toBeVisible();
  await expect(page.getByText("Agent endpoints (connection configs)")).toBeVisible();

  await page.goto("/settings/agents");
  await expect(page.getByRole("heading", { name: "Agents (characters)" })).toBeVisible();
});

test("chat loads (stubbed APIs)", async ({ page }) => {
  await page.route("**/api/conversations/**/messages", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ messages: [] }),
    });
  });
  await page.route("**/api/conversations/**/participants", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ active: [], available: [] }),
    });
  });
  await page.route("**/api/settings", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ userName: "User" }),
    });
  });

  await page.goto("/chat/test-convo");
  await expect(page.getByText("Your turn")).toBeVisible();
  await expect(page.getByRole("button", { name: "Skip" })).toBeVisible();
});


