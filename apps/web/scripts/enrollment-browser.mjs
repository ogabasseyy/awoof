import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { AwoofPartnerClient } from '../../../packages/partner-sdk/index.js';

// Invoked only by the disposable PostgreSQL fixture. The signed-in account is synthetic.
export async function exercise({ vendorId, studentEmail, password, apiOrigin, key, origin }) {
  const regular = process.env.AWOOF_TEST_REGULAR_BUNDLE;
  const bundle = regular ? readFileSync(regular, 'utf8') : null;
  const webOrigin = 'http://127.0.0.1:3297';
  const sdk = new AwoofPartnerClient({ webOrigin, apiOrigin, privateKey: key, allowLoopbackHttp: true });
  let campaignId = randomBytes(16).toString('hex'),
    state = randomBytes(32).toString('hex');
  let url = sdk.buildEnrollmentUrl({ vendorId, campaignId, state });
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(20000);
    page.on('pageerror', (error) => console.error(error.name, error.message.slice(0, 100)));
    const cors = {
      'access-control-allow-origin': webOrigin,
      'access-control-allow-headers': 'authorization,content-type',
      'access-control-allow-methods': 'POST,GET,OPTIONS',
    };
    let needsReview = true;
    await page.route('http://127.0.0.1:3108/api/**', async (route) => {
      const req = route.request();
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      const path = new URL(req.url()).pathname;
      if (
        ![
          '/api/auth/me',
          '/api/auth/student/login-options',
          '/api/auth/login',
          '/api/verification/status',
          '/api/verification/disclosures',
          '/api/merchant-verification/assertions',
        ].includes(path)
      )
        return route.abort();
      const response = await route.fetch({ url: apiOrigin + path, maxRedirects: 0 });
      if (path === '/api/verification/status' && needsReview) {
        const payload = await response.json();
        payload.data.eligibility = { eligible: false };
        return route.fulfill({ json: payload, headers: cors });
      }
      await route.fulfill({ response, headers: { ...response.headers(), ...cors } });
    });
    let placed = false;
    let total = 560000;
    const used = new Set();
    const idempotencyKey = randomUUID();
    await page.route(origin + '/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (bundle) {
        if (path === '/')
          return route.fulfill({
            contentType: 'text/html',
            body: '<div id="root"></div><script src="/checkout.js"></script>',
          });
        if (path === '/checkout.js')
          return route.fulfill({ contentType: 'application/javascript', body: bundle });
        if (path === '/cart')
          return route.fulfill({
            json: { subtotal: 5000, delivery: 600, discount: (560000 - total) / 100, total: total / 100 },
          });
        if (path === '/awoof/enrollment/start')
          return route.fulfill({ status: 302, headers: { location: url } });
        if (path === '/order' && req.method() === 'POST' && !placed && used.size === 1 && total === 510000) {
          placed = true;
          return route.fulfill({ json: { ok: true } });
        }
        if (path === '/confirmation' && placed)
          return route.fulfill({ contentType: 'text/html', body: 'Test order placed' });
      }
      if (path === '/')
        return route.fulfill({
          contentType: 'text/html',
          body: '<a href="' + url + '">Get student discount</a>',
        });
      if (path === '/awoof/verification')
        return route.fulfill({
          contentType: 'text/html',
          body: `<main>Checking</main><script>
        const data = Object.fromEntries(new URLSearchParams(location.hash.slice(1)))
        history.replaceState(null,'',location.pathname)
        fetch('/apply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
          .then(r=>r.text()).then(text=>{if(text==='cart')location.replace('/');else document.querySelector('main').textContent=text})
      </script>`,
        });
      if (path !== '/apply') return route.abort();
      const data = req.postDataJSON();
      assert.equal(data.state, state);
      if (data.result === 'cancelled') return route.fulfill({ body: 'No discount' });
      const input = { code: data.code, campaignId, idempotencyKey, purpose: 'student-discount' };
      for (let i = 0; i < 2; i++) {
        const receipt = await sdk.verifyEnrollment(input);
        if (!used.has(receipt.receiptId)) {
          used.add(receipt.receiptId);
          total -= Math.floor(500000 / 10);
        }
      }
      await route.fulfill({ body: bundle ? 'cart' : 'Pay ' + total / 100 });
    });
    await page.goto(url + '&origin=https://other.example');
    await page.getByText('This request is unavailable').waitFor();
    await page.goto(origin);
    await page.getByText('Get student discount').click();
    const link = await page.getByText('Sign in to Awoof').getAttribute('href');
    assert.equal(new URL(link, webOrigin).searchParams.get('redirect'), url.slice(webOrigin.length));
    await page.getByText('Cancel and return').click();
    await page.getByText('No discount').waitFor();
    assert.equal(total, 560000);
    campaignId = randomBytes(16).toString('hex');
    state = randomBytes(32).toString('hex');
    url = sdk.buildEnrollmentUrl({ vendorId, campaignId, state });
    await page.goto(origin);
    await page.getByText('Get student discount').click();
    await page.getByText('Sign in to Awoof').click();
    await page.getByPlaceholder('Enter your email').fill(studentEmail);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await page.getByPlaceholder('Enter your Awoof password').fill(password);
    await page.getByRole('button', { name: 'Login', exact: true }).click();
    const review = page.getByRole('link', { name: /Review student status/ });
    await review.waitFor();
    assert.equal(await review.getAttribute('target'), '_blank');
    assert.equal(await review.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await review.getAttribute('href'), '/student/verification');
    assert.equal(page.url(), url);
    needsReview = false;
    await page.getByRole('button', { name: 'Check again' }).click();
    await page.getByRole('button', { name: 'Allow and return' }).click();
    if (bundle) {
      await page.getByText('₦5100', { exact: true }).waitFor();
      await page.getByText('-₦500', { exact: true }).waitFor();
      assert.equal(await page.getByText('Get student discount').count(), 0);
      await page.getByRole('button', { name: 'Place Order' }).click();
      await page.getByText('Test order placed').waitFor();
      assert.ok(placed);
    } else {
      await page.getByText('Pay 5100').waitFor();
      assert.equal(page.url(), origin + '/awoof/verification');
    }
    assert.equal(used.size, 1);
  } finally {
    await browser.close();
  }
}
