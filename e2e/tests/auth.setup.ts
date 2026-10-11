import { expect, test as setup } from "@playwright/test";
import * as path from "path";

setup("authenticate", async ({ page }, testInfo) => {
  const browserName = testInfo.project.name.replace("setup-", "");
  const authFile = path.join(
    __dirname,
    `../playwright-.auth/${browserName}.json`,
  );
  const email = process.env.TEST_USER_EMAIL;
  const password = process.env.TEST_USER_PASSWORD;

  if (!email || !password) {
    throw new Error(
      "TEST_USER_EMAIL and TEST_USER_PASSWORD are required for authenticated E2E tests.",
    );
  }

  await page.goto("/login", { waitUntil: "domcontentloaded" });

  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);

  // Race navigation against the visible login error so bad credentials fail
  // fast with the page's message instead of a navigation timeout.
  const dashboard = page.waitForURL(
    (url) => new URL(url).pathname.replace(/\/$/, "") === "/dashboard",
    { waitUntil: "domcontentloaded", timeout: 30_000 },
  );
  const loginError = page.getByRole("alert");

  await page.getByRole("button", { name: /Sign in/i }).click();

  await Promise.race([dashboard, loginError.waitFor({ state: "visible" })]);

  const pathname = new URL(page.url()).pathname.replace(/\/$/, "");
  if (pathname !== "/dashboard") {
    const message = (await loginError.textContent())?.trim();
    throw new Error(
      `Login did not reach /dashboard (page error: ${message ?? "none"}). ` +
        "Verify TEST_USER_EMAIL/TEST_USER_PASSWORD match a confirmed Supabase user.",
    );
  }

  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible({ timeout: 30_000 });

  await page.context().storageState({ path: authFile });
});
