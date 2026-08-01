import { test, expect } from '@playwright/test';

test.describe('Dashboard (Authenticated)', () => {
  test('should allow access to dashboard and display layout', async ({ page }) => {
    // Navigate to the root, which should redirect to /dashboard when authenticated
    await page.goto('/');
    
    // Check for the dashboard layout without coupling the test to a clinic name.
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('link', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Overview', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Log out', exact: true })).toBeVisible();
  });

  test('should allow the user to log out', async ({ page }) => {
    await page.goto('/dashboard');
    
    // Click the logout button
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    
    // Should be redirected to login page
    await expect(page).toHaveURL(/.*\/login/);
    
    // The login form should be visible
    await expect(page.getByRole('button', { name: /Sign in/i })).toBeVisible();
    await expect(page.getByRole('link', { name: /sign up|register|create account/i })).toHaveCount(0);
  });
});

test.describe('Dashboard (Unauthenticated)', () => {
  // Clear the storage state to simulate an unauthenticated user
  test.use({ storageState: { cookies: [], origins: [] } });

  test('should block access to dashboard and redirect to login', async ({ page }) => {
    // Attempting to go directly to dashboard
    await page.goto('/dashboard');
    
    // Should be redirected to the login page
    await expect(page).toHaveURL(/.*\/login/);
    
    // The login form should be visible
    await expect(page.getByRole('button', { name: /Sign in/i })).toBeVisible();
  });
});
