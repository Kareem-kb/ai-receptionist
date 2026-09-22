/// <reference types="node" />
import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  /* Authenticated tests share one storage state per browser project. */
  fullyParallel: false,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  /* Opt out of parallel tests on CI. */
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  use: {
    baseURL: "http://localhost:5173",

    trace: "on-first-retry",
  },

  projects: [
    {
      name: "setup-chromium",
      testMatch: /.*\.setup\.ts/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "setup-firefox",
      testMatch: /.*\.setup\.ts/,
      use: { ...devices["Desktop Firefox"] },
    },
    {
      name: "setup-webkit",
      testMatch: /.*\.setup\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        storageState: "playwright-.auth/chromium.json",
      },
      testMatch: /dashboard\.spec\.ts/,
      dependencies: ["setup-chromium"],
    },

    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        storageState: "playwright-.auth/firefox.json",
      },
      testMatch: /dashboard\.spec\.ts/,
      dependencies: ["setup-firefox"],
    },

    {
      name: "webkit",
      use: {
        ...devices["Desktop Safari"],
        storageState: "playwright-.auth/webkit.json",
      },
      testMatch: /dashboard\.spec\.ts/,
      dependencies: ["setup-webkit"],
    },
    {
      name: "mobile-login",
      testMatch: /login-responsive\.spec\.ts/,
      use: {
        ...devices["Pixel 5"],
        storageState: { cookies: [], origins: [] },
      },
    },
  ],

  /* These scenarios cover Supabase auth and frontend route protection. */
  webServer: [
    {
      command: "cd ../frontend && pnpm dev",
      url: "http://localhost:5173",
      reuseExistingServer: !process.env.CI,
      timeout: 120 * 1000,
    },
  ],
});
