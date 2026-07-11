import { test as setup, expect } from '@playwright/test';
import * as path from 'path';

const authFile = path.join(__dirname, '../playwright-.auth/user.json');

setup('authenticate', async ({ page }) => {
  // Use environment variables for the test credentials
  const email = process.env.TEST_USER_EMAIL;
  const password = process.env.TEST_USER_PASSWORD;

  if (!email || !password) {
    console.warn('⚠️ TEST_USER_EMAIL or TEST_USER_PASSWORD not found in environment. Tests may fail if they require authentication.');
    return;
  }

  // Go to the login page
  await page.goto('/login');

  // Fill the login form
  await page.getByPlaceholder('admin@clinic.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);

  // Submit the form
  await page.getByRole('button', { name: /Sign in/i }).click();

  // Wait until the page navigates to dashboard to ensure auth is complete
  await page.waitForURL('/dashboard');
  
  // Verify successful login (Overview text should be visible on dashboard)
  await expect(page.getByText('Overview')).toBeVisible();

  // Save the authenticated state
  await page.context().storageState({ path: authFile });
});
