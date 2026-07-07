import { test, expect } from '@playwright/test';

test('has title and dashboard layout', async ({ page }) => {
  // Go to the main page
  await page.goto('/');

  // Expect the page to have the title
  await expect(page).toHaveTitle(/Vite \+ React/);

  // Expect the sidebar logo to be visible
  const logo = page.getByRole('heading', { name: /AI Clinic/i });
  await expect(logo).toBeVisible();

  // Expect the navigation items to be visible
  await expect(page.getByText('Overview')).toBeVisible();
  await expect(page.getByText('Log out')).toBeVisible();
});
