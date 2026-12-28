import { defineConfig } from "@playwright/test";

// Set E2E_BASE_URL to test a server that is already running somewhere else.
const externalUrl = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  use: {
    baseURL: externalUrl ?? "http://localhost:54321",
  },
  webServer: externalUrl
    ? undefined
    : {
        command: "npm run dev",
        port: 54321,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
