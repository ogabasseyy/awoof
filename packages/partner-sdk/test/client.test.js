import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { AwoofPartnerClient, AwoofApiError, nonceHash, merchantPaystackMetadata, verifyPaystackWebhook, partnerCapabilities, invokeConfiguredAdapter } from '../index.js';
test('claim/exchange/report contract and secret placement', async () => {
  const calls = []; const client = new AwoofPartnerClient({ apiOrigin: 'https://api.example.test', webOrigin: 'https://awoof.example.test', privateKey: 'awoof_private', fetch: async (url, options) => { calls.push({ url, options, body: JSON.parse(options.body) }); return Response.json({ success: true, data: { claimSessionId: 'session' } }); } });
  const nonce = 'a'.repeat(64);
  await client.createClaimSession({ productId: 'product', merchantCheckoutId: 'checkout', browserNonce: nonce, origin: 'https://merchant.test' });
  assert.deepEqual(calls[0].body, { productId: 'product', merchantCheckoutId: 'checkout', browserNonceHash: nonceHash(nonce), origin: 'https://merchant.test' });
  const hosted = client.buildHostedClaimUrl('product', 'session');
  assert.equal(hosted, 'https://awoof.example.test/marketplace/product?claimSession=session');
  assert.equal(hosted.includes(nonce), false); assert.equal(hosted.includes('private'), false);
  await client.exchangeClaim({ code: 'code', merchantCheckoutId: 'checkout', browserNonce: nonce, idempotencyKey: 'stable' });
  assert.equal(calls[1].body.campaignId, 'checkout'); assert.equal(calls[1].options.headers.Authorization, 'Bearer awoof_private');
  const report = { benefitAuthorizationId: 'auth', productId: 'product', paymentReference: 'ref', amount: 80000, paymentGateway: 'paystack_merchant' };
  await client.reportTransaction(report); assert.deepEqual(calls[2].body, report);
  assert.throws(() => client.reportTransaction({ ...report, amount: 1.1 }));
});
test('transport fails closed and never follows credential redirects', async () => {
  assert.throws(() => new AwoofPartnerClient({ apiOrigin: 'http://example.com', webOrigin: 'https://test.com', privateKey: 'awoof_x', allowLoopbackHttp: true }));
  assert.throws(() => new AwoofPartnerClient({ apiOrigin: 'https://test.com/path', webOrigin: 'https://test.com', privateKey: 'awoof_x' }));
  const client = new AwoofPartnerClient({ apiOrigin: 'https://test.com', webOrigin: 'https://test.com', privateKey: 'awoof_x', fetch: async (_, options) => { assert.equal(options.redirect, 'error'); return Response.json({ success: false }, { status: 409 }); } });
  await assert.rejects(client.reportTransaction({ amount: 1 }), error => error instanceof AwoofApiError && error.status === 409);
  const outage = new AwoofPartnerClient({ apiOrigin: 'https://test.com', webOrigin: 'https://test.com', privateKey: 'awoof_x', fetch: async () => new Response('<html>proxy outage</html>', { status: 503, headers: { 'content-type': 'text/html' } }) });
  await assert.rejects(outage.reportTransaction({ amount: 1 }), error => error instanceof AwoofApiError && error.status === 503);
  const empty = new AwoofPartnerClient({ apiOrigin: 'https://test.com', webOrigin: 'https://test.com', privateKey: 'awoof_x', fetch: async () => new Response('', { status: 502 }) });
  await assert.rejects(empty.reportTransaction({ amount: 1 }), error => error instanceof AwoofApiError && error.status === 502);
});
test('raw-body Paystack HMAC and metadata are exact', () => {
  const body = Buffer.from('{"event":"charge.success"}'); const secret = 'sk_test_fixture'; const signature = createHmac('sha512', secret).update(body).digest('hex');
  assert.equal(verifyPaystackWebhook(body, signature, secret), true);
  assert.equal(verifyPaystackWebhook(Buffer.from('{}'), signature, secret), false);
  assert.equal(verifyPaystackWebhook(body, 'bad', secret), false);
  assert.equal(verifyPaystackWebhook(body, signature, ''), false);
  assert.deepEqual(merchantPaystackMetadata({ vendorId: 'v', productId: 'p', benefitAuthorizationId: 'a' }), { awoofVendorId: 'v', awoofProductId: 'p', awoofBenefitAuthorizationId: 'a' });
  assert.deepEqual(
    merchantPaystackMetadata({ vendorId: '00000000-0000-4000-8000-0000000000AB', productId: '00000000-0000-4000-8000-000000000003', benefitAuthorizationId: '40000000-0000-4000-8000-000000000001' }),
    { awoofVendorId: '00000000-0000-4000-8000-0000000000ab', awoofProductId: '00000000-0000-4000-8000-000000000003', awoofBenefitAuthorizationId: '40000000-0000-4000-8000-000000000001' },
  );
});
test('every provider capability defaults unconfigured; contract reference gate blocks execution', async () => {
  for (const adapter of Object.values(partnerCapabilities())) assert.equal((await invokeConfiguredAdapter(adapter, { identity: 'google_account' })).status, 'unconfigured');
  let executed = false;
  const result = await invokeConfiguredAdapter({ status: 'configured', capability: 'verve_cashback', execute: async () => { executed = true; } }, {});
  assert.equal(result.status, 'unconfigured'); assert.equal(executed, false);
  assert.equal((await invokeConfiguredAdapter({ status: 'configured', capability: 'google_entitlement', contractReference: ' ', execute: async () => { executed = true; } }, {})).status, 'unconfigured'); assert.equal(executed, false);
});
test('merchant-owned offer needs current enrollment and matching intent, never a payment', async () => {
  const input = { code:'x'.repeat(43), campaignId:'meal-123', purpose:'10% off food', idempotencyKey:'once' };
  const receipt = { campaignId:input.campaignId, purpose:input.purpose, receiptId:'a5ba1111-1111-4111-8111-111111111111',
    merchantSubject:'a5ba1111-1111-4111-8111-111111111112', institutionId:'a5ba1111-1111-4111-8111-111111111113',
    eligible:true, assuranceMethod:'enrollment', verifiedAt:new Date(Date.now()-10000).toISOString(), validUntil:new Date(Date.now()+60000).toISOString() };
  let data = receipt;
  const client = new AwoofPartnerClient({apiOrigin:'https://api.example.test', webOrigin:'https://example.test', privateKey:'awoof_test',
    fetch:async(url,opts)=>{
      assert.equal(url,'https://api.example.test/api/merchant-verification/exchange');
      assert.deepEqual(JSON.parse(opts.body),{code:input.code,campaignId:input.campaignId,idempotencyKey:'once'});
      return Response.json({success:true,data});
    }});
  assert.deepEqual(await client.verifyEnrollment(input),receipt);
  for (const delta of [{eligible:false},{campaignId:'other'},{purpose:'other'},{assuranceMethod:'student_email'},
    {validUntil:'invalid'},{validUntil:new Date(0).toISOString()},{benefitAuthorizationId:'product'},{merchantSubject:null}]) {
    data = {...receipt,...delta};
    await assert.rejects(client.verifyEnrollment(input));
  }
});

test('hosted enrollment uses opaque bindings and a fixed Awoof path', () => {
  const sdk = new AwoofPartnerClient({apiOrigin:'https://api.example',webOrigin:'https://web.example',privateKey:'awoof_example'});
  const intent = {vendorId:'12d45298-a7fd-4033-abc0-d389961187df',campaignId:'c'.repeat(32),state:'b'.repeat(64)};
  const url = new URL(sdk.buildEnrollmentUrl(intent));
  assert.equal(url.origin + url.pathname, 'https://web.example/verify/student');
  assert.deepEqual(Object.fromEntries(url.searchParams), intent);
  for (const field of Object.keys(intent)) assert.throws(() => sdk.buildEnrollmentUrl({...intent,[field]:'bad'}));
});
