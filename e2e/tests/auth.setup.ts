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

  await page.goto("/login");

  await page.locator("#email").fill(email);
  await page.locator("#password").fill(password);

  await page.getByRole("button", { name: /Sign in/i }).click();

  await page.waitForURL("/dashboard");

  await expect(
    page.getByRole("heading", { name: "Overview", exact: true }),
  ).toBeVisible();

  await page.context().storageState({ path: authFile });
});
