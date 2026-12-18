import { expect, test } from '@playwright/test';
import { appOrigin, installSyntheticApi, seedSession } from './fixtures';

test('cashier reads the displayed QR locally and repeated scans never show another success', async ({ page, browser }) => {
  test.skip(process.env.NEXT_PUBLIC_BENEFIT_PREVIEW !== 'true', 'Requires isolated preview');
  const vendorId = '11111111-1111-4111-8111-111111111111';
  const reference = '22222222-2222-4222-8222-222222222222';
  const code = 'a'.repeat(32);
  const headers = { 'access-control-allow-origin': appOrigin };
  await installSyntheticApi(page);
  await seedSession(page, 'student');
  await page.route('**/preview/present', route => route.fulfill({ headers, json: {
    success: true, data: { code, expiresAt: new Date(Date.now() + 60000).toISOString() },
  } }));
  await page.goto('/student/voucher?vendorId=' + vendorId + '&reference=' + reference);
  await page.getByRole('button', { name: 'Show voucher' }).click();
  const buffer = await page.getByRole('img', { name: 'Voucher QR code' }).screenshot();
  const seller = await browser.newPage({ baseURL: appOrigin, viewport: { width: 375, height: 820 } });
  try {
    await installSyntheticApi(seller);
    await seedSession(seller, 'vendor');
    const origin = 'https://shop.example.test';
    await seller.route('**/vendors/widget-config', route => route.fulfill({ headers, json: {
      success: true, data: { vendorId, allowedOrigins: [origin], allowedDomains: ['shop.example.test'], apiKey: 'example' },
    } }));
    let scans = 0;
    let created = false;
    await seller.route('**/preview/*', async route => {
      const command = route.request().url().split('/').pop();
      const body = route.request().postDataJSON();
      expect(body.vendorId).toBe(vendorId);
      if (command === 'scan') {
        expect(body.code).toBe(code);
        scans++;
      }
      if (command === 'offers') {
        expect(body.policy).toEqual({ mode: 'voucher' });
        created = true;
      }
      if (command === 'disable') created = false;
      const data = command === 'list' ? (created ? [{ id: reference, enabled: true, purpose: 'Free drink', policy: { mode: 'voucher' } }] : [])
        : { state: 'redeemed', applied: scans === 1 };
      await route.fulfill({ headers, json: { success: true, data } });
    });
    await seller.goto('/vendor/integration');
    await seller.getByRole('button', { name: 'Checkout origins' }).click();
    await seller.getByLabel('Benefit type').selectOption('voucher');
    await seller.getByLabel('Offer purpose').fill('Free drink');
    await seller.getByRole('button', { name: 'Create offer' }).click();
    await expect(seller.getByText(reference)).toBeVisible();
    for (const message of ['Voucher redeemed', 'Already redeemed']) {
      await seller.getByLabel('Scan voucher').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer });
      await expect(seller.getByRole('status').filter({ hasText: message })).toBeVisible();
    }
    await seller.getByRole('button', { name: 'Disable offer' }).click();
    await expect(seller.getByText(reference)).toHaveCount(0);
    expect(scans).toBe(2);
  } finally { await seller.close(); }
});

test('connected merchant and student redeem through the local API and database', async ({ page, browser }) => {
  test.skip(!process.env.AWOOF_FIXTURE, 'Started by the disposable database runner');
  const { benefitsClient } = await import('../../../../packages/benefits-sdk/index.mjs');
  const { randomUUID } = await import('node:crypto');
  const fixture = JSON.parse(process.env.AWOOF_FIXTURE!);
  const api = 'http://127.0.0.1:' + Number(fixture.port);
  const base = api + '/api/merchant-verification/';
  const merchant = benefitsClient({ origin: api, loopback: true, privateKey: fixture.privateKey });
  const vendorId = fixture.merchant;
  const headers = { 'access-control-allow-origin': appOrigin };
  const seller = await browser.newPage({ baseURL: appOrigin });
  try {
    for (const [tab, role] of [[page, 'student'], [seller, 'vendor']] as const) {
      await installSyntheticApi(tab);
      await seedSession(tab, role);
      await tab.route('**/preview/*', async route => {
        const action = new URL(route.request().url()).pathname.split('/').pop();
        const response = await fetch(base + 'preview/' + action, { method: 'POST',
          headers: { Authorization: 'Bearer ' + fixture[role], 'Content-Type': 'application/json' },
          body: route.request().postData() });
        await route.fulfill({ headers, status: response.status, json: await response.json() });
      });
    }
    await seller.route('**/vendors/widget-config', route => route.fulfill({ headers, json: {
      success: true, data: { vendorId, allowedOrigins: [fixture.origin], allowedDomains: [new URL(fixture.origin).hostname], apiKey: 'example' },
    } }));
    await seller.goto('/vendor/integration');
    await seller.getByRole('button', { name: 'Checkout origins' }).click();
    await seller.getByLabel('Benefit type').selectOption('voucher');
    await seller.getByLabel('Offer purpose').fill('student-discount');
    const created = seller.waitForResponse('**/preview/offers');
    await seller.getByRole('button', { name: 'Create offer' }).click();
    const offerId = (await (await created).json()).data.id;
    const purpose = 'student-discount';
    async function exchange(id: string) {
      const campaign = { vendorId, offerId: id, reference: randomUUID() };
      const issue = await fetch(base + 'assertions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + fixture.student, 'Content-Type': 'application/json' },
        body: JSON.stringify({ vendorId, origin: fixture.origin, purpose, disclosureGrantId: fixture.disclosure,
          campaignId: merchant.campaign(campaign) }),
      });
      expect(issue.status).toBe(201);
      return merchant.exchange({ ...campaign, purpose, code: (await issue.json()).data.code });
    }
    const binding = await exchange(offerId);
    const { reference } = binding;
    expect((await merchant.command(binding, { action: 'authorize' })).state).toBe('authorized');
    await page.goto('/student/voucher?vendorId=' + vendorId + '&reference=' + reference);
    await page.getByRole('button', { name: 'Show voucher' }).click();
    const buffer = await page.getByRole('img', { name: 'Voucher QR code' }).screenshot();
    for (const message of ['Voucher redeemed', 'Already redeemed']) {
      await seller.getByLabel('Scan voucher').setInputFiles({ name: 'qr.png', mimeType: 'image/png', buffer });
      await expect(seller.getByRole('status').filter({ hasText: message })).toBeVisible();
    }
    expect((await merchant.command(binding, { action: 'status' })).state).toBe('redeemed');
    await seller.getByText(offerId, { exact: true }).locator('..').getByRole('button').click();
    await expect(seller.getByText(offerId, { exact: true })).toHaveCount(0);
    const configure = async (mode: string) => {
      await seller.getByLabel('Benefit type').selectOption(mode);
      if (mode === 'entitlement') await seller.getByLabel('Days').fill('7');
      if (mode === 'percentage') {
        await seller.getByLabel('Percent', { exact: true }).fill('15');
        await seller.getByLabel('Maximum discount in kobo').fill('2000000');
      }
      const response = seller.waitForResponse('**/preview/offers');
      await seller.getByRole('button', { name: 'Create offer' }).click();
      const id = (await (await response).json()).data.id;
      await expect(seller.getByText(id, { exact: true })).toBeVisible();
      return exchange(id);
    };
    const verify = await configure('verify');
    expect((await merchant.command(verify, { action: 'status' })).state).toBe('eligible');
    const fare = await configure('percentage');
    const quoted = await merchant.command(fare, { action: 'authorize', currency: 'NGN', grossKobo: 15000000,
      eligibleKobo: 12000000, quoteUntil: new Date(Date.now() + 60000).toISOString() });
    expect(quoted.payableKobo).toBe(13200000);
    const paid = { action: 'redeem' as const, eventId: randomUUID(), amountKobo: 13200000 };
    expect((await merchant.command(fare, paid)).applied).toBe(true);
    expect((await merchant.command(fare, paid)).applied).toBe(false);
    const partial = { action: 'refund' as const, eventId: randomUUID(), amountKobo: 200000 };
    expect((await merchant.command(fare, partial)).refundedKobo).toBe(200000);
    expect((await merchant.command(fare, partial)).applied).toBe(false);
    expect((await merchant.command(fare, { action: 'refund', eventId: randomUUID(), amountKobo: 13000000 })).state).toBe('refunded');
    await seller.getByLabel('Transaction reference').fill(fare.reference);
    await seller.getByRole('button', { name: 'Reconcile reports' }).click();
    await expect(seller.getByText('Refunded in full', { exact: true })).toBeVisible();
    await expect(seller.getByText(partial.eventId, { exact: true })).toBeVisible();
    const subscription = await configure('entitlement');
    expect((await merchant.command(subscription, { action: 'authorize' })).state).toBe('active');
    expect((await merchant.command(subscription, { action: 'cancel' })).state).toBe('cancelled');
    const next = await exchange(subscription.offerId);
    expect((await merchant.command(next, { action: 'authorize' })).state).toBe('active');
  } finally { await seller.close(); }
});
