import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: "http://127.0.0.1:8010",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  reporter: [["list"], ["html", { open: "never" }]],
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1600, height: 1100 },
      },
    },
  ],
  webServer: {
    command:
      "uv run uvicorn review_helper.app:app --host 127.0.0.1 --port 8010",
    url: "http://127.0.0.1:8010/health",
    // An own port and database, so tests never touch the reviews of a running server.
    reuseExistingServer: false,
    timeout: 90000,
    env: {
      REVIEW_HELPER_DB_PATH: ".review-helper/e2e.sqlite3",
      REVIEW_HELPER_ACCESS_TOKEN: "",
    },
  },
});
