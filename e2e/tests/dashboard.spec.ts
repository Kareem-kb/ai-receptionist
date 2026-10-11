import { expect, test } from "@playwright/test";

test.describe("Dashboard (Authenticated)", () => {
  test("should allow access to dashboard and display layout", async ({
    page,
  }) => {
    await page.goto("/");

    // Check for the dashboard layout without coupling the test to a clinic name.
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
      page.getByRole("link", { name: "Overview", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Overview", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Log out", exact: true }),
    ).toBeVisible();
  });

  test("should navigate to the inbox from the sidebar", async ({ page }) => {
    await page.goto("/dashboard");

    await page.getByRole("link", { name: "Inbox", exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard\/inbox$/);
  });

  test("should allow the user to log out", async ({ page }) => {
    await page.goto("/dashboard");

    await page.getByRole("button", { name: "Log out", exact: true }).click();

    await expect(page).toHaveURL(/.*\/login/);

    await expect(page.getByRole("button", { name: /Sign in/i })).toBeVisible();
    await expect(
      page.getByRole("link", { name: /sign up|register|create account/i }),
    ).toHaveCount(0);
  });
});

test.describe("Dashboard (Unauthenticated)", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("should block access to dashboard and redirect to login", async ({
    page,
  }) => {
    await page.goto("/dashboard");

    await expect(page).toHaveURL(/.*\/login/);

    await expect(page.getByRole("button", { name: /Sign in/i })).toBeVisible();
  });
});
