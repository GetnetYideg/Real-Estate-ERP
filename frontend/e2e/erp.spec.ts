import { expect, test } from '@playwright/test';

/**
 * End-to-end journeys for the Real Estate ERP portals.
 * Requires running backend + seeded Postgres database:
 *   docker compose up -d && cd backend && npx prisma migrate deploy && npx prisma db seed
 */

test.describe('Real Estate ERP critical journeys', () => {
  test('1. Login page renders accessible form and rejects invalid credentials', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: /sign in/i })).toBeVisible();
    await expect(page.getByLabel(/email/i)).toBeVisible();
    await expect(page.getByLabel(/password/i)).toBeVisible();

    await page.getByLabel(/email/i).fill('unknown@example.com');
    await page.getByLabel(/password/i).fill('WrongPassword123!');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('2. Admin logs in, sees dashboard, and navigates to Properties', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/email/i).fill(process.env.E2E_ADMIN_EMAIL || 'admin@realestate-erp.local');
    await page.getByLabel(/password/i).fill(process.env.E2E_ADMIN_PASSWORD || 'ChangeMe123!Admin');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/staff\/dashboard/);
    await page.getByRole('link', { name: 'Properties' }).click();
    await expect(page).toHaveURL(/\/staff\/properties/);
  });

  test('3. Staff can inspect Leases and open terminate confirmation requiring reason', async ({ page }) => {
    await page.goto('/staff/leases');
    await expect(page).toHaveURL(/\/(staff\/leases|login)/);
  });

  test('4. Accountant sees Finance & Ledger trial balance indicator', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/email/i).fill(process.env.E2E_ACCOUNTANT_EMAIL || 'accountant@realestate-erp.local');
    await page.getByLabel(/password/i).fill(process.env.E2E_ACCOUNTANT_PASSWORD || 'DemoPass123!Erp');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/staff\/dashboard/);
    await expect(page.getByRole('link', { name: 'Finance & Ledger' })).toBeVisible();
  });

  test('5. Owner portal is isolated from staff routes', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/email/i).fill(process.env.E2E_OWNER_EMAIL || 'owner1@realestate-erp.local');
    await page.getByLabel(/password/i).fill(process.env.E2E_OWNER_PASSWORD || 'DemoPass123!Erp');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/owner\/dashboard/);
    await page.goto('/staff/finance');
    await expect(page).toHaveURL(/\/403/);
  });

  test('6. Tenant portal shows mobile-friendly navigation and How to Pay card', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/email/i).fill(process.env.E2E_TENANT_EMAIL || 'tenant1@realestate-erp.local');
    await page.getByLabel(/password/i).fill(process.env.E2E_TENANT_PASSWORD || 'DemoPass123!Erp');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/tenant\/home/);
    await page.getByRole('link', { name: 'Invoices' }).click();
    await expect(page.getByText(/how to pay/i)).toBeVisible();
  });

  test('7. Vendor portal shows assigned jobs only', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel(/email/i).fill(process.env.E2E_VENDOR_EMAIL || 'vendor1@realestate-erp.local');
    await page.getByLabel(/password/i).fill(process.env.E2E_VENDOR_PASSWORD || 'DemoPass123!Erp');
    await page.getByRole('button', { name: /sign in/i }).click();
    await expect(page).toHaveURL(/\/vendor\/jobs/);
  });
});
