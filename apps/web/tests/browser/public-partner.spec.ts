import { expect, test } from '@playwright/test';
import { installSyntheticApi } from './fixtures';

/**
 * Partner and developer pages (Task 5): honest merchant/university journeys
 * and a developer overview grounded in real routes with synthetic examples.
 */
test('partner page covers merchants and universities honestly', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/partner');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'For universities', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Create a business account' })).toHaveAttribute('href', '/auth/vendor/register');
  await expect(page.getByRole('link', { name: 'Sign in to your dashboard' })).toHaveAttribute('href', '/auth/vendor/login');
  await expect(page.locator('main').getByText(/widget verification is unavailable/i)).toHaveCount(0);
  await expect(page.getByText('Example checkout')).toBeVisible();
  await expect(page.locator('main').getByText(/thousands of verified|guaranteed|case stud/i)).toHaveCount(0);
});

test('partner journey links the merchant terms and data-protection schedule', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/partner');
  const legal = page.getByRole('navigation', { name: 'Partner legal documents' });
  await expect(legal.getByRole('link', { name: 'Merchant partnership terms' })).toHaveAttribute('href', '/legal/merchant-terms');
  await expect(legal.getByRole('link', { name: 'Partner data-protection schedule' })).toHaveAttribute('href', '/legal/data-protection');
});

test('partner university anchor resolves to the universities section', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/partner#universities');
  await expect(page.locator('main #universities')).toBeVisible();
});

test('industry preview explains merchant duties and sandbox boundaries', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/developers#industry-benefits');
  const section = page.getByRole('region', { name: 'Benefits beyond retail' });
  await expect(section).toBeVisible();
  await expect(section).toContainText('Synthetic tests only');
  await expect(section).toContainText('₦132,000');
  await expect(section).toContainText('does not confirm payment');
});

test('developers page documents real routes with synthetic examples', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/developers');
  await expect(page.locator('main h1')).toHaveCount(1);
  await expect(page.locator('main').getByText('/api/merchant-verification/exchange').first()).toBeVisible();
  await expect(page.locator('main').getByText('/api/merchant-verification/assertions').first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open vendor integration' })).toHaveAttribute('href', '/vendor/integration');
});

test('developers page presents the controlled widget exchange with clear availability and key boundaries', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/developers');
  const pilot = page.locator('main #widget-pilot');
  await expect(pilot.getByRole('heading', { name: 'Controlled widget pilot' })).toBeVisible();
  await expect(pilot).toContainText('disabled by default');
  await expect(pilot).toContainText('isolated sandbox with allowlisted synthetic accounts and merchants');
  await expect(pilot.getByLabel('Controlled widget browser example')).toContainText('Awoof.verify');
  await expect(pilot.getByLabel('Controlled widget browser example')).toContainText("fetch('/your-checkout/awoof-eligibility'");
  await expect(pilot.getByLabel('Controlled widget server exchange example')).toContainText('Authorization: Bearer <private merchant server key>');
  await expect(pilot.getByLabel('Controlled widget server exchange example')).toContainText('idempotencyKey');
  await expect(pilot.getByRole('rowheader', { name: 'merchantSubject' })).toBeVisible();
  await expect(pilot.getByRole('link', { name: 'Security and Trust' })).toHaveAttribute('href', '/trust');
  await expect(pilot.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
  await expect(pilot).toContainText('Cross-Origin-Opener-Policy');
  await expect(pilot).toContainText('same-origin-allow-popups');
  await expect(pilot).toContainText('Live use still requires an approved current-enrollment source');
});

test('developers page renders no secret-shaped example values', async ({ page }) => {
  await installSyntheticApi(page);
  await page.goto('/developers');
  const examples = page.locator('main pre');
  await expect(examples.first()).toBeVisible();
  const count = await examples.count();
  for (let index = 0; index < count; index += 1) {
    const text = (await examples.nth(index).innerText()) ?? '';
    expect(text).not.toMatch(/awoof_[A-Za-z0-9]{4,}/);
    expect(text).not.toMatch(/sk-(live|test)-[A-Za-z0-9]+/);
    expect(text.split(/\s+/).some((token) => /^[A-Za-z0-9_-]{43}$/.test(token))).toBe(false);
  }
});


for (const width of [360, 768, 1440]) {
  test(`merchant guide exposes checkout bindings and downloads at ${width}px`, async ({ page }) => {
    await installSyntheticApi(page);
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/developers');
    await expect(page.getByRole('heading', { name: 'Hosted checkout and the fixed callback' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download merchant starter' })).toHaveAttribute('href', '/developers/merchant-starter.tar.gz');
    await expect(page.getByRole('link', { name: 'Download merchant OpenAPI' })).toHaveAttribute('href', '/developers/merchant-api.json');
    await expect(page.locator('main')).toContainText('/marketplace/{productId}?claimSession={claimSessionId}');
    await expect(page.locator('main')).toContainText('campaignId exactly equal to merchantCheckoutId');
    await expect(page.locator('main')).toContainText('awoofBenefitAuthorizationId');
    await expect(page.locator('main')).toContainText('15000 kobo');
    await expect(page.locator('main')).toContainText('unconfigured');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const commands = page.locator('pre[aria-label="Local synthetic merchant commands"]');
    await commands.focus();
    await expect(commands).toBeFocused();
    if (width < 1024) await page.getByRole('button', { name: 'On this page' }).click();
    await page.getByRole('navigation', { name: 'Guide sections' }).getByRole('link', { name: 'Partner connection options' }).click();
    await expect(page).toHaveURL(/#connections$/);
    await expect(page.getByRole('heading', { name: 'Choose a partner connection' })).toBeVisible();
  });
}

test('merchant quickstart distinguishes independent verification and hosted checkout', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await page.goto('/developers');
  await expect(page.locator('#quickstart')).toHaveText('Test a student checkout');
  await expect(page.locator('#guide-menu a[aria-current="location"]')).toHaveAttribute('href', '#verification-only');
  await expect(page.locator('#verification-only')).toHaveText('Verify students without handling payments');
  await expect(page.getByLabel('Verify enrollment on the merchant server')).toContainText('client.verifyEnrollment');
  await expect(page.locator('main')).toContainText('₦5,100');
  await expect(page.locator('main')).toContainText('npm --prefix examples/merchant-integration run sandbox');
  await expect(page.locator('main')).toContainText('quote.amountKobo');
  await expect(page.locator('main')).toContainText('15 minutes');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test('a merchant can move from a demo to a connected test request on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await installSyntheticApi(page);
  await page.goto('/partner');
  const demo = page.getByRole('link', { name: 'Try a sample checkout' });
  await expect(demo).toHaveAttribute('href', '/developers#quickstart');
  await demo.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/developers#quickstart$/);
  await expect(page.getByLabel('Local synthetic merchant commands')).toContainText('run sandbox');
  await expect(page.locator('#connected-test')).toContainText('run check-setup');
  await expect(page.getByRole('link', { name: 'Request a connected test' })).toHaveAttribute('href', /^mailto:support@awoof\.tech\?/);
  await expect(page.getByText(/The simulator returns a JSON error/)).toContainText('409');
  await expect(page.locator('#checkout-checks')).toContainText('81219');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('mobile developers can navigate and copy the sandbox command', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/developers');
  await page.getByRole('button', { name: 'Copy sandbox command' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('npm --prefix examples/merchant-integration run sandbox');
  await page.getByRole('button', { name: 'On this page' }).click();
  await page.getByRole('link', { name: 'Report a transaction', exact: true }).click();
  await expect(page).toHaveURL(/#dev-section-2$/);
  await expect(page.locator('#dev-section-2')).toBeInViewport();
});

test('developers can copy the complete claim request', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/developers#dev-section-0');
  const section = page.getByRole('region', { name: '1. Create a protected claim session' });
  const request = await section.locator('pre').first().innerText();
  await section.getByRole('button', { name: 'Copy request' }).click({ timeout: 3000 });
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(request);
});
