import { test as setup, expect } from '@playwright/test';
import * as path from 'path';

setup('authenticate', async ({ page }, testInfo) => {
  const browserName = testInfo.project.name.replace('setup-', '');
  const authFile = path.join(__dirname, `../playwright-.auth/${browserName}.json`);
  // Use environment variables for the test credentials
  const email = process.env.TEST_USER_EMAIL;
  const password = process.env.TEST_USER_PASSWORD;

  if (!email || !password) {
    throw new Error('TEST_USER_EMAIL and TEST_USER_PASSWORD are required for authenticated E2E tests.');
  }

  // Go to the login page
  await page.goto('/login');

  // Fill the login form
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);

  // Submit the form
  await page.getByRole('button', { name: /Sign in/i }).click();

  // Wait until the page navigates to dashboard to ensure auth is complete
  await page.waitForURL('/dashboard');
  
  // Verify successful login (the dashboard heading should be visible)
  await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();

  // Save the authenticated state
  await page.context().storageState({ path: authFile });
});
